-- Проверки прав доступа (#7). Запускаются на базе с seed.sql, всё откатывается.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/rls.test.sql
--
-- Люди из seed.sql:
--   админ                   10…01
--   куратор Бишкек первый   20…01 — локации 1 и 2, агенты 30…01 и 30…02
--   куратор Бишкек второй   20…02 — локация 3, агент 30…03
--   куратор Ош              20…03 — локация 4, агент 30…04
-- Задания текущего периода: лок. 1 — агент 01 назначен; лок. 2 — план без агента;
-- лок. 3 — агент 03 принял; лок. 4 — агент 04 назначен.

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

-- Запрос падает с ошибкой, текст которой содержит message.
create function pg_temp.throws(statement text, message text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlerrm not like '%' || message || '%' then
      raise exception 'Ожидалась ошибка «%», получена «%»: %', message, sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидалась ошибка «%», но запрос прошёл: %', message, statement;
end $$;

-- Сколько строк затронул запрос (для проверки, что RLS тихо отфильтровала запись).
create function pg_temp.rows(statement text) returns int
language plpgsql as $$
declare
  n int;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;

-- Новые функции по умолчанию никому не вызываются (миграция rls), выдаём явно.
grant execute on function pg_temp.ok(boolean, text), pg_temp.throws(text, text), pg_temp.rows(text)
to anon, authenticated;

create temp table ids as select
  '10000000-0000-0000-0000-000000000001'::uuid as admin,
  '20000000-0000-0000-0000-000000000001'::uuid as cur1,
  '20000000-0000-0000-0000-000000000002'::uuid as cur2,
  '20000000-0000-0000-0000-000000000003'::uuid as cur_osh,
  '30000000-0000-0000-0000-000000000001'::uuid as ag1,
  '30000000-0000-0000-0000-000000000002'::uuid as ag2,
  '30000000-0000-0000-0000-000000000003'::uuid as ag3,
  '30000000-0000-0000-0000-000000000004'::uuid as ag_osh,
  (select id from assignments where location_id = '10c00000-0000-0000-0000-000000000001') as task1,
  (select id from assignments where location_id = '10c00000-0000-0000-0000-000000000002') as task2,
  (select id from assignments where location_id = '10c00000-0000-0000-0000-000000000003') as task3,
  (select id from assignments where location_id = '10c00000-0000-0000-0000-000000000004') as task4;
grant select on ids to authenticated, anon;

-- Требование к заданию 3 и уведомление агенту 1 — их создаёт сервер.
insert into assignment_requirements (assignment_id, text, position)
select task3, 'Оплатить картой', 1 from ids;
insert into notifications (user_id, type) select ag1, 'assignment_assigned' from ids;

-- ─── Гость ───────────────────────────────────────────────────────────────────

set local role anon;
select pg_temp.throws('select * from assignments', 'permission denied');
select pg_temp.throws('select * from profiles', 'permission denied');
select pg_temp.throws('select * from cities', 'permission denied');
select pg_temp.throws($q$select public.can_see_assignment(gen_random_uuid())$q$, 'permission denied');
select pg_temp.throws($q$select public.my_role()$q$, 'permission denied');
reset role;

-- ─── Админ ───────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

select pg_temp.ok((select count(*) from assignments) = 4, 'админ видит все задания');
select pg_temp.ok((select count(*) from locations) = 4, 'админ видит все локации');
select pg_temp.ok((select count(*) from profiles) = 8, 'админ видит всех людей');
select pg_temp.ok(pg_temp.rows($q$insert into cities (name) values ('Каракол')$q$) = 1,
  'админ заводит город');
select pg_temp.ok(pg_temp.rows($q$update brands set check_limit = 2100
  where name = 'Нават'$q$) = 1, 'админ меняет лимит бренда');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'Куратор Ош'
  where id = '20000000-0000-0000-0000-000000000003'$q$) = 1, 'админ правит куратора');
select pg_temp.throws($q$update assignments set status = 'cancelled', reason = 'x'$q$,
  'permission denied');
select pg_temp.throws($q$update reports set score_points = 1, score_max = 1$q$,
  'permission denied');
select pg_temp.throws($q$insert into payouts (assignment_id, agent_id, amount)
  select task3, ag3, 1 from ids$q$, 'permission denied');
select pg_temp.throws($q$insert into audit_log (entity, entity_id, action)
  values ('x', gen_random_uuid(), 'x')$q$, 'permission denied');
select pg_temp.throws($q$insert into profiles (id, role, full_name)
  values (gen_random_uuid(), 'admin', 'Второй')$q$, 'permission denied');
select pg_temp.throws($q$update profiles set city_id = null$q$, 'permission denied');
-- План: пустое задание создаётся и удаляется, назначенное — нет.
reset role;
insert into periods (starts_on, ends_on, deadline) values ('2030-01-01', '2030-01-15', '2030-01-15 18:00+00');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$insert into assignments (period_id, location_id, agent_id, status)
  select id, '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'assigned'
  from periods where starts_on = '2030-01-01'$q$, 'row-level security');
select pg_temp.ok(pg_temp.rows($q$insert into assignments (period_id, location_id)
  select id, '10c00000-0000-0000-0000-000000000001' from periods where starts_on = '2030-01-01'$q$) = 1,
  'админ ставит локацию в план');
select pg_temp.ok(pg_temp.rows($q$delete from assignments where period_id =
  (select id from periods where starts_on = '2030-01-01')$q$) = 1, 'админ убирает пустое задание');
select pg_temp.ok(pg_temp.rows($q$delete from assignments
  where id = (select task1 from ids)$q$) = 0, 'назначенное задание не удаляется');
reset role;

-- ─── Куратор Бишкек первый ───────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';

select pg_temp.ok((select array_agg(location_id order by location_id) from assignments)
  = array['10c00000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000002']::uuid[],
  'куратор видит задания только своих локаций');
select pg_temp.ok((select count(*) from locations) = 2, 'куратор видит только свои локации');
select pg_temp.ok((select array_agg(id order by id) from profiles)
  = array['20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
          '30000000-0000-0000-0000-000000000002']::uuid[],
  'куратор видит себя и своих агентов, но не второго куратора города');
select pg_temp.ok((select count(*) from cities) = 3, 'куратор читает справочник городов (с новым Караколом)');
select pg_temp.ok((select count(*) from payouts) = 0, 'куратор не видит выплат');
select pg_temp.ok((select count(*) from audit_log) = 0, 'куратор не видит журнал');
select pg_temp.throws($q$insert into locations (city_id, brand_id, address)
  values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'x')$q$,
  'row-level security');
select pg_temp.ok(pg_temp.rows($q$update locations set address = 'x'$q$) = 0,
  'куратор не правит локации');
select pg_temp.ok(pg_temp.rows($q$delete from assignments$q$) = 0, 'куратор не удаляет план');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'Агент Первый (Б)'
  where id = '30000000-0000-0000-0000-000000000001'$q$) = 1, 'куратор правит своего агента');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'x'
  where id = '30000000-0000-0000-0000-000000000003'$q$) = 0, 'чужого агента — нет');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'x'
  where id = '20000000-0000-0000-0000-000000000002'$q$) = 0, 'второго куратора — нет');
select pg_temp.throws($q$update profiles set status = 'deactivated'
  where id = '20000000-0000-0000-0000-000000000001'$q$, 'Свой статус через приложение не меняется');
select pg_temp.throws($q$update profiles set curator_id = '20000000-0000-0000-0000-000000000002'
  where id = '30000000-0000-0000-0000-000000000002'$q$, 'permission denied');
-- Требования: своё назначенное задание — да, чужое и принятое — нет.
select pg_temp.ok(pg_temp.rows($q$insert into assignment_requirements (assignment_id, text, position)
  select task1, 'Прийти вдвоём', 1 from ids$q$) = 1, 'куратор добавляет требование к своему заданию');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  select task3, 'x', 2 from ids$q$, 'row-level security');
select pg_temp.ok((select count(*) from assignment_requirements) = 1,
  'куратор не видит требований чужих заданий');
-- Отключает своего агента.
select pg_temp.ok(pg_temp.rows($q$update profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000002'$q$) = 1, 'куратор отключает своего агента');
reset role;

-- ─── Второй куратор того же города и куратор другого города ──────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select array_agg(location_id) from assignments)
  = array['10c00000-0000-0000-0000-000000000003']::uuid[], 'второй куратор видит только свою локацию');
select pg_temp.ok((select count(*) from locations) = 1, 'второй куратор — одна локация');
select pg_temp.ok((select count(*) from profiles) = 2, 'второй куратор — себя и своего агента');
select pg_temp.ok((select count(*) from assignment_requirements) = 1, 'видит требование своего задания');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  select task3, 'x', 2 from ids$q$, 'row-level security');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select array_agg(location_id) from assignments)
  = array['10c00000-0000-0000-0000-000000000004']::uuid[], 'куратор Оша видит только Ош');
select pg_temp.ok((select count(*) from profiles) = 2, 'куратор Оша — себя и своего агента');
reset role;

-- ─── Агент без принятого задания ─────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select array_agg(location_id) from assignments)
  = array['10c00000-0000-0000-0000-000000000001']::uuid[], 'агент видит только своё задание');
select pg_temp.ok((select count(*) from locations) = 1, 'агент видит локацию своего задания');
select pg_temp.ok((select array_agg(id order by id) from profiles)
  = array['20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001']::uuid[],
  'агент видит себя и своего куратора');
select pg_temp.ok((select count(*) from questions) > 0, 'агент читает опубликованный опросник');
select pg_temp.throws($q$insert into reports (assignment_id) select task1 from ids$q$,
  'row-level security');
select pg_temp.throws($q$insert into reports (assignment_id) select task3 from ids$q$,
  'row-level security');
select pg_temp.ok((select count(*) from notifications) = 1, 'агент видит своё уведомление');
select pg_temp.ok(pg_temp.rows($q$update notifications set read_at = now()$q$) = 1,
  'агент отмечает уведомление прочитанным');
select pg_temp.throws($q$update notifications set type = 'x'$q$, 'permission denied');
select pg_temp.throws($q$delete from notifications$q$, 'permission denied');
select pg_temp.throws($q$update profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000001'$q$, 'Свой статус через приложение не меняется');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'Агент Один'
  where id = '30000000-0000-0000-0000-000000000001'$q$) = 1, 'агент меняет своё имя');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'x'
  where id = '20000000-0000-0000-0000-000000000001'$q$) = 0, 'агент не правит куратора');
-- Подписка пишется только через save_push_subscription (#28): напрямую нельзя ни себе, ни другому.
select pg_temp.throws($q$insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  select ag1, 'https://push.example.test/1', 'k', 'a' from ids$q$, 'permission denied');
select pg_temp.throws($q$insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  select ag3, 'https://push.example.test/2', 'k', 'a' from ids$q$, 'permission denied');
reset role;

-- ─── Агент заполняет отчёт ───────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.rows($q$insert into reports (assignment_id, waiter_name, receipt_amount)
  select task3, 'Официант', 1200 from ids$q$) = 1, 'агент создаёт отчёт своего принятого задания');
select pg_temp.ok(pg_temp.rows($q$insert into answers (report_id, question_id, option_id)
  values ((select id from reports), 'a3000000-0000-0000-0000-000000000001',
          'a4000000-0000-0000-0000-000000000011')$q$) = 1, 'агент отвечает на вопрос');
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'Всё хорошо'$q$) = 1,
  'агент правит черновик');
select pg_temp.throws($q$update reports set score_points = 10, score_max = 10$q$, 'permission denied');
select pg_temp.throws($q$update reports set submitted_at = now()$q$, 'permission denied');
select pg_temp.throws($q$update assignments set status = 'curator_review'$q$, 'permission denied');
select pg_temp.ok(pg_temp.rows($q$update assignment_requirements set is_done = true$q$) = 1,
  'агент отмечает требование');
select pg_temp.throws($q$update assignment_requirements set text = 'Не платить'$q$,
  'Агент отмечает только выполнение');
select pg_temp.ok(pg_temp.rows($q$insert into photos (report_id, storage_path)
  select (select id from reports), task3 || '/30000000-0000-0000-0000-000000000003/q1.jpg' from ids$q$) = 1, 'агент прикладывает фото');
-- Фото из папки другого агента того же задания не приложить.
select pg_temp.throws($q$insert into photos (report_id, storage_path)
  select (select id from reports), task3 || '/30000000-0000-0000-0000-000000000001/q2.jpg' from ids$q$, 'row-level security');
select pg_temp.throws($q$insert into photos (report_id, storage_path)
  select (select id from reports), task1 || '/q1.jpg' from ids$q$, 'row-level security');
select pg_temp.ok(pg_temp.rows($q$insert into storage.objects (bucket_id, name)
  select 'reports', task3 || '/30000000-0000-0000-0000-000000000003/q1.jpg' from ids$q$) = 1,
  'агент загружает файл в свою папку задания');
select pg_temp.throws($q$insert into storage.objects (bucket_id, name)
  select 'reports', task3 || '/q1.jpg' from ids$q$, 'row-level security');
select pg_temp.throws($q$insert into storage.objects (bucket_id, name)
  select 'reports', task3 || '/30000000-0000-0000-0000-000000000001/x.jpg' from ids$q$, 'row-level security');
select pg_temp.throws($q$insert into storage.objects (bucket_id, name)
  select 'reports', task1 || '/x.jpg' from ids$q$, 'row-level security');
select pg_temp.throws($q$insert into storage.objects (bucket_id, name)
  values ('reports', 'not-a-uuid/x.jpg')$q$, 'row-level security');
reset role;

-- Чужие глаза на отчёт.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from reports) = 0, 'агент не видит чужой отчёт');
select pg_temp.ok((select count(*) from answers) = 0, 'и чужие ответы');
select pg_temp.ok((select count(*) from photos) = 0, 'и чужие фото');
select pg_temp.ok((select count(*) from storage.objects) = 0, 'и чужие файлы');
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'x'$q$) = 0, 'и не правит его');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from reports) = 0, 'куратор не видит отчёт чужой локации');
select pg_temp.ok((select count(*) from storage.objects) = 0, 'и его файлы');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from reports) = 0, 'черновик отчёта куратор не видит до отправки');
select pg_temp.ok((select count(*) from answers) = 0, 'и ответы черновика');
select pg_temp.ok((select count(*) from storage.objects) = 0, 'и файлы черновика');
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'x'$q$) = 0,
  'куратор не переписывает отчёт агента');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from reports) = 1, 'админ видит отчёт');
reset role;

-- ─── После отправки отчёт закрыт, после возврата снова открыт ────────────────

update assignments set status = 'in_progress' where id = (select task3 from ids);
update assignments set status = 'curator_review' where id = (select task3 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) from reports) = 1, 'агент видит отправленный отчёт');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from reports) = 1, 'куратор локации видит сданный отчёт');
select pg_temp.ok((select count(*) from answers) = 1, 'и ответы');
select pg_temp.ok((select count(*) from storage.objects) = 1, 'и файлы');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from reports) = 0, 'другой куратор города сданный отчёт не видит');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'Передумал'$q$) = 0,
  'агент не правит отправленный отчёт');
select pg_temp.ok(pg_temp.rows($q$delete from answers$q$) = 0, 'и не удаляет ответы');
select pg_temp.throws($q$insert into answers (report_id, question_id, option_id)
  values ((select id from reports), 'a3000000-0000-0000-0000-000000000002', null)$q$,
  'row-level security');
select pg_temp.ok(pg_temp.rows($q$delete from photos$q$) = 0, 'и не удаляет фото');
-- В настоящем Supabase прямой delete по storage.objects запрещён триггером
-- storage.protect_delete, поэтому проверяем условие политики удаления.
select pg_temp.ok((select count(*) from storage.objects) = 1
  and not exists (select 1 from storage.objects
                  where public.agent_can_edit(public.storage_assignment(name))),
  'агент не может удалить файлы отправленного отчёта');
select pg_temp.ok(pg_temp.rows($q$update assignment_requirements set is_done = false$q$) = 0,
  'и не снимает отметку требования');
reset role;

update assignments set status = 'returned' where id = (select task3 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'Исправил'$q$) = 1,
  'возвращённый отчёт агент правит снова');
reset role;

-- ─── Выплаты ─────────────────────────────────────────────────────────────────

update assignments set status = 'curator_review' where id = (select task3 from ids);
update assignments set status = 'admin_review' where id = (select task3 from ids);
update assignments set status = 'approved' where id = (select task3 from ids);
insert into payouts (assignment_id, agent_id, amount) select task3, ag3, 0 from ids
  on conflict (assignment_id) do nothing;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) from payouts) = 1, 'агент видит свою выплату');
select pg_temp.throws($q$update payouts set status = 'received', sent_at = now(), received_at = now()$q$,
  'permission denied');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from payouts) = 0, 'чужую выплату агент не видит');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from payouts) = 0, 'куратор выплат не видит');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from payouts) = 1, 'админ видит реестр выплат');
reset role;

-- ─── Черновик опросника ──────────────────────────────────────────────────────

insert into questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-000000000099', 'a0000000-0000-0000-0000-000000000001', 99);
insert into sections (id, version_id, title, position)
values ('a2000000-0000-0000-0000-000000000099', 'a1000000-0000-0000-0000-000000000099', 'Черновой', 1);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok(not exists (select 1 from questionnaire_versions where number = 99),
  'агент не видит черновик опросника');
select pg_temp.ok(not exists (select 1 from sections where title = 'Черновой'), 'и его разделы');
select pg_temp.ok(pg_temp.rows($q$update questionnaire_versions set number = 100$q$) = 0,
  'агент не правит опросник');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(not exists (select 1 from questionnaire_versions where number = 99),
  'куратор не видит черновик');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(exists (select 1 from sections where title = 'Черновой'), 'админ видит черновик');
reset role;

-- ─── Отключённый пользователь ────────────────────────────────────────────────

update profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) from assignments) = 0, 'отключённый не видит задания');
select pg_temp.ok((select count(*) from reports) = 0, 'и отчёты');
select pg_temp.ok((select count(*) from payouts) = 0, 'и выплаты');
select pg_temp.ok((select count(*) from cities) = 0, 'и справочники');
select pg_temp.ok((select count(*) from storage.objects) = 0, 'и файлы');
select pg_temp.ok((select count(*) from profiles) = 1, 'свой профиль видит, чтобы понять причину');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'x'$q$) = 0, 'но не правит его');
reset role;

-- ─── Функции ─────────────────────────────────────────────────────────────────

-- Новая функция в public не вызывается клиентом, пока права не выданы явно.
create function public.rls_test_probe() returns int language sql as $$ select 1 $$;
set local role authenticated;
select pg_temp.throws($q$select public.rls_test_probe()$q$, 'permission denied');
reset role;

-- Права ролей на таблицы одинаковы в hosted-проекте и в локальном CLI (миграция grants).
create temp view public_tables as
  select c.oid, c.relname from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r';
-- Таблицы только для сервера (приглашения агентов, расход ИИ): клиенту закрыты целиком.
create temp view server_only_tables as
  select oid, relname from public_tables
  where relname in ('agent_invites', 'invite_attempts', 'ai_usage');
select pg_temp.ok(not exists (
  select 1 from public_tables where not has_table_privilege('authenticated', oid, 'select')
    and oid not in (select oid from server_only_tables)
), 'вошедший может читать каждую таблицу (строки отбирают политики)');
select pg_temp.ok(not exists (
  select 1 from server_only_tables
  where has_table_privilege('authenticated', oid, 'select, insert, update, delete')
     or has_table_privilege('anon', oid, 'select, insert, update, delete')
) and (select count(*) from server_only_tables) = 3,
  'приглашения, попытки входа по ссылке и расход ИИ клиенту недоступны');
select pg_temp.ok(not exists (
  select 1 from public_tables
  where has_table_privilege('authenticated', oid, 'truncate')
     or has_table_privilege('anon', oid, 'select')
), 'ни truncate у вошедшего, ни чтения у гостя');
select pg_temp.ok(not exists (
  select 1 from public_tables
  where not has_table_privilege('service_role', oid, 'select, insert, update, delete')
), 'сервер работает со всеми таблицами');
-- Запись целиком в таблицу (не по колонкам): только задания плана.
select pg_temp.ok(
  (select array_agg(relname order by relname) from public_tables
   where relname in ('payouts', 'audit_log', 'notifications', 'profiles', 'reports',
                     'assignments', 'permissions', 'role_permissions')
     and (has_table_privilege('authenticated', oid, 'insert')
       or has_table_privilege('authenticated', oid, 'update')))
  = array['assignments']::name[],
  'на выплаты, журнал, уведомления, профили, отчёты и права клиенту записи всей строки нет');
select pg_temp.ok(
  has_column_privilege('authenticated', 'public.reports', 'review', 'update')
  and not has_column_privilege('authenticated', 'public.reports', 'score_points', 'update')
  and not has_column_privilege('authenticated', 'public.reports', 'submitted_at', 'insert')
  and has_column_privilege('authenticated', 'public.notifications', 'read_at', 'update')
  and not has_column_privilege('authenticated', 'public.profiles', 'curator_id', 'update'),
  'права по колонкам: черновик отчёта — да, баллы и отправка — нет');

-- У каждой таблицы public есть хотя бы одна политика.
select pg_temp.ok(not exists (
  select 1 from pg_tables t
  where t.schemaname = 'public'
    and t.tablename not in ('agent_invites', 'invite_attempts', 'ai_usage')
    and not exists (select 1 from pg_policies p
                    where p.schemaname = 'public' and p.tablename = t.tablename)
), 'у каждой таблицы есть политики');

-- Ни одной политики для anon или public.
select pg_temp.ok(not exists (
  select 1 from pg_policies
  where schemaname in ('public', 'storage') and not (roles @> array['authenticated']::name[]
    and cardinality(roles) = 1)
), 'политики только для authenticated');

-- ─── Запись с RETURNING и upsert, как делает supabase-js ─────────────────────
-- .insert().select() и .upsert() проверяют и политику чтения новой строки.

savepoint returning_upsert;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.rows($q$insert into assignment_requirements (assignment_id, text, position)
  select task1, 'Заказать десерт', 5 from ids returning id, text$q$) = 1,
  'куратор добавляет требование и сразу читает его');
reset role;
update assignments set status = 'accepted' where id = (select task1 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.rows($q$insert into locations (city_id, brand_id, address)
  values ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'ул. Пробная, 3')
  returning id, curator_id$q$) = 1, 'админ заводит локацию и сразу читает её');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.rows($q$insert into reports (assignment_id, review)
  select task1, 'Черновик' from ids returning id, questionnaire_version_id$q$) = 1,
  'агент создаёт отчёт и сразу читает его');
select pg_temp.ok(pg_temp.rows($q$insert into reports (assignment_id, review)
  select task1, 'Повтор из офлайна' from ids
  on conflict (assignment_id) do update set review = excluded.review returning id$q$) = 1,
  'повторная отправка черновика обновляет тот же отчёт');
select pg_temp.ok((select review from reports where assignment_id = (select task1 from ids))
  = 'Повтор из офлайна', 'upsert записал новый текст');
select pg_temp.ok((select count(*) from reports) = 1, 'второй отчёт на задание не появился');
select pg_temp.ok(pg_temp.rows($q$insert into answers (report_id, question_id, option_id)
  select id, 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000011' from reports
  on conflict (report_id, question_id) do update set option_id = excluded.option_id returning option_id$q$) = 1,
  'агент сохраняет ответ upsert-ом');
select pg_temp.ok(pg_temp.rows($q$insert into answers (report_id, question_id, option_id)
  select id, 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000013' from reports
  on conflict (report_id, question_id) do update set option_id = excluded.option_id returning option_id$q$) = 1,
  'и меняет его повторным upsert-ом');
select pg_temp.ok((select option_id from answers) = 'a4000000-0000-0000-0000-000000000013',
  'в ответе последний вариант');
select pg_temp.ok(pg_temp.rows($q$insert into photos (report_id, storage_path)
  select (select id from reports), task1 || '/' || current_setting('request.jwt.claim.sub') || '/q1.jpg' from ids returning id$q$) = 1,
  'агент прикладывает фото и сразу читает его');
select pg_temp.ok(pg_temp.rows($q$insert into storage.objects (bucket_id, name)
  select 'reports', task1 || '/' || current_setting('request.jwt.claim.sub') || '/q1.jpg' from ids returning id, name$q$) = 1,
  'агент загружает файл и сразу читает его');
select public.save_push_subscription('https://push.example.test/r', 'k', 'a');
select public.save_push_subscription('https://push.example.test/r', 'k', 'a');
select pg_temp.ok((select count(*) from push_subscriptions where endpoint = 'https://push.example.test/r') = 1,
  'агент подписывается на пуши, читает подписку, повтор не дублирует');
-- Колонки сервера через insert тоже не пишутся.
select pg_temp.throws($q$insert into reports (assignment_id, submitted_at)
  select task2, now() from ids$q$, 'permission denied');
select pg_temp.throws($q$insert into reports (assignment_id, score_points, score_max)
  select task2, 1, 1 from ids$q$, 'permission denied');
-- Удалить отчёт нельзя никому из клиентов.
select pg_temp.throws($q$delete from reports$q$, 'permission denied');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$delete from reports$q$, 'permission denied');
reset role;

-- ─── Хранилище: кто может удалить и переименовать файл ───────────────────────
-- В настоящем Supabase прямые update и delete по storage.objects запрещены
-- триггерами (это делает API хранилища), поэтому проверяем условия политик.

select pg_temp.ok((select array_agg(cmd::text order by cmd) from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'reports_files_%')
  = array['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
  'у файлов отчётов четыре политики');
-- PDF писем заведениям (#40): только чтение и загрузка, только с правом на отчёты заведениям.
select pg_temp.ok((select array_agg(cmd::text order by cmd) from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'venue_pdfs_%')
  = array['INSERT', 'SELECT'], 'у PDF писем две политики');
-- Перезапись (upsert при досылке) — только агенту черновика, и новый путь тоже его.
select pg_temp.ok((select qual from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and cmd = 'UPDATE' and policyname like 'reports_files_%') like '%agent_can_edit(storage_assignment(name))%'
  and (select with_check from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and cmd = 'UPDATE' and policyname like 'reports_files_%') like '%agent_can_edit(storage_assignment(name))%',
  'перезапись файла — по праву агента править отчёт, и старый, и новый путь');
select pg_temp.ok((select qual from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and cmd = 'DELETE' and policyname like 'reports_files_%') like '%agent_can_edit(storage_assignment(name))%',
  'удаление файла — по праву агента править отчёт');

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from storage.objects
  where public.agent_can_edit(public.storage_assignment(name))) = 1,
  'агент может удалить файл черновика');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from storage.objects) = 0, 'куратор задания не видит файл черновика');
select pg_temp.ok(not exists (select 1 from storage.objects
  where public.agent_can_edit(public.storage_assignment(name))), 'но не может его удалить');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from storage.objects
  where name like (select task1 from ids) || '/%') = 0, 'второй куратор города не видит файл чужого задания');
select pg_temp.ok(not public.agent_can_edit((select task1 from ids)), 'и не может его удалить');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) from storage.objects) = 0, 'агент другого города не видит файл');
select pg_temp.ok(not public.agent_can_edit((select task1 from ids)), 'и не может его удалить');
reset role;

-- После отправки upsert не обходит запрет на правку.
update assignments set status = 'in_progress' where id = (select task1 from ids);
update assignments set status = 'curator_review' where id = (select task1 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$insert into reports (assignment_id, review)
  select task1, 'Подмена' from ids on conflict (assignment_id) do update set review = excluded.review$q$,
  'row-level security');
select pg_temp.throws($q$insert into answers (report_id, question_id, option_id)
  select id, 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000010' from reports
  on conflict (report_id, question_id) do update set option_id = excluded.option_id$q$,
  'row-level security');
select pg_temp.ok((select option_id from answers) = 'a4000000-0000-0000-0000-000000000013',
  'отправленный ответ не изменился');
select pg_temp.throws($q$insert into storage.objects (bucket_id, name)
  select 'reports', task1 || '/q2.jpg' from ids$q$, 'row-level security');
select pg_temp.ok((select count(*) from storage.objects) = 1 and not exists (select 1 from storage.objects
  where public.agent_can_edit(public.storage_assignment(name))), 'файл отправленного отчёта не удалить');
reset role;
rollback to savepoint returning_upsert;

-- ─── Задание в разных статусах глазами агента ────────────────────────────────

savepoint agent_statuses;
update assignments set status = 'accepted' where id = (select task1 from ids);
insert into reports (assignment_id, review) select task1, 'Черновик' from ids;
insert into assignment_requirements (assignment_id, text, position) select task1, 'Прийти вдвоём', 9 from ids;

-- План с уже вписанным агентом агенту не виден.
update assignments set status = 'planned' where id = (select task1 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from assignments) = 0, 'planned: агент не видит задание');
select pg_temp.ok((select count(*) from locations) = 0, 'planned: и локацию');
select pg_temp.ok((select count(*) from reports) = 0, 'planned: и отчёт');
select pg_temp.ok((select count(*) from assignment_requirements) = 0, 'planned: и требования');
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'x'$q$) = 0, 'planned: отчёт не правится');
reset role;

-- Статусы, в которых отчёт агенту закрыт.
create function pg_temp.agent_locked(state assignment_status) returns void
language plpgsql as $$
begin
  update assignments set status = state,
    reason = case when state in ('declined', 'cancelled') then 'Причина' end
  where id = (select task1 from ids);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000001', true);
  perform pg_temp.ok(pg_temp.rows($q$update reports set review = 'x'$q$) = 0,
    state || ': агент не правит отчёт');
  perform pg_temp.throws($q$insert into answers (report_id, question_id, option_id)
    select id, 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000010' from reports
    where assignment_id = (select task1 from ids)$q$, 'row-level security');
  perform pg_temp.ok(pg_temp.rows($q$update assignment_requirements set is_done = true$q$) = 0,
    state || ': агент не отмечает требование');
  perform pg_temp.throws($q$insert into storage.objects (bucket_id, name)
    select 'reports', task1 || '/late.jpg' from ids$q$, 'row-level security');
  reset role;
end $$;

select pg_temp.agent_locked(s) from unnest(array['assigned', 'curator_review', 'admin_review',
  'approved', 'overdue', 'declined', 'cancelled']::assignment_status[]) as s;

-- Просроченный отчёт агент видит, но не правит (проверено выше).
update assignments set status = 'overdue', reason = null where id = (select task1 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from reports) = 1, 'overdue: агент видит свой отчёт');
reset role;

-- В работе — правит.
update assignments set status = 'in_progress' where id = (select task1 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'В работе'$q$) = 1, 'in_progress: агент правит отчёт');
select pg_temp.ok(pg_temp.rows($q$update assignment_requirements set is_done = true
  where position = 9$q$) = 1, 'in_progress: агент отмечает своё требование');
reset role;
rollback to savepoint agent_statuses;

-- ─── Требования чужого задания ───────────────────────────────────────────────

savepoint foreign_requirements;
insert into assignment_requirements (assignment_id, text, position) select task1, 'Прийти вдвоём', 9 from ids;
-- Своё задание куратора, которое агент уже принял: требования в нём не правятся.
insert into assignments (period_id, location_id, agent_id, status)
select id, '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'accepted'
from periods where starts_on = '2030-01-01';
select set_config('rls_test.accepted', a.id::text, true) from assignments a
join periods p on p.id = a.period_id where p.starts_on = '2030-01-01';
update assignments set status = 'accepted' where id = (select task4 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) from assignment_requirements) = 0, 'агент не видит чужие требования');
select pg_temp.ok(pg_temp.rows($q$update assignment_requirements set is_done = true$q$) = 0,
  'и не отмечает их');
select pg_temp.ok(pg_temp.rows($q$delete from assignment_requirements$q$) = 0, 'и не удаляет');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  select task4, 'Без заказа', 1 from ids$q$, 'row-level security');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  select task1, 'x', 1 from ids$q$, 'row-level security');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.rows($q$update assignment_requirements set text = 'x'$q$) = 0,
  'куратор другого города не правит требования');
select pg_temp.ok(pg_temp.rows($q$delete from assignment_requirements$q$) = 0, 'и не удаляет');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  select task1, 'x', 1 from ids$q$, 'row-level security');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.rows($q$delete from assignment_requirements
  where assignment_id = (select task1 from ids)$q$) = 0, 'второй куратор города не удаляет чужое требование');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  select task1, 'x', 1 from ids$q$, 'row-level security');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$update assignment_requirements set assignment_id = (select task3 from ids)
  where assignment_id = (select task1 from ids)$q$, 'row-level security');
select pg_temp.throws($q$update assignment_requirements set assignment_id = current_setting('rls_test.accepted')::uuid
  where assignment_id = (select task1 from ids)$q$, 'row-level security');
select pg_temp.ok(pg_temp.rows($q$delete from assignment_requirements
  where assignment_id = (select task1 from ids) and position = 9$q$) = 1, 'свой куратор удаляет требование назначенного задания');
reset role;
rollback to savepoint foreign_requirements;

-- ─── Чужие уведомления ───────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from notifications where user_id <> auth.uid()) = 0, 'куратор не видит уведомления своего агента');
select pg_temp.ok(pg_temp.rows($q$update notifications set read_at = null where user_id <> auth.uid()$q$) = 0,
  'и не отмечает их прочитанными');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from notifications where user_id <> auth.uid()) = 0, 'админ не читает чужие уведомления');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) from notifications where user_id <> auth.uid()) = 0, 'агент не видит уведомления другого агента');
reset role;

-- ─── Отключённый куратор ─────────────────────────────────────────────────────

savepoint disabled_curator;
update profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from assignments) = 0, 'отключённый куратор не видит задания');
select pg_temp.ok((select count(*) from locations) = 0, 'и локации');
select pg_temp.ok((select count(*) from assignment_requirements) = 0, 'и требования');
select pg_temp.ok((select count(*) from cities) = 0, 'и справочники');
select pg_temp.ok((select array_agg(id) from profiles) = array['20000000-0000-0000-0000-000000000001']::uuid[],
  'из людей видит только себя');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'x'$q$) = 0, 'не правит своих агентов');
select pg_temp.ok(pg_temp.rows($q$update profiles set status = 'active'
  where id = '30000000-0000-0000-0000-000000000002'$q$) = 0, 'не включает отключённого агента');
select pg_temp.ok(pg_temp.rows($q$update profiles set status = 'active'
  where id = '20000000-0000-0000-0000-000000000001'$q$) = 0, 'не включает себя');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  select task1, 'x', 1 from ids$q$, 'row-level security');
-- Его активный агент доступ не теряет.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from assignments) = 1, 'агент отключённого куратора видит своё задание');
reset role;
rollback to savepoint disabled_curator;

-- ─── Свой профиль: куратор, город и роль ─────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$update profiles set curator_id = '20000000-0000-0000-0000-000000000002'
  where id = '30000000-0000-0000-0000-000000000001'$q$, 'permission denied');
select pg_temp.throws($q$update profiles set city_id = 'c0000000-0000-0000-0000-000000000002'
  where id = '30000000-0000-0000-0000-000000000001'$q$, 'permission denied');
select pg_temp.throws($q$update profiles set role = 'admin'
  where id = '30000000-0000-0000-0000-000000000001'$q$, 'permission denied');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.rows($q$update profiles set status = 'active'
  where id = '30000000-0000-0000-0000-000000000003'$q$) = 0, 'отключённый агент не включает себя');
reset role;

-- ─── Вошёл, но профиля нет ───────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '99999999-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from cities) + (select count(*) from assignments)
  + (select count(*) from profiles) + (select count(*) from locations)
  + (select count(*) from questions) + (select count(*) from periods) = 0,
  'пользователь без профиля ничего не видит');
reset role;

-- ─── План и периоды ведёт только админ ───────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$insert into assignments (period_id, location_id)
  select id, '10c00000-0000-0000-0000-000000000001' from periods where starts_on = '2030-01-01'$q$,
  'row-level security');
select pg_temp.throws($q$insert into periods (starts_on, ends_on, deadline)
  values ('2030-02-01', '2030-02-15', '2030-02-15 18:00+00')$q$, 'permission denied');
select pg_temp.throws($q$update periods set deadline = now()$q$, 'permission denied');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$insert into periods (starts_on, ends_on, deadline)
  values ('2030-02-01', '2030-02-15', '2030-02-15 18:00+00')$q$, 'permission denied');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$delete from periods$q$, 'permission denied');
reset role;

-- ─── Передача локации другому куратору ───────────────────────────────────────
-- Задание хранит куратора периода (SPEC, раздел 2: куратора можно поменять в
-- плане), поэтому прежние задания остаются у прежнего куратора, новые — у нового.

savepoint transfer;
insert into periods (starts_on, ends_on, deadline) values ('2030-01-16', '2030-01-31', '2030-01-31 18:00+00');
update locations set curator_id = '20000000-0000-0000-0000-000000000002'
where id = '10c00000-0000-0000-0000-000000000001';
insert into assignments (period_id, location_id)
select id, '10c00000-0000-0000-0000-000000000001' from periods where starts_on = '2030-01-16';
select set_config('rls_test.new_task', a.id::text, true) from assignments a
join periods p on p.id = a.period_id where p.starts_on = '2030-01-16';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok(exists (select 1 from locations where id = '10c00000-0000-0000-0000-000000000001'),
  'новый куратор видит переданную локацию');
select pg_temp.ok((select array_agg(period_id) from assignments
  where location_id = '10c00000-0000-0000-0000-000000000001')
  = array[(select id from periods where starts_on = '2030-01-16')],
  'новый куратор видит только новое задание локации');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select array_agg(id) from assignments
  where location_id = '10c00000-0000-0000-0000-000000000001') = array[(select task1 from ids)],
  'прежний куратор видит только своё задание этой локации');
select pg_temp.ok(exists (select 1 from locations where id = '10c00000-0000-0000-0000-000000000001'),
  'и локацию этого задания (история после передачи)');
select pg_temp.throws($q$insert into assignment_requirements (assignment_id, text, position)
  values (current_setting('rls_test.new_task')::uuid, 'x', 1)$q$, 'row-level security');
reset role;
rollback to savepoint transfer;

-- ─── Помощники политик через RPC ─────────────────────────────────────────────

set local role anon;
select pg_temp.throws(format('select %s', f), 'permission denied')
from unnest(array[
  'public.can_see_assignment(gen_random_uuid())',
  'public.agent_can_edit(gen_random_uuid())',
  'public.report_assignment(gen_random_uuid())',
  'public.can_see_location(gen_random_uuid())',
  'public.can_see_profile(gen_random_uuid())',
  $s$public.storage_assignment('x')$s$,
  'public.version_is_readable(gen_random_uuid())',
  'public.question_version(gen_random_uuid())',
  'public.can_plan_assignment(gen_random_uuid())',
  $s$public.has_permission('plan.manage')$s$
]) as f;
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok(not public.can_see_assignment((select task1 from ids)), 'RPC: куратор Оша не видит задание Бишкека');
select pg_temp.ok(not public.can_plan_assignment((select task1 from ids)), 'RPC: и не планирует его');
select pg_temp.ok(not public.can_see_location('10c00000-0000-0000-0000-000000000001'), 'RPC: и не видит локацию');
select pg_temp.ok(not public.can_see_profile('30000000-0000-0000-0000-000000000001'), 'RPC: и чужого агента');
select pg_temp.ok(not public.has_permission('plan.manage'), 'RPC: куратор не ведёт план');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok(not public.can_see_assignment((select task1 from ids)), 'RPC: второй куратор не видит задание первого');
select pg_temp.ok(not public.can_see_profile('30000000-0000-0000-0000-000000000001'), 'RPC: и его агента');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok(not public.agent_can_edit((select task1 from ids)), 'RPC: агент не правит чужое задание');
select pg_temp.ok(not public.version_is_readable('a1000000-0000-0000-0000-000000000099'),
  'RPC: агент не читает черновик опросника');
reset role;

-- ─── Ошибки, найденные при проверке #7 (исправлены) ─────────────────────────

-- Админ ставит локацию в план через supabase-js .insert().select(): политика чтения
-- нового задания вызывает can_see_assignment(id), а та ищет задание в таблице и
-- ещё не видит только что вставленную строку.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.rows($q$insert into assignments (period_id, location_id)
  select id, '10c00000-0000-0000-0000-000000000002' from periods where starts_on = '2030-01-01'
  returning id, status$q$) = 1, 'админ ставит локацию в план и сразу читает задание');
reset role;

-- report_assignment отдаёт задание любого отчёта любому вошедшему, даже
-- отключённому и не видящему этот отчёт.
select set_config('rls_test.report', (select id::text from reports limit 1), true);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok(public.report_assignment(current_setting('rls_test.report')::uuid) is null,
  'RPC: агент Оша не узнаёт задание чужого отчёта');
-- question_version не раскрывает вопросы черновика.
select pg_temp.ok(public.question_version(
  (select q.id from questions q where q.version_id = 'a1000000-0000-0000-0000-000000000001' limit 1))
  is not null, 'RPC: версия опубликованного вопроса видна');
reset role;
insert into questions (id, version_id, section_id, category_id, text, not_applicable, photo, position)
values ('a3000000-0000-0000-0000-000000000099', 'a1000000-0000-0000-0000-000000000099',
        'a2000000-0000-0000-0000-000000000099', 'ca000000-0000-0000-0000-000000000001', 'Черновой вопрос',
        'forbidden', 'none', 1);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok(public.question_version('a3000000-0000-0000-0000-000000000099') is null,
  'RPC: агент не узнаёт версию вопроса из черновика');
reset role;

-- Путь к чеку — только в папке своего задания, как у фото.
update assignments set status = 'accepted', reason = null where id = (select task4 from ids);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.throws($q$insert into reports (assignment_id, receipt_path)
  select task4, task1 || '/receipt.jpg' from ids$q$, 'row-level security');
select pg_temp.ok(pg_temp.rows($q$insert into reports (assignment_id, receipt_path)
  select task4, task4 || '/' || current_setting('request.jwt.claim.sub') || '/receipt.jpg' from ids$q$) = 1, 'чек в своей папке принимается');
select pg_temp.throws($q$update reports set receipt_path = (select task3 from ids) || '/r.jpg'
  where assignment_id = (select task4 from ids)$q$, 'row-level security');
reset role;

-- Upsert черновика как у supabase-js: ключ конфликта тоже попадает в SET.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok(pg_temp.rows($q$insert into reports (assignment_id, review)
  select task4, 'Через upsert' from ids
  on conflict (assignment_id) do update
    set assignment_id = excluded.assignment_id, review = excluded.review$q$) = 1,
  'upsert черновика с ключом в SET проходит');
reset role;

-- Новая таблица закрыта для вошедших, пока права не выданы явно.
create table public.rls_test_new (id int);
select pg_temp.ok(not has_table_privilege('authenticated', 'public.rls_test_new', 'select')
  and not has_table_privilege('authenticated', 'public.rls_test_new', 'truncate'),
  'новая таблица закрыта для вошедших');
drop table public.rls_test_new;

-- Единственный админ не отключает сам себя.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$update profiles set status = 'deactivated'
  where id = '10000000-0000-0000-0000-000000000001'$q$, 'Свой статус через приложение не меняется');
reset role;

rollback;

\echo 'rls tests: ok'
