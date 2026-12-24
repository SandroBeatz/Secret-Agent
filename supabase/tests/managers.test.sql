-- Управляющий заведения (#41): видит только отправленные отчёты своих локаций, без скрытого,
-- без времени визитов (если админ его не включал) и без данных агентов.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/managers.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.fails(sql text, code text, label text) returns void
language plpgsql as $$
begin
  execute sql;
  raise exception 'Не выполнено: % (ошибки не было)', label;
exception when others then
  if sqlstate <> code then
    raise exception 'Не выполнено: % (код %: %)', label, sqlstate, sqlerrm;
  end if;
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text, text)
  to authenticated, anon;

-- ─── Данные ─────────────────────────────────────────────────────────────────

insert into auth.users (id, email) values
  ('50000000-0000-0000-0000-000000000001', 'manager@example.com'),
  ('50000000-0000-0000-0000-000000000002', 'other-manager@example.com');
insert into public.profiles (id, role, full_name, email) values
  ('50000000-0000-0000-0000-000000000001', 'manager', 'Управляющий', 'manager@example.com'),
  ('50000000-0000-0000-0000-000000000002', 'manager', 'Другой', 'other-manager@example.com');

-- Управляющему нужен город? Нет: как и админ, он без города.
select pg_temp.fails($q$insert into public.profiles (id, role, full_name, city_id)
  select '50000000-0000-0000-0000-000000000009', 'manager', 'x', id from public.cities limit 1$q$,
  '23514', 'управляющий без города');
-- К локации привязывается только управляющий.
select pg_temp.fails($q$insert into public.manager_locations values
  ('20000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001')$q$,
  '23514', 'куратора к локации как управляющего не привязать');

set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit) values
  ('ac400000-0000-0000-0000-000000000001', (public.ensure_period('2021-04-05')).id,
   '10c00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', 'approved', 'a1000000-0000-0000-0000-000000000001', 2000);
insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, waiter_name) values
  ('ed400000-0000-0000-0000-000000000001', 'ac400000-0000-0000-0000-000000000001',
   'a1000000-0000-0000-0000-000000000001', 8, 10, '{}', '2021-04-05 12:00+06', 'Эрмек');
insert into public.photos (id, report_id, storage_path) values
  ('f4000000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001',
   'ac400000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/shown.jpg'),
  ('f4000000-0000-0000-0000-000000000002', 'ed400000-0000-0000-0000-000000000001',
   'ac400000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/hidden.jpg');
insert into storage.objects (bucket_id, name) values
  ('reports', 'ac400000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/shown.jpg'),
  ('reports', 'ac400000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/hidden.jpg');

-- Отправленный отчёт локации 1 (снимок, как его делает venue_report_mark_sent: скрытого нет),
-- черновик локации 1 за другой месяц и отправленный отчёт чужой локации 2.
insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email,
  show_time, snapshot, sent_at) values
  ('e4000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001', '2021-04-01',
   'sent', true, 'boss@example.com', false, jsonb_build_object(
     'month', '2021-04-01', 'status', 'sent', 'percent', 80, 'show_time', false, 'reviewed', true,
     'manager_email', 'boss@example.com', 'summary', 'Итог',
     'location', jsonb_build_object('brand_name', 'Нават', 'address', 'Ахунбаева, 129'),
     'visits', jsonb_build_array(jsonb_build_object('assignment_id', 'ac400000-0000-0000-0000-000000000001',
       'started_at', '2021-04-05T10:17:00+06:00', 'ended_at', '2021-04-05T11:30:00+06:00', 'percent', 80)),
     'notes', jsonb_build_array(jsonb_build_object('key', 'ac400000-0000-0000-0000-000000000001:q1',
       'visited_at', '2021-04-05T10:17:00+06:00', 'question', 'Меню', 'note', 'Долго',
       'photos', jsonb_build_array(jsonb_build_object('id', 'f4000000-0000-0000-0000-000000000001',
         'hidden', false))))),
   '2021-05-02 10:00+06'),
  ('e4000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000002', '2021-04-01',
   'sent', true, 'b2@example.com', false,
   '{"percent": 50, "visits": [], "notes": [], "show_time": false}', '2021-05-02 10:00+06');
insert into public.venue_reports (id, location_id, month, status, summary) values
  ('e4000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000001', '2021-05-01',
   'draft', 'Черновик');
set local session_replication_role = origin;

insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000002');

-- ─── Управляющий ────────────────────────────────────────────────────────────

-- Периоды управляющему закрыты: id берём заранее.
create temp table per on commit drop as
  select id from public.periods where starts_on = '2021-04-01';
grant select on per to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';

select pg_temp.ok((select array_agg(id) from public.manager_reports())
  = array['e4000000-0000-0000-0000-000000000001'::uuid], 'в списке только отправленный отчёт своей локации');
select pg_temp.ok((select percent = 80 and brand_name is not null from public.manager_reports()), 'балл для тренда');

create temp table mr on commit drop as
select public.manager_report('e4000000-0000-0000-0000-000000000001') as d;
select pg_temp.ok((select d ->> 'summary' = 'Итог' from mr), 'отчёт открывается');
select pg_temp.ok((select not (d ? 'manager_email') and not (d ? 'reviewed') from mr), 'без служебных полей');
select pg_temp.ok((select d -> 'visits' -> 0 ->> 'started_at' = '2021-04-05T12:00:00+06:00'
  and d -> 'visits' -> 0 -> 'ended_at' = 'null'::jsonb
  and d -> 'notes' -> 0 ->> 'visited_at' = '2021-04-05T12:00:00+06:00' from mr),
  'время визита скрыто: только дата');
-- id задания нет ни в визитах, ни в ключах примечаний.
select pg_temp.ok((select (d -> 'visits')::text not like '%ac400000%'
  and (d -> 'notes' -> 0 ->> 'key') not like '%ac400000%' and d::text not like '%Эрмек%' from mr),
  'ни id задания, ни имени официанта');
-- У фото только id: путь в хранилище содержит id агента, файл отдаёт функция manager-photo.
select pg_temp.ok((select d -> 'notes' -> 0 -> 'photos' -> 0 ? 'id'
  and d::text not like '%storage_path%' and d::text not like '%.jpg%' from mr),
  'у фото нет пути в хранилище');

select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000002')$q$,
  'P0002', 'черновик не открыть');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000003')$q$,
  'P0002', 'чужой отчёт не открыть');

select pg_temp.ok((select count(*) from storage.objects) = 0,
  'хранилище закрыто: имена файлов содержат id агента и время загрузки');
select pg_temp.ok((select count(*) from public.venue_reports) = 0, 'таблица отчётов закрыта');
select pg_temp.ok((select count(*) from public.assignments) = 0, 'задания закрыты');
select pg_temp.ok((select count(*) from public.reports) = 0, 'отчёты агентов закрыты');
select pg_temp.ok((select count(*) from public.photos) = 0, 'фото закрыты');
select pg_temp.ok((select count(*) from public.profiles) = 1, 'видит только свой профиль');
-- Справочники с методикой проверки закрыты: по лимиту чека и требованиям узнали бы гостя.
select pg_temp.ok((select count(*) from public.locations) = 0, 'локации закрыты');
select pg_temp.ok((select count(*) from public.brands) = 0, 'бренды с лимитом чека закрыты');
select pg_temp.ok((select count(*) from public.questionnaires) = 0
  and (select count(*) from public.questionnaire_versions) = 0
  and (select count(*) from public.sections) = 0
  and (select count(*) from public.questions) = 0
  and (select count(*) from public.question_options) = 0, 'опросники закрыты');
select pg_temp.ok((select count(*) from public.periods) = 0, 'периоды закрыты');
-- Телефон не сохраняется: ошибка «номер занят» выдала бы ему агентов.
select public.update_my_profile('Управляющий', '996000000001');
select pg_temp.ok((select phone is null from public.profiles
  where id = '50000000-0000-0000-0000-000000000001'), 'телефон управляющему не сохраняется');
select pg_temp.ok((select count(*) from public.manager_locations) = 1, 'свои привязки видит');
select pg_temp.fails($q$insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000002')$q$,
  '42501', 'сам себе заведение не добавит');
select pg_temp.fails($q$select public.venue_report('e4000000-0000-0000-0000-000000000001')$q$,
  '42501', 'админский отчёт закрыт');
select pg_temp.fails($q$select public.analytics_overview((select id from pg_temp.per))$q$,
  '42501', 'аналитика сети закрыта');
select pg_temp.ok((select count(*) from public.team_managers()) = 0, 'список управляющих закрыт');
reset role;

-- Отключённый управляющий не видит ничего.
update public.profiles set status = 'deactivated' where id = '50000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.manager_reports()) = 0, 'отключённый — пустой список');
select pg_temp.ok((select count(*) from storage.objects) = 0, 'и без фото');
reset role;
update public.profiles set status = 'active' where id = '50000000-0000-0000-0000-000000000001';

-- ─── Админ ──────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select location_ids = array['10c00000-0000-0000-0000-000000000001'::uuid]
  from public.team_managers() where id = '50000000-0000-0000-0000-000000000001'), 'админ видит управляющих');
insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000003');
delete from public.manager_locations where manager_id = '50000000-0000-0000-0000-000000000001'
  and location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) from public.manager_locations) = 2, 'админ привязывает и отвязывает');
select pg_temp.ok((select count(*) from public.manager_reports()) = 0, 'у админа своих заведений нет');
reset role;

-- Куратор и агент управляющих не видят и привязывать не могут.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.manager_locations) = 0, 'куратор не видит привязок');
select pg_temp.fails($q$insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000002')$q$,
  '42501', 'куратор не привязывает');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000001')$q$,
  'P0002', 'куратор не открывает отчёт управляющего');
reset role;

-- ─── Дополнительно (tester, #41) ────────────────────────────────────────────

-- Ещё два отправленных отчёта локации 1: за март без времени визитов (визиты около полуночи
-- по Бишкеку) и за февраль со временем. Отчёт другого управляющего уже есть (локация 2).
set local session_replication_role = replica;
insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email,
  show_time, snapshot, sent_at) values
  ('e4000000-0000-0000-0000-000000000004', '10c00000-0000-0000-0000-000000000001', '2021-03-01',
   'sent', true, 'boss@example.com', false, jsonb_build_object(
     'percent', 70, 'show_time', false,
     'visits', jsonb_build_array(
       -- 00:30 6 марта по Бишкеку = 18:30 5 марта UTC: дата должна быть 6-е.
       jsonb_build_object('assignment_id', 'ac400000-0000-0000-0000-000000000001',
         'started_at', '2021-03-05T18:30:00+00:00', 'ended_at', '2021-03-05T19:10:00+00:00'),
       -- 23:50 31 марта по Бишкеку: дата 31-е, не 1 апреля.
       jsonb_build_object('assignment_id', 'ac400000-0000-0000-0000-000000000002',
         'started_at', '2021-03-31T23:50:00+06:00', 'ended_at', null)),
     'notes', jsonb_build_array(jsonb_build_object('key', 'ac400000-0000-0000-0000-000000000002:q7',
       'visited_at', '2021-03-31T23:50:00+06:00', 'note', 'Поздно', 'photos', '[]'::jsonb))),
   '2021-04-02 10:00+06'),
  ('e4000000-0000-0000-0000-000000000005', '10c00000-0000-0000-0000-000000000001', '2021-02-01',
   'sent', true, 'boss@example.com', true, jsonb_build_object(
     'percent', 60, 'show_time', true,
     'visits', jsonb_build_array(jsonb_build_object('assignment_id', 'ac400000-0000-0000-0000-000000000001',
       'started_at', '2021-02-05T10:17:00+06:00', 'ended_at', '2021-02-05T11:30:00+06:00')),
     'notes', jsonb_build_array(jsonb_build_object('key', 'ac400000-0000-0000-0000-000000000001:q2',
       'visited_at', '2021-02-05T10:17:00+06:00', 'note', 'Хорошо', 'photos', '[]'::jsonb))),
   '2021-03-02 10:00+06');
set local session_replication_role = origin;
insert into storage.objects (bucket_id, name) values ('venue-pdfs', 'e4000000-0000-0000-0000-000000000001/x.pdf');

set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';
-- Пояс сессии не влияет на дату визита.
set local timezone = 'America/Los_Angeles';

select pg_temp.ok((select array_agg(id order by ord) from (select id, row_number() over () ord
    from public.manager_reports()) x)
  = array['e4000000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000004',
          'e4000000-0000-0000-0000-000000000005']::uuid[],
  'список: все отправленные своей локации, новые сверху');
select pg_temp.ok((select array_agg(percent order by month) from public.manager_reports())
  = array[60, 70, 80]::numeric[], 'тренд по месяцам из снимков');

create temp table mr_march on commit drop as
select public.manager_report('e4000000-0000-0000-0000-000000000004') as d;
select pg_temp.ok((select d -> 'visits' -> 0 ->> 'started_at' = '2021-03-06T12:00:00+06:00' from mr_march),
  'визит в 00:30 по Бишкеку — следующий день, хотя в UTC ещё прошлый');
select pg_temp.ok((select d -> 'visits' -> 1 ->> 'started_at' = '2021-03-31T12:00:00+06:00'
  and d -> 'notes' -> 0 ->> 'visited_at' = '2021-03-31T12:00:00+06:00' from mr_march),
  'визит в 23:50 31-го остаётся в марте');
select pg_temp.ok((select d -> 'visits' -> 0 -> 'ended_at' = 'null'::jsonb
  and d -> 'visits' -> 1 -> 'ended_at' = 'null'::jsonb from mr_march), 'конец визита скрыт');
select pg_temp.ok((select array_agg(v ->> 'assignment_id') = array['1', '2']
  and d -> 'notes' -> 0 ->> 'key' = '1' from mr_march, jsonb_array_elements(d -> 'visits') v group by d),
  'id заданий заменены порядковыми номерами');
select pg_temp.ok((select d::text not like '%ac400000%' and d::text not like '%:q7%' from mr_march),
  'ни id задания, ни id вопроса');

create temp table mr_feb on commit drop as
select public.manager_report('e4000000-0000-0000-0000-000000000005') as d;
select pg_temp.ok((select (d -> 'visits' -> 0 ->> 'started_at')::timestamptz = '2021-02-05 10:17+06'
  and (d -> 'visits' -> 0 ->> 'ended_at')::timestamptz = '2021-02-05 11:30+06'
  and (d -> 'notes' -> 0 ->> 'visited_at')::timestamptz = '2021-02-05 10:17+06' from mr_feb),
  'время включено админом — показано как есть');
select pg_temp.ok((select d::text not like '%ac400000%' from mr_feb), 'и со временем id задания нет');

-- Скрытое фото по известному пути не открыть; PDF писем и аналитика по своей локации закрыты.
select pg_temp.ok((select d::text not like '%f4000000-0000-0000-0000-000000000002%'
  and d::text like '%f4000000-0000-0000-0000-000000000001%' from mr), 'скрытого фото в отчёте нет');
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'venue-pdfs') = 0,
  'PDF писем заведениям закрыты');
select pg_temp.fails($q$select * from public.analytics_trend(
  (select id from pg_temp.per), null, null,
  '10c00000-0000-0000-0000-000000000001')$q$, '42501', 'аналитика своей локации тоже закрыта');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-0000000000ff')$q$,
  'P0002', 'несуществующий отчёт');
select pg_temp.fails($q$select * from public.review_queue(null)$q$, '42501', 'очередь проверки закрыта');
select pg_temp.fails($q$select * from public.board_periods()$q$, '42501', 'доска закрыта');
select pg_temp.fails($q$select * from public.plan_periods()$q$, '42501', 'план закрыт');
select pg_temp.fails($q$select * from public.payout_periods()$q$, '42501', 'выплаты закрыты');
select pg_temp.fails($q$select * from public.venue_months()$q$, '42501', 'месяцы отчётов закрыты');
select pg_temp.fails($q$select * from public.agent_history()$q$, '42501', 'история агента закрыта');
select pg_temp.ok((select count(*) from public.team_agents()) = 0
  and (select count(*) from public.team_curators()) = 0, 'команда закрыта');
select pg_temp.ok((select count(*) from public.notifications) = 0
  and (select count(*) from public.payouts) = 0
  and (select count(*) from public.audit_log) = 0
  and (select count(*) from public.venue_report_emails) = 0
  and (select count(*) from public.plan_items) = 0
  and (select count(*) from public.report_returns) = 0
  and (select count(*) from public.answers) = 0, 'служебные таблицы пусты для управляющего');
select pg_temp.fails($q$select count(*) from public.ai_usage$q$, '42501', 'журнал ИИ закрыт');
select pg_temp.fails($q$select count(*) from public.agent_invites$q$, '42501', 'приглашения закрыты');

-- Запись: ничего чужого не меняет.
select pg_temp.fails($q$update public.profiles set role = 'admin'
  where id = '50000000-0000-0000-0000-000000000001'$q$, '42501', 'роль себе не сменить');
update public.venue_reports set summary = 'взлом';
update public.locations set address = 'взлом';
delete from public.manager_locations;
select pg_temp.fails($q$insert into public.notifications (user_id, type)
  values ('50000000-0000-0000-0000-000000000001', 'x')$q$, '42501', 'уведомление не создать');
select pg_temp.fails($q$select public.venue_report_mark_sent('e4000000-0000-0000-0000-000000000001')$q$,
  '42501', 'отметить отправленным нельзя');
reset role;
reset timezone;
select pg_temp.ok((select count(*) from public.venue_reports where summary = 'взлом') = 0
  and (select count(*) from public.locations where address = 'взлом') = 0
  and (select count(*) from public.manager_locations) = 2, 'изменения управляющего не прошли');

-- Другой управляющий видит только своё.
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000002';
select pg_temp.ok((select array_agg(id) from public.manager_reports())
  = array['e4000000-0000-0000-0000-000000000003'::uuid], 'другой управляющий — только свой отчёт');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000001')$q$,
  'P0002', 'чужой отчёт другому управляющему не открыть');
select pg_temp.ok((select count(*) from storage.objects) = 0, 'и фото чужого заведения тоже');
reset role;

-- Второй управляющий той же локации видит то же самое.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000001');
select pg_temp.fails($q$insert into public.manager_locations values
  ('30000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001')$q$,
  '23514', 'агента управляющим не привязать и админу');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from public.manager_reports()) = 4, 'второй управляющий локации видит её отчёты');
select pg_temp.ok((select public.manager_report('e4000000-0000-0000-0000-000000000001') ->> 'summary') = 'Итог',
  'и открывает их');
reset role;

-- Отключённый: ничего, привязки сохраняются; включили обратно — доступ вернулся.
update public.profiles set status = 'deactivated' where id = '50000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000001')$q$,
  'P0002', 'отключённый не открывает отчёт');
select pg_temp.ok((select count(*) from public.locations) = 0, 'отключённый — без каталога');
select pg_temp.ok((select count(*) from public.manager_locations) = 0, 'отключённый — без привязок');
reset role;
select pg_temp.ok((select count(*) from public.manager_locations
  where manager_id = '50000000-0000-0000-0000-000000000001') = 1, 'заведения за отключённым сохранились');
update public.profiles set status = 'active' where id = '50000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.manager_reports()) = 3, 'включили — доступ вернулся');
reset role;

-- Отвязали локацию — отчёты и фото пропали.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
delete from public.manager_locations where manager_id = '50000000-0000-0000-0000-000000000001';
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.manager_reports()) = 0, 'отвязанный не видит отчётов');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000001')$q$,
  'P0002', 'и не открывает их');
select pg_temp.ok((select count(*) from storage.objects) = 0
  and (select count(*) from public.locations) = 0, 'ни фото, ни локации');
reset role;

-- Агент: привязок не видит, не создаёт и не удаляет; отчёты управляющего не открывает.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.manager_locations) = 0, 'агент не видит привязок');
select pg_temp.fails($q$insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000003')$q$,
  '42501', 'агент не привязывает');
delete from public.manager_locations;
select pg_temp.ok((select count(*) from public.manager_reports()) = 0, 'у агента нет отчётов управляющего');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000003')$q$,
  'P0002', 'агент не открывает отчёт управляющего');
select pg_temp.ok((select count(*) from public.team_managers()) = 0, 'агент не видит управляющих');
reset role;
-- Куратор тоже не отвязывает.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
delete from public.manager_locations;
select pg_temp.ok((select count(*) from public.team_managers()) = 0, 'куратор не видит управляющих');
reset role;
select pg_temp.ok((select count(*) from public.manager_locations) = 2, 'агент и куратор ничего не отвязали');

-- Гость без входа: ни таблицы, ни функций.
set local role anon;
select pg_temp.fails($q$select count(*) from public.manager_locations$q$, '42501', 'гость: привязки закрыты');
select pg_temp.fails($q$select * from public.manager_reports()$q$, '42501', 'гость: список закрыт');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000001')$q$,
  '42501', 'гость: отчёт закрыт');
reset role;

-- SPEC §2: id агента нет «ни на экране, ни через API».
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000002';
select pg_temp.ok((select public.manager_report('e4000000-0000-0000-0000-000000000001')::text
  not like '%30000000-0000-0000-0000-000000000001%'), 'в отчёте управляющего нет id агента');
reset role;

rollback;
\echo 'managers tests: ok'
