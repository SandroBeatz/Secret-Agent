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
   'a3000000-0000-0000-0000-000000000003', 'test/fork.jpg'),
  -- Фото визита без вопроса.
  ('f1000000-0000-0000-0000-000000000003', 'ed000000-0000-0000-0000-000000000001',
   null, 'test/visit.jpg');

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

-- Фото визита: запись «задание:photos» без вопроса и примечания, без пути хранилища.
select pg_temp.ok((select count(*) = 1 from v, jsonb_array_elements(d -> 'notes') n
  where n ->> 'key' like '%:photos' and n ->> 'question' is null and n ->> 'note' is null
    and n -> 'photos' = '[{"id": "f1000000-0000-0000-0000-000000000003", "hidden": false}]'),
  'фото визита без вопроса');

-- Примечания: отзыв, два примечания с фото, по времени визита; фото визита — после вопросов
-- своего визита.
select pg_temp.ok((select jsonb_array_length(d -> 'notes') = 4
  and d -> 'notes' -> 2 ->> 'key' like '%:photos'
  and d -> 'notes' -> 0 ->> 'note' = 'Тёплый приём'
  and d -> 'notes' -> 1 ->> 'note' = 'Меню через 7 минут'
  and d -> 'notes' -> 1 -> 'photos' -> 0 ->> 'id' = 'f1000000-0000-0000-0000-000000000001'
  -- Путь хранилища содержит id агента: в отчёт он не попадает.
  and d -> 'notes' -> 1 -> 'photos' -> 0 -> 'storage_path' is null
  and d -> 'notes' -> 3 ->> 'note' = 'Пятна на приборах' from v), 'примечания и фото');

-- ─── tester: фото визита — скрыть запись целиком и по одному, заморозка ──────
-- SPEC 9: админ выбирает, какие фото войдут; фото визита — отдельной записью без вопроса.
-- Второе фото визита того же визита и фото визита из марта (в апрельский отчёт не входит).
reset role;
set local session_replication_role = replica;
insert into public.photos (id, report_id, question_id, storage_path, created_at) values
  ('f1000000-0000-0000-0000-000000000004', 'ed000000-0000-0000-0000-000000000001',
   null, 'test/visit-2.jpg', now() + interval '1 minute'),
  ('f1000000-0000-0000-0000-000000000005', 'ed000000-0000-0000-0000-000000000003',
   null, 'test/march.jpg', now());
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

savepoint visit_photos;
update public.venue_reports set hidden_photos = array['f1000000-0000-0000-0000-000000000003'::uuid]
where id = (select id from r);
delete from v;
insert into v select public.venue_report((select id from r));
select pg_temp.ok((select count(*) = 1 from v, jsonb_array_elements(d -> 'notes') n
  where n ->> 'key' like '%:photos'), 'одна запись фото визита на визит, мартовского фото нет');
select pg_temp.ok((select n -> 'photos' = '[{"id": "f1000000-0000-0000-0000-000000000003", "hidden": true},
    {"id": "f1000000-0000-0000-0000-000000000004", "hidden": false}]'
    and not (n ->> 'hidden')::boolean
  from v, jsonb_array_elements(d -> 'notes') n where n ->> 'key' like '%:photos'),
  'фото визита по порядку съёмки; скрытое помечено, запись видна');

update public.venue_reports set status = 'ready', reviewed = true where id = (select id from r);
select public.venue_report_mark_sent((select id from r));
delete from v;
insert into v select public.venue_report((select id from r));
select pg_temp.ok((select n -> 'photos' = '[{"id": "f1000000-0000-0000-0000-000000000004", "hidden": false}]'
  from v, jsonb_array_elements(d -> 'notes') n where n ->> 'key' like '%:photos'),
  'в отправленном снимке скрытого фото визита нет');
rollback to savepoint visit_photos;

savepoint visit_photos_note;
update public.venue_reports set hidden_notes = array['ac000000-0000-0000-0000-000000000001:photos'],
  status = 'ready', reviewed = true
where id = (select id from r);
delete from v;
insert into v select public.venue_report((select id from r));
select pg_temp.ok((select (n ->> 'hidden')::boolean
  from v, jsonb_array_elements(d -> 'notes') n where n ->> 'key' like '%:photos'),
  'запись фото визита скрывается целиком');
select public.venue_report_mark_sent((select id from r));
delete from v;
insert into v select public.venue_report((select id from r));
select pg_temp.ok((select count(*) = 0 from v, jsonb_array_elements(d -> 'notes') n
  where n ->> 'key' like '%:photos'), 'скрытая запись фото визита в снимок не попала');
select pg_temp.ok((select d::text not like '%f1000000-0000-0000-0000-000000000003%'
  and d::text not like '%f1000000-0000-0000-0000-000000000004%' from v),
  'в снимке нет ни одного фото скрытой записи');
rollback to savepoint visit_photos_note;
delete from v;
insert into v select public.venue_report((select id from r));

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

-- ═══ Июнь 2021: отказы, просрочки, частично закрытый месяц, шкалы ═════════════
-- SPEC 9 «Как устроено», SPEC 8 «Как считаются показатели».

create temp table jun on commit drop as
select (public.ensure_period('2021-06-01')).id as j1,
  (public.ensure_period('2021-06-16')).id as j2,
  (public.ensure_period('2021-05-16')).id as y2;
grant select on jun to authenticated;

set local session_replication_role = replica;

-- Ещё три вымышленные локации в Бишкеке у первого куратора.
insert into public.locations (id, city_id, brand_id, address, curator_id, manager_email) values
  ('10c00000-0000-0000-0000-000000000011', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-000000000002', 'ул. Пробная, 11', '20000000-0000-0000-0000-000000000001', null),
  ('10c00000-0000-0000-0000-000000000012', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-000000000003', 'ул. Пробная, 12', '20000000-0000-0000-0000-000000000001', null),
  ('10c00000-0000-0000-0000-000000000013', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-000000000003', 'ул. Пробная, 13', '20000000-0000-0000-0000-000000000001', null);

-- L1 (Нават): 1-я половина принята 9/10, 2-я — отказ агента; в мае 4/10.
-- L2 (Капито): принят отчёт с максимумом 0, второе задание просрочено.
-- L3 (Скайберри, второй куратор): отказ и отмена — принятых нет.
-- L4 (Нават, Ош): 1-я половина 5/10, 2-я ещё назначена — месяц закрыт частично.
-- L11: отчёт с максимумом 0 и отчёт 3/4. L12: возвращено на доработку. L13: только отменённое.
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit, reason) values
  ('ac000000-0000-0000-0000-000000000101', (select j1 from jun), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000102', (select j2 from jun), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'declined',
   'a1000000-0000-0000-0000-000000000001', 2000, 'Не смог'),
  ('ac000000-0000-0000-0000-000000000103', (select y2 from jun), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000201', (select j1 from jun), '10c00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000202', (select j2 from jun), '10c00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'overdue',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000301', (select j1 from jun), '10c00000-0000-0000-0000-000000000003',
   '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003', 'declined',
   'a1000000-0000-0000-0000-000000000001', 2000, 'Заболел'),
  ('ac000000-0000-0000-0000-000000000302', (select j2 from jun), '10c00000-0000-0000-0000-000000000003',
   '20000000-0000-0000-0000-000000000002', null, 'cancelled',
   'a1000000-0000-0000-0000-000000000001', 2000, 'Ремонт'),
  ('ac000000-0000-0000-0000-000000000401', (select j1 from jun), '10c00000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000000402', (select j2 from jun), '10c00000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004', 'assigned',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000001101', (select j1 from jun), '10c00000-0000-0000-0000-000000000011',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000001102', (select j2 from jun), '10c00000-0000-0000-0000-000000000011',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000001201', (select j1 from jun), '10c00000-0000-0000-0000-000000000012',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'returned',
   'a1000000-0000-0000-0000-000000000001', 2000, null),
  ('ac000000-0000-0000-0000-000000001301', (select j1 from jun), '10c00000-0000-0000-0000-000000000013',
   '20000000-0000-0000-0000-000000000001', null, 'cancelled',
   'a1000000-0000-0000-0000-000000000001', 2000, 'Закрыта');

insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, visit_started_at, visit_ended_at, waiter_name, review) values
  ('ed000000-0000-0000-0000-000000000101', 'ac000000-0000-0000-0000-000000000101',
   'a1000000-0000-0000-0000-000000000001', 9, 10,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000001": {"points": 9, "max": 10, "percent": 90},
     "ca000000-0000-0000-0000-000000000002": {"points": 0, "max": 0, "percent": null}}}',
   '2021-06-05 12:00+06', '2021-06-05 10:00+06', '2021-06-05 11:00+06', 'Официант Тестовый', null),
  ('ed000000-0000-0000-0000-000000000103', 'ac000000-0000-0000-0000-000000000103',
   'a1000000-0000-0000-0000-000000000001', 4, 10, '{}', '2021-05-20 12:00+06', null, null, null, null),
  ('ed000000-0000-0000-0000-000000000201', 'ac000000-0000-0000-0000-000000000201',
   'a1000000-0000-0000-0000-000000000001', 0, 0, '{}', '2021-06-06 12:00+06', null, null, null, null),
  ('ed000000-0000-0000-0000-000000000401', 'ac000000-0000-0000-0000-000000000401',
   'a1000000-0000-0000-0000-000000000001', 5, 10, '{}', '2021-06-07 12:00+06', null, null, null, null),
  ('ed000000-0000-0000-0000-000000001101', 'ac000000-0000-0000-0000-000000001101',
   'a1000000-0000-0000-0000-000000000001', 0, 0, '{}', '2021-06-08 12:00+06', null, null, null, null),
  ('ed000000-0000-0000-0000-000000001102', 'ac000000-0000-0000-0000-000000001102',
   'a1000000-0000-0000-0000-000000000001', 3, 4, '{}', '2021-06-20 12:00+06', null, null, null, null),
  ('ed000000-0000-0000-0000-000000001201', 'ac000000-0000-0000-0000-000000001201',
   'a1000000-0000-0000-0000-000000000001', 10, 10, '{}', '2021-06-09 12:00+06', null, null, null, null);

-- Ответы L1: шкала 0–3 на максимум, 0/3 на ноль с пустым примечанием, «Неприменимо — исключать»
-- с примечанием, штраф (максимум 0), «Неприменимо — ставить максимум», условный вопрос скрыт
-- (на «Есть детская комната» ответ «Нет»), но ответ на него с примечанием есть.
insert into public.answers (report_id, question_id, option_id, not_applicable, note) values
  ('ed000000-0000-0000-0000-000000000101', 'a3000000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000013', false, null),
  ('ed000000-0000-0000-0000-000000000101', 'a3000000-0000-0000-0000-000000000002',
   'a4000000-0000-0000-0000-000000000020', false, '   '),
  ('ed000000-0000-0000-0000-000000000101', 'a3000000-0000-0000-0000-000000000003',
   null, true, 'Меню не принесли'),
  ('ed000000-0000-0000-0000-000000000101', 'a3000000-0000-0000-0000-000000000004',
   'a4000000-0000-0000-0000-000000000041', false, null),
  ('ed000000-0000-0000-0000-000000000101', 'a3000000-0000-0000-0000-000000000006',
   null, true, null),
  ('ed000000-0000-0000-0000-000000000101', 'a3000000-0000-0000-0000-000000000007',
   'a4000000-0000-0000-0000-000000000071', false, null),
  ('ed000000-0000-0000-0000-000000000101', 'a3000000-0000-0000-0000-000000000008',
   'a4000000-0000-0000-0000-000000000080', false, 'Скрытый условием вопрос');

-- Фото лежат так, как их кладёт приложение: <задание>/<агент>/<фото>.jpg.
insert into public.photos (id, report_id, question_id, storage_path) values
  ('f1000000-0000-0000-0000-000000000101', 'ed000000-0000-0000-0000-000000000101',
   'a3000000-0000-0000-0000-000000000001',
   'ac000000-0000-0000-0000-000000000101/30000000-0000-0000-0000-000000000001/f1000000-0000-0000-0000-000000000101.jpg'),
  ('f1000000-0000-0000-0000-000000000102', 'ed000000-0000-0000-0000-000000000101',
   'a3000000-0000-0000-0000-000000000002',
   'ac000000-0000-0000-0000-000000000101/30000000-0000-0000-0000-000000000001/f1000000-0000-0000-0000-000000000102.jpg'),
  ('f1000000-0000-0000-0000-000000000103', 'ed000000-0000-0000-0000-000000000101',
   'a3000000-0000-0000-0000-000000000008',
   'ac000000-0000-0000-0000-000000000101/30000000-0000-0000-0000-000000000001/f1000000-0000-0000-0000-000000000103.jpg');

set local session_replication_role = origin;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table jm on commit drop as select * from public.venue_month('2021-06-01');

select pg_temp.ok((select count(*) = 6 from jm), 'июнь: шесть локаций, только отменённое не в списке');
select pg_temp.ok(not exists (select 1 from jm where location_id = '10c00000-0000-0000-0000-000000000013'),
  'локация только с отменённым заданием не в списке');
select pg_temp.ok((select visits = 1 and planned = 2 and pg_temp.near(percent, 90) and state = 'draft'
  from jm where location_id = '10c00000-0000-0000-0000-000000000001'),
  'L1: принят один, второй — отказ: визиты закрыты, черновик');
select pg_temp.ok((select visits = 1 and planned = 2 and percent is null and state = 'draft'
  from jm where location_id = '10c00000-0000-0000-0000-000000000002'),
  'L2: принят отчёт с максимумом 0, второй просрочен: черновик без процента');
select pg_temp.ok((select visits = 0 and planned = 1 and state = 'waiting'
  from jm where location_id = '10c00000-0000-0000-0000-000000000003'),
  'L3: отказ и отмена, принятых нет — ждёт визитов');
select pg_temp.ok((select visits = 1 and planned = 2 and state = 'waiting'
  from jm where location_id = '10c00000-0000-0000-0000-000000000004'),
  'L4: месяц закрыт частично — ждёт визитов');
select pg_temp.ok((select visits = 2 and pg_temp.near(percent, 75) and state = 'draft'
  from jm where location_id = '10c00000-0000-0000-0000-000000000011'),
  'L11: отчёт с максимумом 0 в средний не входит, визит считается');
select pg_temp.ok((select visits = 0 and state = 'waiting'
  from jm where location_id = '10c00000-0000-0000-0000-000000000012'),
  'L12: возвращено на доработку — ждёт визитов');
select pg_temp.ok((select manager_email = 'manager1@example.test'
  from jm where location_id = '10c00000-0000-0000-0000-000000000001'), 'email управляющего из локации');

-- «Сформировать все»: только L1, L2, L11; повтор — ничего.
select pg_temp.ok(public.venue_reports_generate('2021-06-01') = 3, 'июнь: три готовых черновика');
select pg_temp.ok(public.venue_reports_generate('2021-06-01') = 0, 'июнь: повтор ничего не создаёт');
select pg_temp.ok((select count(*) = 3 from public.venue_reports where month = '2021-06-01'
  and status = 'draft' and not reviewed
  and location_id in ('10c00000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000002',
                      '10c00000-0000-0000-0000-000000000011')), 'созданы именно готовые черновики');
-- По одной локации: без принятых — нет, с одним принятым при незакрытом месяце — можно.
select pg_temp.ok(public.venue_reports_generate('2021-06-01', '10c00000-0000-0000-0000-000000000003') = 0,
  'L3: без принятых визитов черновика нет');
select pg_temp.ok(public.venue_reports_generate('2021-06-01', '10c00000-0000-0000-0000-000000000012') = 0,
  'L12: визит на доработке — черновика нет');
select pg_temp.ok(public.venue_reports_generate('2021-06-01', '10c00000-0000-0000-0000-000000000004') = 1,
  'L4: черновик можно открыть раньше, есть принятый визит');
select pg_temp.ok(public.venue_reports_generate('2021-06-01', '10c00000-0000-0000-0000-000000000004') = 0,
  'L4: повтор по одной локации ничего не создаёт');
select pg_temp.ok((select report_id is not null from public.venue_month('2021-06-01')
  where location_id = '10c00000-0000-0000-0000-000000000004'), 'L4: черновик виден в списке');
select pg_temp.ok(public.venue_reports_generate('2021-06-01', '10c00000-0000-0000-0000-000000000013') = 0,
  'L13: только отменённое — черновика нет');

create temp table jr on commit drop as
select location_id, id from public.venue_reports where month = '2021-06-01';
grant select on jr to authenticated;

-- ─── L1: средние, вопросы, примечания ──────────────────────────────────────

create temp table jv on commit drop as
select public.venue_report((select id from jr where location_id = '10c00000-0000-0000-0000-000000000001')) as d;
grant select, insert, delete on jv to authenticated;

select pg_temp.ok((select pg_temp.near((d ->> 'percent')::numeric, 90) and (d ->> 'reports')::int = 1
  from jv), 'L1: балл месяца — только принятый визит');
select pg_temp.ok((select pg_temp.near((d ->> 'previous')::numeric, 40) from jv), 'L1: прошлый месяц — май');
-- Бренд Нават в июне: L1 90% и L4 (Ош) 50%.
select pg_temp.ok((select pg_temp.near((d ->> 'brand')::numeric, 70) from jv), 'L1: среднее по бренду');
select pg_temp.ok((select jsonb_array_length(d -> 'categories') = 1
  and d -> 'categories' -> 0 ->> 'id' = 'ca000000-0000-0000-0000-000000000001'
  and pg_temp.near((d -> 'categories' -> 0 ->> 'percent')::numeric, 90) from jv),
  'категория без максимума в среднее не входит');
select pg_temp.ok((select jsonb_array_length(d -> 'visits') = 1 from jv), 'L1: отказ не визит');

-- Сильные: 0–3 на максимум и «Неприменимо — максимум». Слабые: 0/3 на ноль.
-- Не входят: «Неприменимо — исключать», штраф, скрытый условием вопрос, вопрос с максимумом 0.
select pg_temp.ok((select (select array_agg(e ->> 'text' order by e ->> 'text' collate "C")
    from jsonb_array_elements(d -> 'strengths') e) = array['Чистота входной группы', 'Чистота зеркал']
  from jv), 'сильные места: 100% и «Неприменимо — максимум»');
select pg_temp.ok((select jsonb_array_length(d -> 'weaknesses') = 1
  and d -> 'weaknesses' -> 0 ->> 'text' = 'Гостя поприветствовали'
  and pg_temp.near((d -> 'weaknesses' -> 0 ->> 'percent')::numeric, 0) from jv),
  'слабые места: только показанные вопросы с процентом');
select pg_temp.ok((select d::text not like '%Безопасность детской комнаты%'
  and d::text not like '%Скрытый условием вопрос%'
  and d::text not like '%f1000000-0000-0000-0000-000000000103%' from jv),
  'скрытый условием вопрос, его примечание и фото в отчёт не попадают');

-- Примечания: фото без текста, пустое примечание с фото, примечание к «Неприменимо».
select pg_temp.ok((select jsonb_array_length(d -> 'notes') = 3 from jv), 'L1: три примечания');
select pg_temp.ok((select count(*) = 1 from jv, jsonb_array_elements(d -> 'notes') n
  where n ->> 'key' = 'ac000000-0000-0000-0000-000000000101:a3000000-0000-0000-0000-000000000002'
    and n ->> 'note' is null and jsonb_array_length(n -> 'photos') = 1), 'пустое примечание не текст');
select pg_temp.ok((select count(*) = 1 from jv, jsonb_array_elements(d -> 'notes') n
  where n ->> 'note' = 'Меню не принесли'), 'примечание к «Неприменимо» есть');
select pg_temp.ok((select d::text not like '%Официант Тестовый%' and d::text not like '%Агент %'
  from jv), 'ни официанта, ни имени агента');
select pg_temp.ok((select not (d ->> 'show_time')::boolean from jv), 'время визитов по умолчанию скрыто');

-- ─── Готов к отправке — только после «Текст проверен» ──────────────────────

do $$ begin
  update public.venue_reports set status = 'ready'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: без проверки текста отчёт не готов';
exception when check_violation then null;
end $$;

update public.venue_reports set reviewed = true, status = 'ready', show_time = true,
  hidden_notes = array['ac000000-0000-0000-0000-000000000101:a3000000-0000-0000-0000-000000000003'],
  hidden_photos = array['f1000000-0000-0000-0000-000000000102'::uuid],
  summary = 'Итог', recommendations = 'Совет'
where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');

do $$ begin
  update public.venue_reports set reviewed = false
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: готовый отчёт без проверки текста';
exception when check_violation then null;
end $$;

select pg_temp.ok((select state = 'ready' and reviewed from public.venue_month('2021-06-01')
  where location_id = '10c00000-0000-0000-0000-000000000001'), 'L1 в списке: готов к отправке');

-- Обратно в черновик и снова готов — можно.
update public.venue_reports set status = 'draft'
where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
update public.venue_reports set status = 'ready'
where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');

-- ─── Прямая запись мимо функций ────────────────────────────────────────────

do $$ begin
  update public.venue_reports set status = 'sent'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: статус «отправлен» напрямую не ставится';
exception when insufficient_privilege or check_violation then null;
end $$;
do $$ begin
  update public.venue_reports set snapshot = '{"percent": 100}'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: снимок напрямую не пишется';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.venue_reports set sent_at = now()
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: время отправки напрямую не пишется';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.venue_reports set sent_by = '10000000-0000-0000-0000-000000000001'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: кто отправил, напрямую не пишется';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.venue_reports set month = '2021-05-01'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: месяц не меняется';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.venue_reports set location_id = '10c00000-0000-0000-0000-000000000002'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: локация не меняется';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into public.venue_reports (location_id, month, status, reviewed, snapshot, sent_at)
  values ('10c00000-0000-0000-0000-000000000003', '2021-06-01', 'sent', true, '{}', now());
  raise exception 'Не выполнено: отчёт напрямую не создаётся';
exception when insufficient_privilege then null;
end $$;
-- Отправленный отчёт не меняется — и удалить его тоже нельзя (иначе на его месте новый черновик).
do $$ begin
  delete from public.venue_reports
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  raise exception 'Не выполнено: отчёт напрямую не удаляется';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.venue_report_live((select id from jr where location_id = '10c00000-0000-0000-0000-000000000001'));
  raise exception 'Не выполнено: живые данные только через venue_report';
exception when insufficient_privilege then null;
end $$;

-- ─── Отправка L1: что попадает в снимок ────────────────────────────────────

create temp table js on commit drop as
select public.venue_report_mark_sent((select id from jr where location_id = '10c00000-0000-0000-0000-000000000001')) as d;
grant select on js to authenticated;

select pg_temp.ok((select d ->> 'status' = 'sent' and d ->> 'sent_at' is not null
  and d ->> 'summary' = 'Итог' and d ->> 'recommendations' = 'Совет' and (d ->> 'show_time')::boolean
  and pg_temp.near((d ->> 'previous')::numeric, 40) and pg_temp.near((d ->> 'brand')::numeric, 70)
  from js), 'в снимке текст, средние и показ времени');
select pg_temp.ok((select jsonb_array_length(d -> 'notes') = 2
  and d::text not like '%Меню не принесли%'
  and (d -> 'notes')::text not like '%f1000000-0000-0000-0000-000000000102%'
  and (d -> 'notes')::text like '%f1000000-0000-0000-0000-000000000101%' from js),
  'в снимке нет скрытого примечания и скрытого фото, видимое фото есть');
select pg_temp.ok((select (select snapshot from public.venue_reports
    where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001')) = d from js),
  'снимок в таблице совпадает с ответом');
select pg_temp.ok((select state = 'sent' and sent_at is not null from public.venue_month('2021-06-01')
  where location_id = '10c00000-0000-0000-0000-000000000001'), 'L1 в списке: отправлен');

-- Повторная отметка ничего не меняет и в журнал второй раз не пишет.
select pg_temp.ok((select public.venue_report_mark_sent((select id from jr
    where location_id = '10c00000-0000-0000-0000-000000000001')) = d from js), 'повторная отметка — тот же снимок');
select pg_temp.ok((select count(*) = 1 from public.audit_log where entity = 'venue_report' and action = 'sent'
  and entity_id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001')),
  'в журнале одна отправка');

-- Данные поменялись — отправленный не меняется, ни через функцию, ни напрямую.
reset role;
set local session_replication_role = replica;
update public.reports set score_points = 1 where id = 'ed000000-0000-0000-0000-000000000101';
update public.answers set note = 'Добавлено позже' where report_id = 'ed000000-0000-0000-0000-000000000101'
  and question_id = 'a3000000-0000-0000-0000-000000000001';
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

select pg_temp.ok((select public.venue_report((select id from jr
    where location_id = '10c00000-0000-0000-0000-000000000001')) = d from js),
  'отправленный отчёт не меняется после правки отчёта агента');
do $$ begin
  update public.venue_reports set hidden_notes = '{}'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  if found then raise exception 'Не выполнено: отправленный отчёт нельзя менять'; end if;
exception when others then
  if sqlerrm like 'Не выполнено%' then raise; end if;
end $$;
do $$ begin
  update public.venue_reports set status = 'draft'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000001');
  if found then raise exception 'Не выполнено: отправленный не возвращается в черновик'; end if;
exception when others then
  if sqlerrm like 'Не выполнено%' then raise; end if;
end $$;
-- Черновик — живой: правка отчёта L11 сразу видна.
select pg_temp.ok(pg_temp.near((public.venue_report((select id from jr
    where location_id = '10c00000-0000-0000-0000-000000000011')) ->> 'percent')::numeric, 75),
  'L11: черновик до правки');
reset role;
update public.reports set score_points = 4 where id = 'ed000000-0000-0000-0000-000000001102';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.near((public.venue_report((select id from jr
    where location_id = '10c00000-0000-0000-0000-000000000011')) ->> 'percent')::numeric, 100),
  'L11: черновик пересчитывается при открытии');

-- ─── L11 и L2: максимум 0, выбор одного периода ────────────────────────────

delete from jv;
insert into jv select public.venue_report((select id from jr where location_id = '10c00000-0000-0000-0000-000000000011'));
select pg_temp.ok((select (d ->> 'reports')::int = 2 and jsonb_array_length(d -> 'visits') = 2
  and d -> 'previous' = 'null'::jsonb from jv),
  'L11: оба визита в отчёте, прошлого месяца нет');

update public.venue_reports set period_ids = array[(select j1 from jun)]
where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000011');
delete from jv;
insert into jv select public.venue_report((select id from jr where location_id = '10c00000-0000-0000-0000-000000000011'));
select pg_temp.ok((select (d ->> 'reports')::int = 1 and d -> 'percent' = 'null'::jsonb
  and (d -> 'periods' -> 0 ->> 'selected')::boolean and not (d -> 'periods' -> 1 ->> 'selected')::boolean
  from jv), 'L11: первый период — только отчёт с максимумом 0, процента нет');

delete from jv;
insert into jv select public.venue_report((select id from jr where location_id = '10c00000-0000-0000-0000-000000000002'));
select pg_temp.ok((select d -> 'percent' = 'null'::jsonb and (d ->> 'reports')::int = 1
  and jsonb_array_length(d -> 'categories') = 0 and jsonb_array_length(d -> 'strengths') = 0
  and jsonb_array_length(d -> 'weaknesses') = 0 from jv), 'L2: отчёт с максимумом 0 — без процента');

-- Готов к отправке — только с адресом управляющего, и адрес правильный.
select pg_temp.ok((select manager_email is null from public.venue_reports
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000011')),
  'L11: у локации нет email — в черновике пусто');
do $$ begin
  update public.venue_reports set reviewed = true, status = 'ready'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000011');
  raise exception 'Не выполнено: готовый отчёт без адреса';
exception when check_violation then null;
end $$;
do $$ begin
  update public.venue_reports set manager_email = 'не адрес'
  where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000011');
  raise exception 'Не выполнено: неверный адрес сохранился';
exception when check_violation then null;
end $$;

-- Отправка с одним периодом: в снимке только он.
update public.venue_reports set period_ids = array[(select j2 from jun)], reviewed = true, status = 'ready',
  manager_email = 'manager11@example.test'
where id = (select id from jr where location_id = '10c00000-0000-0000-0000-000000000011');
select public.venue_report_mark_sent((select id from jr where location_id = '10c00000-0000-0000-0000-000000000011'));
reset role;
update public.reports set score_points = 0 where id = 'ed000000-0000-0000-0000-000000001102';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
delete from jv;
insert into jv select public.venue_report((select id from jr where location_id = '10c00000-0000-0000-0000-000000000011'));
select pg_temp.ok((select (d ->> 'reports')::int = 1 and pg_temp.near((d ->> 'percent')::numeric, 100)
  and not (d -> 'periods' -> 0 ->> 'selected')::boolean and (d -> 'periods' -> 1 ->> 'selected')::boolean
  from jv), 'снимок с одним периодом');

-- ─── Права: куратор своего и чужого города, агент, гость ───────────────────

reset role;
create temp table before_rights on commit drop as
select id, summary, status, hidden_notes from public.venue_reports;

set local role authenticated;
do $$
declare
  who uuid;
  n integer;
begin
  foreach who in array array['20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001']::uuid[] loop
    perform set_config('request.jwt.claim.sub', who::text, true);
    select count(*) into n from public.venue_reports;
    if n <> 0 then raise exception 'Не выполнено: % видит отчёты заведениям', who; end if;
    update public.venue_reports set summary = 'Чужая правка', hidden_notes = '{}';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'Не выполнено: % меняет отчёты заведениям', who; end if;
    begin
      delete from public.venue_reports;
      get diagnostics n = row_count;
      if n <> 0 then raise exception 'Не выполнено: % удаляет отчёты заведениям', who; end if;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.venue_months();
      raise exception 'Не выполнено: % видит месяцы', who;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.venue_reports_generate('2021-06-01', '10c00000-0000-0000-0000-000000000004');
      raise exception 'Не выполнено: % формирует черновик', who;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.venue_report_mark_sent((select id from jr where location_id = '10c00000-0000-0000-0000-000000000002'));
      raise exception 'Не выполнено: % отправляет отчёт', who;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.venue_report((select id from jr where location_id = '10c00000-0000-0000-0000-000000000002'));
      raise exception 'Не выполнено: % открывает отчёт', who;
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;

reset role;
select pg_temp.ok((select count(*) = (select count(*) from before_rights) from public.venue_reports v
  join before_rights b using (id)
  where v.summary is not distinct from b.summary and v.status = b.status and v.hidden_notes = b.hidden_notes),
  'куратор и агент ничего не изменили и не удалили');

set local role anon;
do $$ begin
  perform 1 from public.venue_reports;
  raise exception 'Не выполнено: гость читает таблицу';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.venue_reports set summary = 'x';
  raise exception 'Не выполнено: гость пишет в таблицу';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.venue_month('2021-06-01');
  raise exception 'Не выполнено: гостю список недоступен';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.venue_report_mark_sent((select gen_random_uuid()));
  raise exception 'Не выполнено: гостю отправка недоступна';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ─── Уведомление «месяц готов» ─────────────────────────────────────────────

-- Июнь: у L4 второе задание ещё открыто. Закрытие другого задания уведомления не даёт.
update public.assignments set status = 'overdue' where id = 'ac000000-0000-0000-0000-000000001201';
select pg_temp.ok((select count(*) = 0 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-06-01'), 'июнь: открыто задание L4 — не готов');
-- Последнее задание просрочено — уведомление админу, кураторам и агентам — нет.
update public.assignments set status = 'overdue' where id = 'ac000000-0000-0000-0000-000000000402';
select pg_temp.ok((select count(*) = 1 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-06-01'), 'июнь готов: одно уведомление, только админу');
select pg_temp.ok((select user_id = '10000000-0000-0000-0000-000000000001' from public.notifications
  where type = 'venue_month_ready' and payload ->> 'month' = '2021-06-01'), 'уведомление у админа');
-- Ещё одна смена статуса в готовом месяце — второго нет.
update public.assignments set status = 'cancelled', reason = 'Тест' where id = 'ac000000-0000-0000-0000-000000000402';
select pg_temp.ok((select count(*) = 1 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-06-01'), 'июнь: уведомление одно');

-- Февраль 2021: вторая половина кончается 28-го; последнее задание закрыто отменой.
create temp table feb on commit drop as
select (public.ensure_period('2021-02-01')).id as f1, (public.ensure_period('2021-02-16')).id as f2;
set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit) values
  ('ac000000-0000-0000-0000-000000000501', (select f1 from feb), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ac000000-0000-0000-0000-000000000502', (select f2 from feb), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', null, 'planned',
   'a1000000-0000-0000-0000-000000000001', 2000);
set local session_replication_role = origin;
update public.assignments set status = 'cancelled', reason = 'Тест' where id = 'ac000000-0000-0000-0000-000000000502';
select pg_temp.ok((select count(*) = 1 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-02-01'), 'февраль: месяц готов после отмены последнего задания');

-- Сентябрь 2021: всё закрыли до конца месяца, триггер промолчал (вставка без триггеров).
-- Ежедневная проверка находит готовый месяц; вторая проверка второго уведомления не даёт.
create temp table sep on commit drop as
select (public.ensure_period('2021-09-01')).id as s1, (public.ensure_period('2021-09-16')).id as s2;
set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit) values
  ('ac000000-0000-0000-0000-000000000701', (select s1 from sep), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ac000000-0000-0000-0000-000000000702', (select s2 from sep), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000);
set local session_replication_role = origin;
select pg_temp.ok((select count(*) = 0 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-09-01'), 'сентябрь: триггер не сработал');
select public.venue_month_check('2021-09-01');
select public.venue_month_check('2021-09-01');
select pg_temp.ok((select count(*) = 1 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2021-09-01'), 'проверка по расписанию: одно уведомление');
-- Месяц без второй половины и месяц без периодов — не готовы.
create temp table aug on commit drop as select (public.ensure_period('2021-08-01')).id as g1;
select public.venue_month_check('2021-08-01');
select public.venue_month_check('2021-11-01');
select pg_temp.ok((select count(*) = 0 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' in ('2021-08-01', '2021-11-01')), 'неполный или пустой месяц не готов');

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
do $$ begin
  perform public.venue_month_check('2021-09-01');
  raise exception 'Не выполнено: проверку месяца нельзя вызвать из приложения';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.venue_months_due();
  raise exception 'Не выполнено: ежедневную проверку нельзя вызвать из приложения';
exception when insufficient_privilege then null;
end $$;
reset role;

-- Январь 2099: все задания закрыты, но периоды не закончились — уведомления нет
-- (не зависит от сегодняшней даты до 2099 года).
create temp table fut on commit drop as
select (public.ensure_period('2099-01-01')).id as u1, (public.ensure_period('2099-01-16')).id as u2;
set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit) values
  ('ac000000-0000-0000-0000-000000000601', (select u1 from fut), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'curator_review',
   'a1000000-0000-0000-0000-000000000001', 2000);
set local session_replication_role = origin;
update public.assignments set status = 'approved' where id = 'ac000000-0000-0000-0000-000000000601';
select pg_temp.ok((select count(*) = 0 from public.notifications where type = 'venue_month_ready'
  and payload ->> 'month' = '2099-01-01'), 'периоды не закончились — месяц не готов');

-- ─── Расхождения со спецификацией ──────────────────────────────────────────
-- Каждая проверка ниже описывает ошибку приложения. Все собираются в один список,
-- чтобы одна не прятала другую.

create temp table bugs (label text) on commit drop;
grant insert on bugs to authenticated;

-- 1. SPEC 9: агента нельзя вычислить. Путь фото — <задание>/<агент>/<файл>, и id агента
--    уходит в данные отчёта и в замороженный снимок.
insert into bugs select 'id агента в пути фото в данных отчёта и снимке'
where exists (select 1 from public.venue_reports
  where month = '2021-06-01' and snapshot::text like '%30000000-0000-0000-0000-00000000000%');


do $$
declare
  list text;
begin
  select string_agg(label, '; ') into list from bugs;
  if list is not null then
    raise exception 'Не выполнено (ошибки приложения): %', list;
  end if;
end $$;

reset role;
rollback;

\echo 'venue reports: ok'
