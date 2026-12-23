-- Ежемесячные отчёты заведениям (#37): список месяца, черновики, данные отчёта без имени
-- агента, выбор периода, скрытые примечания и фото, заморозка при отправке, уведомление
-- «месяц готов», доступ только у админа.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/venue_reports.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.near(value numeric, expected numeric) returns boolean
language sql as $$ select value is not null and abs(value - expected) < 0.001 $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.near(numeric, numeric)
  to authenticated, anon;

-- ─── Данные: апрель 2021 (два периода) и март 2021 ──────────────────────────

create temp table per on commit drop as
select (public.ensure_period('2021-04-01')).id as a1,
  (public.ensure_period('2021-04-16')).id as a2,
  (public.ensure_period('2021-03-16')).id as m2;
grant select on per to authenticated;

set local session_replication_role = replica;

-- Локация 1: два принятых визита в апреле (80% и 60%), один в марте (50%).
-- Локация 2: в апреле одно задание ещё на проверке — «ждёт визитов».
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit, reason) values
  ('ac000000-0000-0000-0000-000000000001', (select a1 from per), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000002', (select a2 from per), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000003', (select m2 from per), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000004', (select a1 from per), '10c00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'curator_review',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  -- Отменённое задание локации 3 в список месяца не попадает.
  ('ac000000-0000-0000-0000-000000000005', (select a1 from per), '10c00000-0000-0000-0000-000000000003',
   '20000000-0000-0000-0000-000000000001', null, 'cancelled',
   'a1000000-0000-0000-0000-000000000001', 2000, 'Закрыта');

insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, visit_started_at, visit_ended_at, waiter_name, review) values
  ('ed000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000001',
   'a1000000-0000-0000-0000-000000000001', 8, 10,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000001": {"points": 4, "max": 5, "percent": 80}}}',
   '2021-04-05 12:00+06', '2021-04-05 10:00+06', '2021-04-05 11:30+06', 'Эрмек', 'Тёплый приём'),
  ('ed000000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-000000000002',
   'a1000000-0000-0000-0000-000000000001', 6, 10,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000001": {"points": 2, "max": 5, "percent": 40}}}',
   '2021-04-20 20:00+06', null, null, null, null),
  ('ed000000-0000-0000-0000-000000000003', 'ac000000-0000-0000-0000-000000000003',
   'a1000000-0000-0000-0000-000000000001', 5, 10, '{}', '2021-03-20 12:00+06', null, null, null, null),
  ('ed000000-0000-0000-0000-000000000004', 'ac000000-0000-0000-0000-000000000004',
   'a1000000-0000-0000-0000-000000000001', 9, 10, '{}', '2021-04-06 12:00+06', null, null, null, null);

insert into public.answers (report_id, question_id, option_id, note) values
  ('ed000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000013', null),
  ('ed000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000003',
   'a4000000-0000-0000-0000-000000000031', 'Меню через 7 минут'),
  ('ed000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000013', null),
  ('ed000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000003',
   'a4000000-0000-0000-0000-000000000033', 'Пятна на приборах');

insert into public.photos (id, report_id, question_id, storage_path) values
  ('f1000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000003', 'test/menu.jpg'),
  ('f1000000-0000-0000-0000-000000000002', 'ed000000-0000-0000-0000-000000000002',
   'a3000000-0000-0000-0000-000000000003', 'test/fork.jpg');

set local session_replication_role = origin;

-- ─── Админ: список месяца ───────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

select pg_temp.ok((select count(*) = 1 from public.venue_months() m
  where m.month = '2021-04-01' and m.periods = 2), 'апрель в списке месяцев, два периода');

create temp table m on commit drop as select * from public.venue_month('2021-04-01');

select pg_temp.ok((select count(*) = 2 from m), 'две локации: отменённое задание не считается');
select pg_temp.ok((select visits = 2 and planned = 2 and pg_temp.near(percent, 70)
  and state = 'draft' and report_id is null
  from m where location_id = '10c00000-0000-0000-0000-000000000001'),
  'локация 1: два визита, средний 70%, можно сформировать');
select pg_temp.ok((select visits = 0 and planned = 1 and state = 'waiting'
  from m where location_id = '10c00000-0000-0000-0000-000000000002'),
  'локация 2: задание на проверке — ждёт визитов');

-- «Сформировать все» создаёт только готовые; второй раз — ничего.
select pg_temp.ok(public.venue_reports_generate('2021-04-01') = 1, 'сформирован один черновик');
select pg_temp.ok(public.venue_reports_generate('2021-04-01') = 0, 'повтор ничего не создаёт');

create temp table r on commit drop as
select id from public.venue_reports where location_id = '10c00000-0000-0000-0000-000000000001'
  and month = '2021-04-01';
grant select on r to authenticated;

-- ─── Данные отчёта ──────────────────────────────────────────────────────────

create temp table v on commit drop as select public.venue_report((select id from r)) as d;
grant select, insert, delete on v to authenticated;

select pg_temp.ok((select d -> 'location' ->> 'brand_name' = 'Нават' and (d ->> 'reports')::int = 2
  and pg_temp.near((d ->> 'percent')::numeric, 70)
  and pg_temp.near((d ->> 'previous')::numeric, 50) from v), 'балл месяца и прошлый месяц');
select pg_temp.ok((select jsonb_array_length(d -> 'periods') = 2
  and (d -> 'periods' -> 0 ->> 'selected')::boolean and (d -> 'periods' -> 1 ->> 'selected')::boolean
  from v), 'оба периода выбраны');
select pg_temp.ok((select jsonb_array_length(d -> 'visits') = 2
  and d -> 'visits' -> 1 ->> 'started_at' is not null from v),
  'два визита; без начала визита берётся время сдачи');
select pg_temp.ok((select pg_temp.near((d -> 'categories' -> 0 ->> 'percent')::numeric, 60) from v),
  'категория — среднее по визитам');
select pg_temp.ok((select d -> 'strengths' -> 0 ->> 'text' = 'Чистота входной группы'
  and d -> 'weaknesses' -> 0 ->> 'text' = 'Подача меню' from v), 'сильные и слабые места');

-- Ни имени агента, ни официанта, ни id агента нигде нет.
select pg_temp.ok((select d::text not like '%Арсен%' and d::text not like '%Эрмек%'
  and d::text not like '%30000000-0000-0000-0000-00000000000%' from v), 'имени агента в отчёте нет');

-- Примечания: отзыв, два примечания с фото, по времени визита.
select pg_temp.ok((select jsonb_array_length(d -> 'notes') = 3
  and d -> 'notes' -> 0 ->> 'note' = 'Тёплый приём'
  and d -> 'notes' -> 1 ->> 'note' = 'Меню через 7 минут'
  and d -> 'notes' -> 1 -> 'photos' -> 0 ->> 'storage_path' = 'test/menu.jpg'
  and d -> 'notes' -> 2 ->> 'note' = 'Пятна на приборах' from v), 'примечания и фото');

-- Черновик отправить нельзя.
do $$ begin
  perform public.venue_report_mark_sent((select id from r));
  raise exception 'Не выполнено: черновик нельзя отправить';
exception when check_violation then null;
end $$;

-- ─── Один период, скрытые примечания и фото ────────────────────────────────

update public.venue_reports set period_ids = array[(select a2 from per)],
  hidden_notes = array['ac000000-0000-0000-0000-000000000002:a3000000-0000-0000-0000-000000000003'],
  summary = 'Хороший месяц', reviewed = true, status = 'ready'
where id = (select id from r);

delete from v;
insert into v select public.venue_report((select id from r));
select pg_temp.ok((select (d ->> 'reports')::int = 1 and pg_temp.near((d ->> 'percent')::numeric, 60)
  and not (d -> 'periods' -> 0 ->> 'selected')::boolean from v), 'только второй период');
select pg_temp.ok((select (d -> 'notes' -> 0 ->> 'hidden')::boolean from v),
  'скрытое примечание помечено, но видно админу');

-- ─── Отправка: снимок не меняется ───────────────────────────────────────────

select public.venue_report_mark_sent((select id from r));
delete from v;
insert into v select public.venue_report((select id from r));
select pg_temp.ok((select d ->> 'status' = 'sent' and jsonb_array_length(d -> 'notes') = 0
  and d ->> 'summary' = 'Хороший месяц' from v), 'в снимке нет скрытого примечания');

reset role;
set local session_replication_role = replica;
update public.reports set score_points = 10 where id = 'ed000000-0000-0000-0000-000000000002';
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

select pg_temp.ok(pg_temp.near((public.venue_report((select id from r)) ->> 'percent')::numeric, 60),
  'отправленный отчёт не меняется после правки данных');

do $$ begin
  update public.venue_reports set summary = 'Другое' where id = (select id from r);
  if found then raise exception 'Не выполнено: отправленный отчёт нельзя менять'; end if;
exception when others then
  if sqlerrm like 'Не выполнено%' then raise; end if;
end $$;

select pg_temp.ok((select count(*) = 1 from public.audit_log where entity = 'venue_report'
  and entity_id = (select id from r) and action = 'sent'), 'отправка в журнале');

-- Без принятых визитов черновик не создаётся.
select pg_temp.ok(public.venue_reports_generate('2021-04-01', '10c00000-0000-0000-0000-000000000002') = 0,
  'локация без визитов: черновика нет');

-- ─── Уведомление «месяц готов» ─────────────────────────────────────────────

reset role;
update public.assignments set status = 'approved' where id = 'ac000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) = 1 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-04-01'
  and user_id = '10000000-0000-0000-0000-000000000001'), 'админ узнал, что апрель готов');
update public.assignments set status = 'admin_review' where id = 'ac000000-0000-0000-0000-000000000004';
update public.assignments set status = 'approved' where id = 'ac000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) = 1 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-04-01'
  and user_id = '10000000-0000-0000-0000-000000000001'), 'уведомление одно');
-- Текущий месяц не закончен — уведомления нет.
select pg_temp.ok((select count(*) = 0 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = date_trunc('month', now() at time zone 'Asia/Bishkek')::date::text),
  'незаконченный месяц не готов');

-- ─── Доступ ─────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.venue_reports), 'куратор не видит отчёты');
do $$ begin
  perform public.venue_month('2021-04-01');
  raise exception 'Не выполнено: куратору список недоступен';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.venue_report((select id from r));
  raise exception 'Не выполнено: куратору отчёт недоступен';
exception when insufficient_privilege then null;
end $$;

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
do $$ begin
  perform public.venue_reports_generate('2021-04-01');
  raise exception 'Не выполнено: агенту формирование недоступно';
exception when insufficient_privilege then null;
end $$;

reset role;
rollback;

\echo 'venue reports: ok'
