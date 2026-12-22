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
  where id = '20000000-0000-0000-0000-000000000001'$q$, 'Свой статус меняет только администратор');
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
  where id = '30000000-0000-0000-0000-000000000001'$q$, 'Свой статус меняет только администратор');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'Агент Один'
  where id = '30000000-0000-0000-0000-000000000001'$q$) = 1, 'агент меняет своё имя');
select pg_temp.ok(pg_temp.rows($q$update profiles set full_name = 'x'
  where id = '20000000-0000-0000-0000-000000000001'$q$) = 0, 'агент не правит куратора');
select pg_temp.ok(pg_temp.rows($q$insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  select ag1, 'https://push.example.test/1', 'k', 'a' from ids$q$) = 1, 'агент подписывается на пуши');
select pg_temp.throws($q$insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  select ag3, 'https://push.example.test/2', 'k', 'a' from ids$q$, 'row-level security');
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
  select (select id from reports), task3 || '/q1.jpg' from ids$q$) = 1, 'агент прикладывает фото');
select pg_temp.throws($q$insert into photos (report_id, storage_path)
  select (select id from reports), task1 || '/q1.jpg' from ids$q$, 'row-level security');
select pg_temp.ok(pg_temp.rows($q$insert into storage.objects (bucket_id, name)
  select 'reports', task3 || '/q1.jpg' from ids$q$) = 1, 'агент загружает файл в своё задание');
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
select pg_temp.ok((select count(*) from reports) = 1, 'куратор локации видит отчёт');
select pg_temp.ok((select count(*) from answers) = 1, 'и ответы');
select pg_temp.ok((select count(*) from storage.objects) = 1, 'и файлы');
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
select pg_temp.ok(pg_temp.rows($q$update reports set review = 'Передумал'$q$) = 0,
  'агент не правит отправленный отчёт');
select pg_temp.ok(pg_temp.rows($q$delete from answers$q$) = 0, 'и не удаляет ответы');
select pg_temp.throws($q$insert into answers (report_id, question_id, option_id)
  values ((select id from reports), 'a3000000-0000-0000-0000-000000000002', null)$q$,
  'row-level security');
select pg_temp.ok(pg_temp.rows($q$delete from photos$q$) = 0, 'и не удаляет фото');
select pg_temp.ok(pg_temp.rows($q$delete from storage.objects$q$) = 0, 'и файлы');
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
insert into payouts (assignment_id, agent_id, amount) select task3, ag3, 0 from ids;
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

-- У каждой таблицы public есть хотя бы одна политика.
select pg_temp.ok(not exists (
  select 1 from pg_tables t
  where t.schemaname = 'public'
    and not exists (select 1 from pg_policies p
                    where p.schemaname = 'public' and p.tablename = t.tablename)
), 'у каждой таблицы есть политики');

-- Ни одной политики для anon или public.
select pg_temp.ok(not exists (
  select 1 from pg_policies
  where schemaname in ('public', 'storage') and not (roles @> array['authenticated']::name[]
    and cardinality(roles) = 1)
), 'политики только для authenticated');

rollback;

\echo 'rls tests: ok'
