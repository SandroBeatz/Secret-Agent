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
-- id задания нет ни в визитах, ни в ключах примечаний (путь к фото — служебный, имени в нём нет).
select pg_temp.ok((select (d -> 'visits')::text not like '%ac400000%'
  and (d -> 'notes' -> 0 ->> 'key') not like '%ac400000%' and d::text not like '%Эрмек%' from mr),
  'ни id задания, ни имени официанта');
select pg_temp.ok((select d -> 'notes' -> 0 -> 'photos' -> 0 ->> 'storage_path' like '%shown.jpg' from mr),
  'путь к фото из отчёта');

select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000002')$q$,
  'P0002', 'черновик не открыть');
select pg_temp.fails($q$select public.manager_report('e4000000-0000-0000-0000-000000000003')$q$,
  'P0002', 'чужой отчёт не открыть');

select pg_temp.ok((select array_agg(name) from storage.objects)
  = array['ac400000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/shown.jpg'],
  'видно только фото из отправленного отчёта');
select pg_temp.ok((select count(*) from public.venue_reports) = 0, 'таблица отчётов закрыта');
select pg_temp.ok((select count(*) from public.assignments) = 0, 'задания закрыты');
select pg_temp.ok((select count(*) from public.reports) = 0, 'отчёты агентов закрыты');
select pg_temp.ok((select count(*) from public.photos) = 0, 'фото закрыты');
select pg_temp.ok((select count(*) from public.profiles) = 1, 'видит только свой профиль');
select pg_temp.ok((select array_agg(id) from public.locations)
  = array['10c00000-0000-0000-0000-000000000001'::uuid], 'в каталоге — только свои заведения');
select pg_temp.ok((select count(*) from public.manager_locations) = 1, 'свои привязки видит');
select pg_temp.fails($q$insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000002')$q$,
  '42501', 'сам себе заведение не добавит');
select pg_temp.fails($q$select public.venue_report('e4000000-0000-0000-0000-000000000001')$q$,
  '42501', 'админский отчёт закрыт');
select pg_temp.fails($q$select public.analytics_overview((select id from public.periods where starts_on = '2021-04-01'))$q$,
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

rollback;
\echo 'managers tests: ok'
