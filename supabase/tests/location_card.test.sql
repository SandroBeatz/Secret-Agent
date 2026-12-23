-- Карточка локации (#33): разделы, отчёты, примечания и фото, официанты, границы доступа;
-- принятый отчёт старше двух месяцев открывается по ссылке.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/location_card.test.sql (на базе с seed.sql, всё откатывается)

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

-- ─── Данные: локация 1, отчёт в текущем периоде и в прошлом ────────────────

create temp table per on commit drop as
select (select id from public.periods
        where starts_on <= (now() at time zone 'Asia/Bishkek')::date
          and ends_on >= (now() at time zone 'Asia/Bishkek')::date) as cur,
  (public.ensure_period((select starts_on - 1 from public.periods
     where starts_on <= (now() at time zone 'Asia/Bishkek')::date
       and ends_on >= (now() at time zone 'Asia/Bishkek')::date))).id as prev,
  -- Период полугодовой давности: окно тренда в 6 периодов его не захватывает.
  (public.ensure_period(((now() at time zone 'Asia/Bishkek')::date - 200))).id as old;
grant select on per to authenticated;

set local session_replication_role = replica;

update public.assignments set status = 'approved'
where location_id = '10c00000-0000-0000-0000-000000000001' and period_id = (select cur from per);

insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit) values
  ('ab000000-0000-0000-0000-000000000001', (select prev from per), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ab000000-0000-0000-0000-000000000002', (select old from per), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  -- На проверке: в карточку не входит.
  ('ab000000-0000-0000-0000-000000000003', (select prev from per), '10c00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'admin_review',
   'a1000000-0000-0000-0000-000000000001', 2000);

-- Разделы: Входная группа …01, Обслуживание …02, Туалетные комнаты …03.
insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, visit_started_at, waiter_name, review)
select 'ef000000-0000-0000-0000-000000000001', a.id, 'a1000000-0000-0000-0000-000000000001', 10, 20,
  '{"bySection": {"a2000000-0000-0000-0000-000000000001": {"points": 3, "max": 6, "percent": 50},
    "a2000000-0000-0000-0000-000000000002": {"points": 7, "max": 10, "percent": 70},
    "a2000000-0000-0000-0000-000000000003": {"points": 0, "max": 0, "percent": null}}}',
  now(), now() - interval '1 day', ' Эрмек ', 'Хороший вечер'
from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001' and a.period_id = (select cur from per);

insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, visit_started_at, waiter_name) values
  ('ef000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000001',
   'a1000000-0000-0000-0000-000000000001', 18, 20,
   '{"bySection": {"a2000000-0000-0000-0000-000000000001": {"points": 6, "max": 6, "percent": 100}}}',
   now() - interval '15 days', now() - interval '16 days', 'эрмек'),
  ('ef000000-0000-0000-0000-000000000003', 'ab000000-0000-0000-0000-000000000002',
   'a1000000-0000-0000-0000-000000000001', 5, 20, '{}', now() - interval '200 days',
   now() - interval '200 days', 'Нурбек'),
  ('ef000000-0000-0000-0000-000000000004', 'ab000000-0000-0000-0000-000000000003',
   'a1000000-0000-0000-0000-000000000001', 5, 20, '{}', now(), now(), 'Айпери');

insert into public.answers (report_id, question_id, option_id, note) values
  ('ef000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000013', 'Грязный коврик'),
  ('ef000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000005', null, '   '),
  ('ef000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000003', null, 'Меню через 7 минут');

insert into public.photos (id, report_id, question_id, storage_path) values
  ('f0000000-0000-0000-0000-000000000001', 'ef000000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000001', 'test/door.jpg'),
  -- Фото без примечания тоже попадает в карточку.
  ('f0000000-0000-0000-0000-000000000002', 'ef000000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000005', 'test/dish.jpg');

set local session_replication_role = origin;

-- ─── Админ ──────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table card on commit drop as
select public.analytics_location('10c00000-0000-0000-0000-000000000001', (select cur from per)) as c;

select pg_temp.ok((select c -> 'location' ->> 'brand_name' = 'Нават'
  and c -> 'location' ->> 'questionnaire' like '% v1' from card), 'шапка: бренд и опросник');

-- Разделы — только за выбранный период; раздел без максимума не входит.
select pg_temp.ok((select jsonb_array_length(c -> 'sections') = 2
  and c -> 'sections' -> 0 ->> 'title' = 'Входная группа'
  and pg_temp.near((c -> 'sections' -> 0 ->> 'percent')::numeric, 50)
  and pg_temp.near((c -> 'sections' -> 1 ->> 'percent')::numeric, 70) from card),
  'разделы за период по порядку');

-- Отчёты окна: два принятых, новый сверху. Полугодовой и непринятый не входят.
select pg_temp.ok((select jsonb_array_length(c -> 'reports') = 2
  and pg_temp.near((c -> 'reports' -> 0 ->> 'percent')::numeric, 50)
  and c -> 'reports' -> 1 ->> 'assignment_id' = 'ab000000-0000-0000-0000-000000000001' from card),
  'отчёты окна, новые сверху');

-- Примечания: отзыв, примечание с фото, фото без примечания; пустое примечание — нет.
select pg_temp.ok((select jsonb_array_length(c -> 'notes') = 4 from card), 'четыре записи');
select pg_temp.ok((select c -> 'notes' -> 0 ->> 'note' = 'Хороший вечер'
  and c -> 'notes' -> 0 ->> 'question' is null from card), 'сначала общий отзыв');
select pg_temp.ok((select c -> 'notes' -> 1 ->> 'note' = 'Грязный коврик'
  and c -> 'notes' -> 1 ->> 'section' = 'Входная группа'
  and c -> 'notes' -> 1 -> 'photos' -> 0 ->> 'storage_path' = 'test/door.jpg' from card),
  'примечание с фото');
select pg_temp.ok((select c -> 'notes' -> 2 ->> 'note' is null
  and jsonb_array_length(c -> 'notes' -> 2 -> 'photos') = 1 from card), 'фото без примечания');
select pg_temp.ok((select c -> 'notes' -> 3 ->> 'note' = 'Меню через 7 минут'
  and c -> 'notes' -> 3 ->> 'waiter_name' = 'эрмек' from card), 'прошлый период ниже');

-- Официанты: регистр и пробелы не делят одного человека на двоих.
select pg_temp.ok((select jsonb_array_length(c -> 'waiters') = 1
  and (c -> 'waiters' -> 0 ->> 'visits')::int = 2
  and pg_temp.near((c -> 'waiters' -> 0 ->> 'percent')::numeric, 70) from card),
  'официант по двум визитам, 50% и 90%');

-- Нет принятых отчётов в окне — null.
select pg_temp.ok(public.analytics_location('10c00000-0000-0000-0000-000000000003',
  (select cur from per)) is null, 'пустая локация — null');

-- Принятый отчёт полугодовой давности: в списке «Приняты» его нет, по ссылке открывается.
select pg_temp.ok((select count(*) = 0 from public.review_queue()
  where id = 'ab000000-0000-0000-0000-000000000002'), 'старый не в списке');
select pg_temp.ok((select count(*) = 1 from public.review_queue('ab000000-0000-0000-0000-000000000002')),
  'старый открывается по ссылке');

-- ─── Куратор ────────────────────────────────────────────────────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.analytics_location('10c00000-0000-0000-0000-000000000001',
  (select cur from per)) is not null, 'свой куратор видит карточку');
select pg_temp.ok((select count(*) = 0 from public.review_queue('ab000000-0000-0000-0000-000000000002')),
  'куратору принятый отчёт по ссылке не открывается');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok(public.analytics_location('10c00000-0000-0000-0000-000000000001',
  (select cur from per)) is null, 'чужой куратор — пусто');

-- Агент — отказ.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.analytics_location('10c00000-0000-0000-0000-000000000001',
    (select cur from per));
  raise exception 'агент не должен видеть карточку';
exception when insufficient_privilege then null;
end $$;

reset role;
rollback;

\echo 'location card: ok'
