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
   'a3000000-0000-0000-0000-000000000005', 'test/dish.jpg'),
  -- Фото визита без вопроса — своя запись после вопросов визита.
  ('f0000000-0000-0000-0000-000000000003', 'ef000000-0000-0000-0000-000000000001',
   null, 'test/visit.jpg');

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
select pg_temp.ok((select jsonb_array_length(c -> 'notes') = 5 from card), 'пять записей');
select pg_temp.ok((select c -> 'notes' -> 0 ->> 'note' = 'Хороший вечер'
  and c -> 'notes' -> 0 ->> 'question' is null from card), 'сначала общий отзыв');
select pg_temp.ok((select c -> 'notes' -> 1 ->> 'note' = 'Грязный коврик'
  and c -> 'notes' -> 1 ->> 'section' = 'Входная группа'
  and c -> 'notes' -> 1 -> 'photos' -> 0 ->> 'storage_path' = 'test/door.jpg' from card),
  'примечание с фото');
select pg_temp.ok((select c -> 'notes' -> 2 ->> 'note' is null
  and jsonb_array_length(c -> 'notes' -> 2 -> 'photos') = 1 from card), 'фото без примечания');
select pg_temp.ok((select c -> 'notes' -> 3 ->> 'note' is null
  and c -> 'notes' -> 3 ->> 'question' is null and c -> 'notes' -> 3 ->> 'question_id' is null
  and jsonb_array_length(c -> 'notes' -> 3 -> 'photos') = 1
  and c -> 'notes' -> 3 -> 'photos' -> 0 ->> 'storage_path' = 'test/visit.jpg' from card),
  'фото визита без вопроса — после вопросов визита');
select pg_temp.ok((select c -> 'notes' -> 4 ->> 'note' = 'Меню через 7 минут'
  and c -> 'notes' -> 4 ->> 'waiter_name' = 'эрмек' from card), 'прошлый период ниже');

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

-- ═══ Дополнительно: фиксированные периоды 2020 года, от текущей даты не зависят ═══
-- Периоды: 16.03 (pa), 01.03 (pb), 01.02 (pc), 16.12.2019 (pd). 16.02, 16.01 и 01.01
-- не созданы: окно по датам не должно из-за этого тянуться дальше.

create temp table fx on commit drop as
select (public.ensure_period('2020-03-16')).id as pa, (public.ensure_period('2020-03-01')).id as pb,
  (public.ensure_period('2020-02-01')).id as pc, (public.ensure_period('2019-12-16')).id as pd;
grant select on fx to authenticated, anon;

set local session_replication_role = replica;

insert into public.locations (id, city_id, brand_id, address, curator_id) values
  ('1cc00000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-000000000001', 'ул. Проверочная, 9', '20000000-0000-0000-0000-000000000001'),
  ('1cc00000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-000000000001', 'ул. Проверочная, 11', '20000000-0000-0000-0000-000000000001');

-- Версия 2 того же опросника: разделы с другими id и другим порядком.
insert into public.questionnaire_versions (id, questionnaire_id, number, status) values
  ('b1000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 2, 'draft');
insert into public.sections (id, version_id, title, position) values
  ('b2000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000002', 'Обслуживание', 1),
  ('b2000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'Входная группа', 2),
  ('b2000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000002', 'Пустой раздел', 3);
insert into public.questions (id, version_id, section_id, category_id, text, position, lineage_id) values
  ('b3000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000002',
   'b2000000-0000-0000-0000-000000000002', 'ca000000-0000-0000-0000-000000000003', 'Чистота двери', 1,
   'b3000000-0000-0000-0000-000000000001');

insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit) values
  -- Локация L: pa — куратор 1, v2; pb — второй куратор того же города; pc — максимум 0;
  -- pd — седьмая половина месяца назад; отменённое в pa не входит.
  ('ac000000-0000-0000-0000-000000000001', (select pa from fx), '1cc00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'b1000000-0000-0000-0000-000000000002', 2000),
  ('ac000000-0000-0000-0000-000000000002', (select pb from fx), '1cc00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ac000000-0000-0000-0000-000000000003', (select pc from fx), '1cc00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ac000000-0000-0000-0000-000000000004', (select pd from fx), '1cc00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  -- Локация L2: ни одного отчёта, который входит в аналитику.
  ('ac000000-0000-0000-0000-000000000011', (select pa from fx), '1cc00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ac000000-0000-0000-0000-000000000012', (select pb from fx), '1cc00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'returned',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ac000000-0000-0000-0000-000000000013', (select pc from fx), '1cc00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'curator_review',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('ac000000-0000-0000-0000-000000000014', (select pd from fx), '1cc00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'admin_review',
   'a1000000-0000-0000-0000-000000000001', 2000);

insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit, reason) values
  ('ac000000-0000-0000-0000-000000000005', (select pa from fx), '1cc00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'cancelled',
   'a1000000-0000-0000-0000-000000000001', 2000, 'Отменено в тесте');

insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, visit_started_at, waiter_name, review) values
  -- Время визита не записано: дата берётся из отправки. Отзыв из пробелов — не запись.
  ('ed000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000001',
   'b1000000-0000-0000-0000-000000000002', 30, 40,
   '{"bySection": {"b2000000-0000-0000-0000-000000000001": {"points": 5, "max": 10, "percent": 50},
     "b2000000-0000-0000-0000-000000000002": {"points": 6, "max": 6, "percent": 100},
     "b2000000-0000-0000-0000-000000000003": {"points": 0, "max": 0, "percent": null}}}',
   '2020-03-20 12:00+06', null, '  ЭРМЕК ', '   '),
  ('ed000000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-000000000002',
   'a1000000-0000-0000-0000-000000000001', 20, 40,
   '{"bySection": {"a2000000-0000-0000-0000-000000000001": {"points": 2, "max": 5, "percent": 40}}}',
   '2020-03-06 12:00+06', '2020-03-05 19:00+06', 'Эрмек', 'Отзыв о визите'),
  ('ed000000-0000-0000-0000-000000000003', 'ac000000-0000-0000-0000-000000000003',
   'a1000000-0000-0000-0000-000000000001', 0, 0, '{}',
   '2020-02-06 12:00+06', '2020-02-05 19:00+06', 'эрмек', null),
  ('ed000000-0000-0000-0000-000000000004', 'ac000000-0000-0000-0000-000000000004',
   'a1000000-0000-0000-0000-000000000001', 40, 40, '{}',
   '2019-12-20 12:00+06', '2019-12-20 10:00+06', null, null),
  ('ed000000-0000-0000-0000-000000000005', 'ac000000-0000-0000-0000-000000000005',
   'a1000000-0000-0000-0000-000000000001', 10, 40, '{}',
   '2020-03-25 12:00+06', '2020-03-25 10:00+06', 'Отменённый', 'Отзыв отменённого визита'),
  -- L2: принят, но без балла; остальные не приняты.
  ('ed000000-0000-0000-0000-000000000011', 'ac000000-0000-0000-0000-000000000011',
   'a1000000-0000-0000-0000-000000000001', null, null, null,
   '2020-03-20 12:00+06', '2020-03-20 10:00+06', 'Айбек', 'Без балла'),
  ('ed000000-0000-0000-0000-000000000012', 'ac000000-0000-0000-0000-000000000012',
   'a1000000-0000-0000-0000-000000000001', 10, 40, '{}',
   '2020-03-06 12:00+06', '2020-03-05 10:00+06', 'Айбек', 'Возвращён'),
  ('ed000000-0000-0000-0000-000000000013', 'ac000000-0000-0000-0000-000000000013',
   'a1000000-0000-0000-0000-000000000001', 10, 40, '{}',
   '2020-02-06 12:00+06', '2020-02-05 10:00+06', 'Айбек', 'На проверке у куратора'),
  ('ed000000-0000-0000-0000-000000000014', 'ac000000-0000-0000-0000-000000000014',
   'a1000000-0000-0000-0000-000000000001', 10, 40, '{}',
   '2019-12-20 12:00+06', '2019-12-20 10:00+06', 'Айбек', 'На проверке у админа');

insert into public.answers (report_id, question_id, option_id, note) values
  ('ed000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000001', null, 'Дверь в пятнах'),
  ('ed000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000011', 'Коврик сбит'),
  -- Детской комнаты нет (вариант «Нет»): вопрос 8 скрыт, его примечание и фото — остатки черновика.
  ('ed000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000007',
   'a4000000-0000-0000-0000-000000000071', null),
  ('ed000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000008',
   'a4000000-0000-0000-0000-000000000080', 'Скрытое примечание'),
  -- Детская комната есть: вопрос 8 показан, его примечание входит.
  ('ed000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000007',
   'a4000000-0000-0000-0000-000000000072', null),
  ('ed000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000008',
   'a4000000-0000-0000-0000-000000000080', 'Розетки открыты'),
  ('ed000000-0000-0000-0000-000000000005', 'a3000000-0000-0000-0000-000000000001', null, 'Отменённое примечание'),
  ('ed000000-0000-0000-0000-000000000011', 'a3000000-0000-0000-0000-000000000001', null, 'Без балла'),
  ('ed000000-0000-0000-0000-000000000012', 'a3000000-0000-0000-0000-000000000001', null, 'Возвращён');

insert into public.photos (id, report_id, question_id, storage_path, created_at) values
  ('f1000000-0000-0000-0000-000000000002', 'ed000000-0000-0000-0000-000000000001',
   'b3000000-0000-0000-0000-000000000001', 'test/fx-door-2.jpg', '2020-03-20 11:02+06'),
  ('f1000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000001',
   'b3000000-0000-0000-0000-000000000001', 'test/fx-door-1.jpg', '2020-03-20 11:01+06'),
  -- Фото только к скрытому вопросу, без своего ответа на него — тоже не входит.
  ('f1000000-0000-0000-0000-000000000003', 'ed000000-0000-0000-0000-000000000002',
   'a3000000-0000-0000-0000-000000000008', 'test/fx-hidden.jpg', '2020-03-05 19:30+06'),
  ('f1000000-0000-0000-0000-000000000004', 'ed000000-0000-0000-0000-000000000005',
   'a3000000-0000-0000-0000-000000000001', 'test/fx-cancelled.jpg', '2020-03-25 10:30+06');

set local session_replication_role = origin;

-- ─── Админ: окно, разделы, примечания, официанты ────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table fcard on commit drop as
select public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx)) as c;

select pg_temp.ok((select c -> 'location' ->> 'address' = 'ул. Проверочная, 9'
  and c -> 'location' ->> 'questionnaire' like '% v2' from fcard),
  'опросник шапки — из последнего отчёта (v2)');

-- Отчёты: pa, pb, pc новые сверху; отчёт с максимумом 0 есть, процента нет; отменённый — нет.
select pg_temp.ok((select (c -> 'reports' -> 0 ->> 'assignment_id') = 'ac000000-0000-0000-0000-000000000001'
  and (c -> 'reports' -> 1 ->> 'assignment_id') = 'ac000000-0000-0000-0000-000000000002'
  and (c -> 'reports' -> 2 ->> 'assignment_id') = 'ac000000-0000-0000-0000-000000000003'
  and pg_temp.near((c -> 'reports' -> 0 ->> 'percent')::numeric, 75)
  and c -> 'reports' -> 2 -> 'percent' = 'null'::jsonb from fcard),
  'отчёты окна по убыванию, максимум 0 — без процента');
select pg_temp.ok((select not (c -> 'reports' @> '[{"assignment_id": "ac000000-0000-0000-0000-000000000005"}]')
  from fcard), 'отменённое задание не входит');
select pg_temp.ok((select c -> 'reports' -> 0 ->> 'visited_at' is not null
  and (c -> 'reports' -> 0 ->> 'visited_at')::timestamptz = '2020-03-20 12:00+06' from fcard),
  'без времени визита — дата отправки');

-- Разделы версии 2 по её порядку; раздел без максимума не входит; pb в разделы не попадает.
select pg_temp.ok((select jsonb_array_length(c -> 'sections') = 2
  and c -> 'sections' -> 0 ->> 'title' = 'Обслуживание'
  and pg_temp.near((c -> 'sections' -> 0 ->> 'percent')::numeric, 50)
  and c -> 'sections' -> 1 ->> 'title' = 'Входная группа'
  and pg_temp.near((c -> 'sections' -> 1 ->> 'percent')::numeric, 100)
  and (c -> 'sections' -> 1 ->> 'reports')::int = 1 from fcard), 'разделы v2 за выбранный период');
select pg_temp.ok((select jsonb_array_length(c -> 'sections') = 1
  and c -> 'sections' -> 0 ->> 'title' = 'Входная группа'
  and pg_temp.near((c -> 'sections' -> 0 ->> 'percent')::numeric, 40)
  from (select public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pb from fx)) c) t),
  'в другом периоде — разделы его отчёта (v1)');

-- Примечания: R1 (два фото по порядку загрузки), R2 отзыв, R2 вопрос 1, R3 показанный вопрос 8.
select pg_temp.ok((select jsonb_array_length(c -> 'notes') = 4 from fcard), 'четыре записи примечаний');
select pg_temp.ok((select c -> 'notes' -> 0 ->> 'note' = 'Дверь в пятнах'
  and c -> 'notes' -> 0 ->> 'section' = 'Входная группа'
  and jsonb_array_length(c -> 'notes' -> 0 -> 'photos') = 2
  and c -> 'notes' -> 0 -> 'photos' -> 0 ->> 'storage_path' = 'test/fx-door-1.jpg'
  and c -> 'notes' -> 0 ->> 'waiter_name' = 'ЭРМЕК' from fcard), 'примечание с двумя фото, официант без пробелов');
select pg_temp.ok((select c -> 'notes' -> 1 ->> 'note' = 'Отзыв о визите'
  and c -> 'notes' -> 1 ->> 'question_id' is null
  and c -> 'notes' -> 2 ->> 'note' = 'Коврик сбит' from fcard), 'отзыв выше примечаний того же визита');
select pg_temp.ok((select c -> 'notes' -> 3 ->> 'note' = 'Розетки открыты'
  and c -> 'notes' -> 3 ->> 'question_id' = 'a3000000-0000-0000-0000-000000000008' from fcard),
  'примечание к показанному условному вопросу входит');
-- Вопрос 8 скрыт в R2 (на вопрос 7 ответ «Нет»): ни примечания, ни фото.
select pg_temp.ok((select not exists (select 1 from jsonb_array_elements(c -> 'notes') n
    where n ->> 'note' = 'Скрытое примечание'
       or n -> 'photos' @> '[{"storage_path": "test/fx-hidden.jpg"}]') from fcard),
  'примечание и фото скрытого вопроса не входят');
select pg_temp.ok((select not exists (select 1 from jsonb_array_elements(c -> 'notes') n
    where n ->> 'note' like 'Отмен%' or n ->> 'note' = '') from fcard),
  'отменённый визит и пустой отзыв не входят');

-- Официанты: «  ЭРМЕК », «Эрмек», «эрмек» — один человек; отчёт с максимумом 0 считается
-- визитом, но в средний процент не входит: (75 + 50) / 2.
select pg_temp.ok((select jsonb_array_length(c -> 'waiters') = 1
  and lower(c -> 'waiters' -> 0 ->> 'name') = 'эрмек'
  and (c -> 'waiters' -> 0 ->> 'visits')::int = 3
  and pg_temp.near((c -> 'waiters' -> 0 ->> 'percent')::numeric, 62.5) from fcard),
  'официант по трём визитам, средний без отчёта с максимумом 0');

-- Окно короче: size 2 — только pa и pb; size 1 — только pa.
select pg_temp.ok((select jsonb_array_length(c -> 'reports') = 2
  from (select public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx), 2) c) t),
  'size 2: два периода');
select pg_temp.ok((select jsonb_array_length(c -> 'reports') = 1
  from (select public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx), 1) c) t),
  'size 1: один период');

-- L2: принят без балла, остальные не приняты — карточки нет.
select pg_temp.ok(public.analytics_location('1cc00000-0000-0000-0000-000000000002', (select pa from fx)) is null
  and public.analytics_location('1cc00000-0000-0000-0000-000000000002', (select pb from fx)) is null,
  'не принятые и принятые без балла не входят');

-- ─── Границы доступа ────────────────────────────────────────────────────────

-- Куратор 1: только свои задания (pa, pc). Визит второго куратора не виден ни в отчётах,
-- ни в примечаниях, ни у официантов.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select c -> 'reports' @> '[{"assignment_id": "ac000000-0000-0000-0000-000000000001"},
    {"assignment_id": "ac000000-0000-0000-0000-000000000003"}]'
  and not (c -> 'reports' @> '[{"assignment_id": "ac000000-0000-0000-0000-000000000002"}]')
  and not (c -> 'notes' @> '[{"assignment_id": "ac000000-0000-0000-0000-000000000002"}]')
  and (c -> 'waiters' -> 0 ->> 'visits')::int = 2
  from (select public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx)) c) t),
  'куратор 1 видит только свои визиты');

-- Второй куратор того же города: только свой визит в pb; разделов за pa у него нет.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select jsonb_array_length(c -> 'reports') = 1
  and c -> 'reports' -> 0 ->> 'assignment_id' = 'ac000000-0000-0000-0000-000000000002'
  and jsonb_array_length(c -> 'sections') = 0
  and not (c -> 'notes' @> '[{"assignment_id": "ac000000-0000-0000-0000-000000000001"}]')
  from (select public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx)) c) t),
  'второй куратор города видит только свой визит');

-- Куратор другого города — пусто.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok(public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx)) is null,
  'куратор другого города — пусто');

-- Агент — отказ даже по локации, где он был.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx));
  raise exception 'агент не должен видеть карточку';
exception when insufficient_privilege then null;
end $$;

-- Гость без входа: функция ему не выдана.
reset role;
set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  perform public.analytics_location('1cc00000-0000-0000-0000-000000000001', (select pa from fx));
  raise exception 'гость не должен видеть карточку';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  perform * from public.review_queue('ac000000-0000-0000-0000-000000000004');
  raise exception 'гость не должен открывать отчёт';
exception when insufficient_privilege then null;
end $$;

-- ─── Окно по датам при пропущенных периодах ─────────────────────────────────
-- Шесть половин месяца до 16.03.2020 включительно — с 01.01.2020. Периода 16.12.2019
-- в окне быть не должно, даже если 16.02, 16.01 и 01.01 не созданы (комментарий миграции:
-- «не дальше size половин месяца по датам»).
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select not (c -> 'reports' @> '[{"assignment_id": "ac000000-0000-0000-0000-000000000004"}]')
  from fcard), 'окно 6 периодов не захватывает седьмую половину месяца');

reset role;
rollback;

\echo 'location card: ok'
