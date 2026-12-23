-- Расчёт показателей аналитики (#31): совпадение с ручным расчётом, линия вопроса между
-- версиями, границы доступа.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/analytics.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.fails(statement text, state text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then
      raise exception 'Ожидался код %, получен % («%»): %', state, sqlstate, sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидался код %, но запрос прошёл: %', state, statement;
end $$;

-- Совпадение до 0,001 процента.
create function pg_temp.near(value numeric, expected numeric) returns boolean
language sql as $$ select value is not null and abs(value - expected) < 0.001 $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text),
  pg_temp.near(numeric, numeric) to authenticated, anon;

-- ─── Линия вопроса ──────────────────────────────────────────────────────────

select pg_temp.ok((select count(*) = 0 from public.questions where lineage_id <> id),
  'у вопросов первой версии своя линия');

insert into public.questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 2);
select public.copy_version_content('a1000000-0000-0000-0000-000000000001',
  'a1000000-0000-0000-0000-000000000002');
select pg_temp.ok((
  select count(*) = 8 and bool_and(n.lineage_id = o.id) and bool_and(n.id <> o.id)
  from public.questions n
  join public.questions o on o.version_id = 'a1000000-0000-0000-0000-000000000001'
    and o.position = n.position and o.section_id in (
      select s1.id from public.sections s1 join public.sections s2 on s2.title = s1.title
      where s2.id = n.section_id and s1.version_id = o.version_id)
  where n.version_id = 'a1000000-0000-0000-0000-000000000002'), 'копия версии сохраняет линию');
select pg_temp.fails($q$update public.questions set lineage_id = gen_random_uuid()
  where version_id = 'a1000000-0000-0000-0000-000000000002'$q$, '23514');
insert into public.questions (id, version_id, section_id, category_id, text, position)
select 'a3000000-0000-0000-0000-000000000099', 'a1000000-0000-0000-0000-000000000002', id,
  'ca000000-0000-0000-0000-000000000001', 'Новый вопрос', 9
from public.sections where version_id = 'a1000000-0000-0000-0000-000000000002' and position = 1;
select pg_temp.ok((select lineage_id = id from public.questions
  where id = 'a3000000-0000-0000-0000-000000000099'), 'новый вопрос начинает свою линию');
delete from public.questions where id = 'a3000000-0000-0000-0000-000000000099';
update public.questionnaire_versions set status = 'published', published_at = now()
where id = 'a1000000-0000-0000-0000-000000000002';

-- ─── Данные: три принятых отчёта в текущем периоде, два в прошлом ─────────────

create temp table per on commit drop as
select (select id from public.periods
        where starts_on <= (now() at time zone 'Asia/Bishkek')::date
          and ends_on >= (now() at time zone 'Asia/Bishkek')::date) as cur,
  (public.ensure_period((select starts_on - 1 from public.periods
     where starts_on <= (now() at time zone 'Asia/Bishkek')::date
       and ends_on >= (now() at time zone 'Asia/Bishkek')::date))).id as prev;
grant select on per to authenticated;

-- Отчёты собираем напрямую, без переходов статусов: проверяется только расчёт.
set local session_replication_role = replica;

update public.assignments set status = 'approved'
where location_id = '10c00000-0000-0000-0000-000000000001' and period_id = (select cur from per);
update public.assignments set status = 'approved', agent_id = '30000000-0000-0000-0000-000000000002'
where location_id = '10c00000-0000-0000-0000-000000000002' and period_id = (select cur from per);
update public.assignments set status = 'approved'
where location_id = '10c00000-0000-0000-0000-000000000004' and period_id = (select cur from per);

insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit) values
  ('aa000000-0000-0000-0000-000000000001', (select prev from per), '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved',
   'a1000000-0000-0000-0000-000000000001', 2000),
  ('aa000000-0000-0000-0000-000000000004', (select prev from per), '10c00000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004', 'approved',
   'a1000000-0000-0000-0000-000000000002', 2000),
  -- Возвращённый на доработку отчёт в аналитику не входит.
  ('aa000000-0000-0000-0000-000000000002', (select prev from per), '10c00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'returned',
   'a1000000-0000-0000-0000-000000000001', 2000);

-- Категории: СО …01, СБ …02, СУ …03.
-- R1, локация 1 (Бишкек, Нават): 10 из 17. СУ 6/6 = 100, СО 4/8 = 50, СБ 0/3 = 0.
-- R2, локация 2 (Бишкек, Капито): 12 из 19. СУ 4/6, СО 8/13, СБ без максимума.
-- R4, локация 4 (Ош, Нават): 7 из 19. СУ 0/6, СО 4/13, СБ без максимума.
insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at)
select v.id, a.id, 'a1000000-0000-0000-0000-000000000001', v.points, v.maximum, v.details::jsonb, now()
from (values
  ('ee000000-0000-0000-0000-000000000001'::uuid, '10c00000-0000-0000-0000-000000000001'::uuid, 10, 17,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000003": {"points": 6, "max": 6, "percent": 100},
     "ca000000-0000-0000-0000-000000000001": {"points": 4, "max": 8, "percent": 50},
     "ca000000-0000-0000-0000-000000000002": {"points": 0, "max": 3, "percent": 0}}}'),
  ('ee000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000002', 12, 19,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000003": {"points": 4, "max": 6, "percent": 66.66666666666667},
     "ca000000-0000-0000-0000-000000000001": {"points": 8, "max": 13, "percent": 61.53846153846154},
     "ca000000-0000-0000-0000-000000000002": {"points": 0, "max": 0, "percent": null}}}'),
  ('ee000000-0000-0000-0000-000000000004', '10c00000-0000-0000-0000-000000000004', 7, 19,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000003": {"points": 0, "max": 6, "percent": 0},
     "ca000000-0000-0000-0000-000000000001": {"points": 4, "max": 13, "percent": 30.76923076923077},
     "ca000000-0000-0000-0000-000000000002": {"points": 0, "max": 0, "percent": null}}}')
) as v (id, location_id, points, maximum, details)
join public.assignments a on a.location_id = v.location_id and a.period_id = (select cur from per);

insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at) values
  ('ee000000-0000-0000-0000-0000000000a1', 'aa000000-0000-0000-0000-000000000001',
   'a1000000-0000-0000-0000-000000000001', 10, 20,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000003": {"points": 2, "max": 3, "percent": 66.66666666666667}}}', now()),
  ('ee000000-0000-0000-0000-0000000000a4', 'aa000000-0000-0000-0000-000000000004',
   'a1000000-0000-0000-0000-000000000002', 19, 19,
   '{"byCategory": {"ca000000-0000-0000-0000-000000000003": {"points": 3, "max": 3, "percent": 100}}}', now()),
  ('ee000000-0000-0000-0000-0000000000a2', 'aa000000-0000-0000-0000-000000000002',
   'a1000000-0000-0000-0000-000000000001', 0, 19, '{}', now());

-- Вопросы: 1 Чистота входа (0–3), 2 Приветствие (0/3), 3 Подача меню (0–5, «исключать»),
-- 4 Штраф (0/−5), 5 Блюда (3–5), 6 Зеркала (0/3, «максимум»), 7 Детская (0/0),
-- 8 Безопасность детской (0/3, показан, если в 7 выбрано «Есть»).
insert into public.answers (report_id, question_id, option_id, not_applicable)
select v.report_id, ('a3000000-0000-0000-0000-00000000000' || v.q)::uuid,
  v.option_id, v.na
from (values
  ('ee000000-0000-0000-0000-000000000001'::uuid, 1, 'a4000000-0000-0000-0000-000000000013'::uuid, false),
  ('ee000000-0000-0000-0000-000000000001', 2, 'a4000000-0000-0000-0000-000000000020', false),
  ('ee000000-0000-0000-0000-000000000001', 3, null, true),
  ('ee000000-0000-0000-0000-000000000001', 4, 'a4000000-0000-0000-0000-000000000040', false),
  ('ee000000-0000-0000-0000-000000000001', 5, 'a4000000-0000-0000-0000-000000000051', false),
  ('ee000000-0000-0000-0000-000000000001', 6, null, true),
  ('ee000000-0000-0000-0000-000000000001', 7, 'a4000000-0000-0000-0000-000000000072', false),
  ('ee000000-0000-0000-0000-000000000001', 8, 'a4000000-0000-0000-0000-000000000080', false),
  ('ee000000-0000-0000-0000-000000000002', 1, 'a4000000-0000-0000-0000-000000000011', false),
  ('ee000000-0000-0000-0000-000000000002', 2, 'a4000000-0000-0000-0000-000000000021', false),
  ('ee000000-0000-0000-0000-000000000002', 3, 'a4000000-0000-0000-0000-000000000033', false),
  ('ee000000-0000-0000-0000-000000000002', 4, 'a4000000-0000-0000-0000-000000000041', false),
  ('ee000000-0000-0000-0000-000000000002', 5, 'a4000000-0000-0000-0000-000000000052', false),
  ('ee000000-0000-0000-0000-000000000002', 6, 'a4000000-0000-0000-0000-000000000061', false),
  ('ee000000-0000-0000-0000-000000000002', 7, 'a4000000-0000-0000-0000-000000000071', false),
  -- Ответ на скрытый условием вопрос остался от черновика: в расчёт не входит.
  ('ee000000-0000-0000-0000-000000000002', 8, 'a4000000-0000-0000-0000-000000000081', false),
  ('ee000000-0000-0000-0000-000000000004', 1, 'a4000000-0000-0000-0000-000000000010', false),
  ('ee000000-0000-0000-0000-000000000004', 2, 'a4000000-0000-0000-0000-000000000021', false),
  ('ee000000-0000-0000-0000-000000000004', 3, 'a4000000-0000-0000-0000-000000000031', false),
  ('ee000000-0000-0000-0000-000000000004', 4, 'a4000000-0000-0000-0000-000000000040', false),
  ('ee000000-0000-0000-0000-000000000004', 5, 'a4000000-0000-0000-0000-000000000050', false),
  ('ee000000-0000-0000-0000-000000000004', 6, 'a4000000-0000-0000-0000-000000000060', false),
  ('ee000000-0000-0000-0000-000000000004', 7, 'a4000000-0000-0000-0000-000000000071', false),
  -- Прошлый период: локация 1 «Почти чисто» (2 из 3).
  ('ee000000-0000-0000-0000-0000000000a1', 1, 'a4000000-0000-0000-0000-000000000012', false)
) as v (report_id, q, option_id, na);

-- Прошлый период, локация 4 — по второй версии: тот же вопрос 1, «Чисто» (3 из 3).
insert into public.answers (report_id, question_id, option_id, not_applicable)
select 'ee000000-0000-0000-0000-0000000000a4', q.id, o.id, false
from public.questions q join public.question_options o on o.question_id = q.id and o.points = 3
where q.version_id = 'a1000000-0000-0000-0000-000000000002'
  and q.lineage_id = 'a3000000-0000-0000-0000-000000000001';

-- Отправленная выплата в «к выплате» не входит.
insert into public.payouts (assignment_id, agent_id, amount, status, sent_at)
select a.id, a.agent_id, v.amount, v.status::public.payout_status, v.sent
from (values
  ('10c00000-0000-0000-0000-000000000001'::uuid, 1500, 'pending', null::timestamptz),
  ('10c00000-0000-0000-0000-000000000002', 2000, 'sent', now())
) as v (location_id, amount, status, sent)
join public.assignments a on a.location_id = v.location_id and a.period_id = (select cur from per);

set local session_replication_role = origin;

-- ─── Админ: вся сеть ────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table ov on commit drop as
select public.analytics_overview((select cur from per)) as j;

-- Средний процент: (10/17 + 12/19 + 7/19) / 3 = 9/17.
select pg_temp.ok(pg_temp.near(((select j from ov) #>> '{score,percent}')::numeric, 900.0 / 17),
  'средний балл сети — среднее процентов отчётов');
select pg_temp.ok(pg_temp.near(((select j from ov) #>> '{score,points}')::numeric, 29.0 / 3)
  and pg_temp.near(((select j from ov) #>> '{score,maximum}')::numeric, 55.0 / 3),
  'средние баллы и максимум');
select pg_temp.ok(((select j from ov) #>> '{score,reports}')::int = 3, 'три принятых отчёта');
-- Прошлый период: 10/20 = 50% и 19/19 = 100%, возвращённый не входит.
select pg_temp.ok(pg_temp.near(((select j from ov) #>> '{score,previous}')::numeric, 75)
  and ((select j from ov) #>> '{score,previousReports}')::int = 2, 'прошлый период без возвращённого');
select pg_temp.ok((select j from ov) -> 'visits' = '{"total": 4, "planned": 0, "inWork": 1,
  "submitted": 3, "curatorReview": 0, "adminReview": 0, "approved": 3, "returned": 0,
  "declined": 0, "overdue": 0}'::jsonb, 'визиты по статусам');
select pg_temp.ok((select j from ov) -> 'payouts' = '{"pending": 1, "amount": 1500}'::jsonb,
  'к выплате — только неотправленные');

-- Категории: СУ (100 + 66,67 + 0) / 3; СО (50 + 61,54 + 30,77) / 3; СБ только 0 у локации 1.
create temp table cats on commit drop as
select c ->> 'code' as code, (c ->> 'percent')::numeric as percent, (c ->> 'reports')::int as reports,
  (c ->> 'previous')::numeric as previous, (c ->> 'locations')::int as locations, (c ->> 'low')::int as low
from ov, jsonb_array_elements(j -> 'categories') c;
grant select on cats to authenticated;
select pg_temp.ok((select pg_temp.near(percent, (100 + 200.0 / 3 + 0) / 3) and reports = 3
  and locations = 3 and low = 1 and pg_temp.near(previous, (200.0 / 3 + 100) / 2)
  from cats where code = 'СУ'), 'категория СУ');
select pg_temp.ok((select pg_temp.near(percent, (50 + 800.0 / 13 + 400.0 / 13) / 3) and low = 1
  from cats where code = 'СО'), 'категория СО: 50% не считается проседанием');
select pg_temp.ok((select pg_temp.near(percent, 0) and reports = 1 and locations = 1 and low = 1
  from cats where code = 'СБ'), 'категория без максимума в среднее не входит');
select pg_temp.ok((select count(*) = 3 from cats), 'категории без данных не выводятся');

select pg_temp.ok((
  select pg_temp.near((c ->> 'percent')::numeric, (1000.0 / 17 + 1200.0 / 19) / 2)
    and (c ->> 'reports')::int = 2 and pg_temp.near((c ->> 'previous')::numeric, 50)
  from ov, jsonb_array_elements(j -> 'cities') c where c ->> 'name' = 'Бишкек'), 'средний по Бишкеку');
select pg_temp.ok((
  select pg_temp.near((c ->> 'percent')::numeric, 700.0 / 19) and pg_temp.near((c ->> 'previous')::numeric, 100)
  from ov, jsonb_array_elements(j -> 'cities') c where c ->> 'name' = 'Ош'), 'средний по Ошу');
select pg_temp.ok((
  select pg_temp.near((b ->> 'percent')::numeric, (1000.0 / 17 + 700.0 / 19) / 2)
  from ov, jsonb_array_elements(j -> 'brands') b where b ->> 'name' = 'Нават'), 'средний по Навату');

-- Рейтинг локаций.
create temp table loc on commit drop as
select * from public.analytics_locations((select cur from per));
select pg_temp.ok((select array_agg(address order by place) from loc)
  = array['пр. Примерный, 10', 'ул. Тестовая, 1', 'ул. Условная, 7'], 'места в рейтинге');
select pg_temp.ok((select pg_temp.near(percent, 1000.0 / 17) and pg_temp.near(previous, 50)
  and reports = 1 and pg_temp.near((categories ->> 'ca000000-0000-0000-0000-000000000001')::numeric, 50)
  and pg_temp.near((categories ->> 'ca000000-0000-0000-0000-000000000002')::numeric, 0)
  from loc where address = 'ул. Тестовая, 1'), 'локация 1: процент, прошлый период, категории');
select pg_temp.ok((select previous is null from loc where address = 'пр. Примерный, 10'),
  'возвращённый в прошлом периоде отчёт не даёт сравнения');

-- Вопросы: проценты по каждому показанному вопросу.
create temp table qs on commit drop as
select * from public.analytics_questions((select cur from per));
select pg_temp.ok((select array_agg(lineage_id::text order by percent, answers desc, question_text) from qs)
  = array['a3000000-0000-0000-0000-000000000008', 'a3000000-0000-0000-0000-000000000001',
          'a3000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000002',
          'a3000000-0000-0000-0000-000000000006', 'a3000000-0000-0000-0000-000000000005'],
  'вопросы от худшего; штрафы и вопросы без максимума не входят');
select pg_temp.ok((select pg_temp.near(percent, 0) and answers = 1 and locations = 1 and low_locations = 1
  from qs where lineage_id = 'a3000000-0000-0000-0000-000000000008'),
  'условный вопрос — только там, где показан');
-- Вопрос 1: 100, 33,33, 0. Прошлый период: 66,67 по первой версии и 100 по второй.
select pg_temp.ok((select pg_temp.near(percent, (100 + 100.0 / 3 + 0) / 3) and answers = 3
  and locations = 3 and low_locations = 2 and pg_temp.near(previous, (200.0 / 3 + 100) / 2)
  and category_code = 'СУ' and section_title = 'Входная группа'
  from qs where lineage_id = 'a3000000-0000-0000-0000-000000000001'),
  'вопрос сопоставлен между версиями');
select pg_temp.ok((select pg_temp.near(percent, 60) and answers = 2
  from qs where lineage_id = 'a3000000-0000-0000-0000-000000000003'), '«Неприменимо: исключать» не входит');
select pg_temp.ok((select pg_temp.near(percent, 200.0 / 3) and answers = 3
  from qs where lineage_id = 'a3000000-0000-0000-0000-000000000006'), '«Неприменимо: максимум» — 100%');
select pg_temp.ok((select count(*) = 5 from public.analytics_questions((select cur from per),
  location => '10c00000-0000-0000-0000-000000000001')), 'вопросы одной локации');
select pg_temp.ok((select pg_temp.near(percent, 100) and answers = 1 from public.analytics_questions(
  (select cur from per), location => '10c00000-0000-0000-0000-000000000001')
  where lineage_id = 'a3000000-0000-0000-0000-000000000001'), 'вопрос в одной локации');

-- Фильтры.
select pg_temp.ok(pg_temp.near((public.analytics_overview((select cur from per),
  brand => 'b0000000-0000-0000-0000-000000000001') #>> '{score,percent}')::numeric,
  (1000.0 / 17 + 700.0 / 19) / 2), 'фильтр по бренду');
select pg_temp.ok((select count(*) = 1 from public.analytics_locations((select cur from per),
  city => 'c0000000-0000-0000-0000-000000000002')), 'фильтр по городу');

-- Динамика.
select pg_temp.ok((select array_agg(round(percent, 3) order by starts_on) from public.analytics_trend((select cur from per)))
  = array[75, round(900.0 / 17, 3)], 'динамика сети по периодам');
select pg_temp.ok((select array_agg(round(percent, 3) order by starts_on) from public.analytics_trend((select cur from per),
  location => '10c00000-0000-0000-0000-000000000001')) = array[50, round(1000.0 / 17, 3)], 'динамика локации');
select pg_temp.ok((select count(*) = 1 and min(reports) = 0 and min(percent) is null
  from public.analytics_trend((select cur from per), location => '10c00000-0000-0000-0000-000000000003', size => 1)),
  'период без отчётов — пустая точка');

select pg_temp.ok((select reports from public.analytics_periods() where id = (select cur from per)) = 3
  and (select reports from public.analytics_periods() where id = (select prev from per)) = 2,
  'периоды фильтра с числом принятых отчётов');

-- ─── Куратор: только свои задания ───────────────────────────────────────────

-- Куратор Бишкек Первый ведёт локации 1 и 2.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.near((public.analytics_overview((select cur from per)) #>> '{score,percent}')::numeric,
  (1000.0 / 17 + 1200.0 / 19) / 2), 'куратор видит средний по своим локациям');
select pg_temp.ok(jsonb_array_length(public.analytics_overview((select cur from per)) -> 'cities') = 1,
  'куратор видит только свой город');
select pg_temp.ok((public.analytics_overview((select cur from per)) -> 'payouts' ->> 'pending')::int = 1,
  'выплаты своего города');
select pg_temp.ok((select count(*) = 2 from public.analytics_locations((select cur from per))),
  'рейтинг своего города');
select pg_temp.ok((select count(*) = 0 from public.analytics_locations((select cur from per),
  city => 'c0000000-0000-0000-0000-000000000002')), 'чужой город фильтром не открыть');
select pg_temp.ok((select count(*) = 0 from public.analytics_reports(array[(select cur from per)])
  where city_id <> 'c0000000-0000-0000-0000-000000000001'), 'отчёты чужого города не видны');
-- Второй куратор того же города чужих локаций не видит.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.analytics_locations((select cur from per))),
  'второй куратор города не видит чужих локаций');
select pg_temp.ok((public.analytics_overview((select cur from per)) #>> '{score,reports}')::int = 0,
  'и чужих средних');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select reports from public.analytics_periods() where id = (select cur from per)) = 2,
  'периоды считают отчёты своего города');

-- ─── Агент и аноним ─────────────────────────────────────────────────────────

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.analytics_overview((select cur from per))$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_locations((select cur from per))$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_questions((select cur from per))$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_periods()$q$, '42501');
select pg_temp.fails($q$select public.analytics_scope()$q$, '42501');

-- Отключённый куратор аналитику не видит.
reset role;
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.analytics_overview((select cur from per))$q$, '42501');

reset role;
set local role anon;
select pg_temp.fails($q$select * from public.analytics_periods()$q$, '42501');
reset role;

select pg_temp.fails($q$select public.analytics_overview('00000000-0000-0000-0000-000000000000')$q$, '42501');

\echo analytics tests: ok
rollback;

-- ─── Граничные случаи на своих периодах (2020), опросник через конструктор ─────
-- Периоды с фиксированными датами: расчёт не зависит от сегодняшнего дня. Ожидания — ручной
-- расчёт по docs/SPEC.md, раздел 8; итоги отчётов сверены со scoring.ts в
-- src/lib/analytics.test.ts («совпадает со scoring.ts»). Несовпадения собираются в список
-- и выводятся все сразу.

begin;

create temp table failures (label text) on commit drop;
grant insert, select on failures to authenticated, anon;

create function pg_temp.expect(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    insert into failures values (label);
  end if;
end $$;

create function pg_temp.fails(statement text, state text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then
      insert into failures values (format('ожидался код %s, получен %s: %s', state, sqlstate, statement));
    end if;
    return;
  end;
  insert into failures values (format('ожидался код %s, но запрос прошёл: %s', state, statement));
end $$;

create function pg_temp.near(value numeric, expected numeric) returns boolean
language sql as $$ select value is not null and abs(value - expected) < 0.001 $$;

-- Содержимое версии в том виде, в каком его отправляет конструктор (toContent в builder.ts).
create function pg_temp.content(version uuid) returns jsonb
language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'questions', (
    select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'category_id', q.category_id,
      'text', q.text, 'hints', to_jsonb(q.hints), 'not_applicable', q.not_applicable,
      'photo', q.photo, 'note_required_below', q.note_required_below,
      'show_if_question_id', q.show_if_question_id, 'show_if_option_ids', to_jsonb(q.show_if_option_ids),
      'options', (select jsonb_agg(jsonb_build_object('id', o.id, 'points', o.points, 'label', o.label)
                  order by o.position) from public.question_options o where o.question_id = q.id))
      order by q.position), '[]')
    from public.questions q where q.section_id = s.id)) order by s.position), '[]')
  from public.sections s where s.version_id = version
$$;

grant execute on function pg_temp.expect(boolean, text), pg_temp.fails(text, text),
  pg_temp.near(numeric, numeric), pg_temp.content(uuid) to authenticated, anon;

-- Периоды: PA 2020-03-01 (без отчётов), PB 2020-03-16 (основной), PC 2020-04-16 (перед ним
-- половины 2020-04-01 в таблице нет), PD 2020-05-01 (сломанное условие).
create temp table per2 on commit drop as
select (public.ensure_period('2020-03-01')).id as pa, (public.ensure_period('2020-03-16')).id as pb,
  (public.ensure_period('2020-04-16')).id as pc, (public.ensure_period('2020-05-01')).id as pd;
grant select on per2 to authenticated, anon;

-- ─── Опросник через конструктор ─────────────────────────────────────────────
-- Вопросы v1 (максимум): QA 0–3 СУ (3), QB 0/5 СО «максимум» (5), QC 0/1/3/5 СО «исключать» (5),
-- QD штраф 0/−3 СО «максимум» (0), QE 0/3 СБ (3), QF 0/3 СБ при QE = «Да» (3),
-- QG 1–3 без нуля СБ «исключать» при QF = 3 — условие на условный вопрос (3), QH −2/0/2 СУ (2).

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

select set_config('t.q', public.create_questionnaire('Аналитика: граничные')::text, true);
select set_config('t.v1', (select id::text from public.questionnaire_versions
  where questionnaire_id = current_setting('t.q')::uuid), true);

create function pg_temp.opt(id text, points int, label text) returns jsonb
language sql as $$ select jsonb_build_object('id', 'f4000000-0000-0000-0000-' || id, 'points', points, 'label', label) $$;
create function pg_temp.q(id text, cat int, text text, na text, opts jsonb, cond_q text default null,
  cond_o text[] default null) returns jsonb
language sql as $$
  select jsonb_build_object('id', 'f3000000-0000-0000-0000-' || id,
    'category_id', 'ca000000-0000-0000-0000-00000000000' || cat, 'text', text, 'hints', '[]'::jsonb,
    'not_applicable', na, 'photo', 'none', 'note_required_below', null,
    'show_if_question_id', case when cond_q is not null then 'f3000000-0000-0000-0000-' || cond_q end,
    'show_if_option_ids', case when cond_o is not null then
      (select jsonb_agg('f4000000-0000-0000-0000-' || o) from unnest(cond_o) o) end,
    'options', opts)
$$;
grant execute on function pg_temp.opt(text, int, text), pg_temp.q(text, int, text, text, jsonb, text, text[])
  to authenticated;

select public.save_version_content(current_setting('t.v1')::uuid, jsonb_build_array(
  jsonb_build_object('id', 'f2000000-0000-0000-0000-000000000001', 'title', 'Зал', 'questions', jsonb_build_array(
    pg_temp.q('0000000000a0', 3, 'Чистота столов', 'forbidden', jsonb_build_array(
      pg_temp.opt('0000000000a3', 3, ''), pg_temp.opt('0000000000a2', 2, ''),
      pg_temp.opt('0000000000a1', 1, ''), pg_temp.opt('0000000000a0', 0, ''))),
    pg_temp.q('0000000000b0', 1, 'Приветствие', 'max', jsonb_build_array(
      pg_temp.opt('0000000000b5', 5, 'Да'), pg_temp.opt('0000000000b0', 0, 'Нет'))),
    pg_temp.q('0000000000c0', 1, 'Подача меню', 'exclude', jsonb_build_array(
      pg_temp.opt('0000000000c0', 0, ''), pg_temp.opt('0000000000c1', 1, ''),
      pg_temp.opt('0000000000c3', 3, ''), pg_temp.opt('0000000000c5', 5, ''))),
    pg_temp.q('0000000000d0', 1, 'Меню позже 10 минут', 'max', jsonb_build_array(
      pg_temp.opt('0000000000d0', 0, 'Нет'), pg_temp.opt('0000000000d3', -3, 'Да, штраф'))),
    pg_temp.q('000000000020', 3, 'Пыль на подоконниках', 'forbidden', jsonb_build_array(
      pg_temp.opt('000000000021', -2, 'Много'), pg_temp.opt('000000000020', 0, 'Немного'),
      pg_temp.opt('000000000022', 2, 'Нет'))))),
  jsonb_build_object('id', 'f2000000-0000-0000-0000-000000000002', 'title', 'Детская', 'questions', jsonb_build_array(
    pg_temp.q('0000000000e0', 2, 'Есть детская комната', 'forbidden', jsonb_build_array(
      pg_temp.opt('0000000000e3', 3, 'Есть'), pg_temp.opt('0000000000e0', 0, 'Нет'))),
    pg_temp.q('0000000000f0', 2, 'Есть аниматор', 'forbidden', jsonb_build_array(
      pg_temp.opt('0000000000f3', 3, 'Да'), pg_temp.opt('0000000000f0', 0, 'Нет')),
      '0000000000e0', array['0000000000e3']),
    pg_temp.q('000000000010', 2, 'Аниматор следит за детьми', 'exclude', jsonb_build_array(
      pg_temp.opt('000000000013', 3, ''), pg_temp.opt('000000000012', 2, ''), pg_temp.opt('000000000011', 1, '')),
      '0000000000f0', array['0000000000f3'])))));
update public.questionnaire_versions set status = 'published', published_at = '2020-02-01'
where id = current_setting('t.v1')::uuid;

select pg_temp.expect((select count(*) = 8 and bool_and(lineage_id = id) from public.questions
  where version_id = current_setting('t.v1')::uuid), 'конструктор: у новых вопросов своя линия');

-- v2: «Редактировать» → правка текста QA и новый вопрос QN (0/3, СО) → публикация.
select set_config('t.v2', public.edit_questionnaire(current_setting('t.q')::uuid)::text, true);
select public.save_version_content(current_setting('t.v2')::uuid,
  jsonb_set(
    jsonb_set(pg_temp.content(current_setting('t.v2')::uuid), '{0,questions}',
      (pg_temp.content(current_setting('t.v2')::uuid) #> '{0,questions}') || jsonb_build_array(
        pg_temp.q('000000000030', 1, 'Предложили десерт', 'forbidden', jsonb_build_array(
          pg_temp.opt('000000000033', 3, 'Да'), pg_temp.opt('000000000030', 0, 'Нет'))))),
    '{0,questions,0,text}', '"Чистота столов и стульев"'));
update public.questionnaire_versions set status = 'published', published_at = '2020-03-10'
where id = current_setting('t.v2')::uuid;

create temp table qv on commit drop as
select q.version_id, q.lineage_id, q.id, q.text from public.questions q
where q.version_id in (current_setting('t.v1')::uuid, current_setting('t.v2')::uuid);

select pg_temp.expect((select count(*) = 9 from qv where version_id = current_setting('t.v2')::uuid),
  'v2: восемь вопросов v1 и новый');
select pg_temp.expect((
  select bool_and(n.id <> o.id and n.lineage_id = o.id) and count(*) = 8
  from qv n join qv o on o.version_id = current_setting('t.v1')::uuid and o.id = n.lineage_id
  where n.version_id = current_setting('t.v2')::uuid), 'v2 через конструктор: линия вопросов v1 сохранилась');
select pg_temp.expect((select text = 'Чистота столов и стульев' from qv
  where version_id = current_setting('t.v2')::uuid and lineage_id = 'f3000000-0000-0000-0000-0000000000a0'),
  'v2: правка текста не меняет линию');
select pg_temp.expect((select lineage_id = id from qv where id = 'f3000000-0000-0000-0000-000000000030'),
  'v2: добавленный вопрос начинает свою линию');

-- Копия опросника для другого бренда (Скайберри) из v2 → публикация.
select set_config('t.qcopy', public.create_questionnaire('Аналитика: копия', current_setting('t.v2')::uuid)::text, true);
select set_config('t.vc', (select id::text from public.questionnaire_versions
  where questionnaire_id = current_setting('t.qcopy')::uuid), true);
update public.questionnaire_versions set status = 'published', published_at = '2020-03-12'
where id = current_setting('t.vc')::uuid;
select pg_temp.expect((
  select count(*) = 9 and bool_and(c.lineage_id = o.lineage_id) and bool_and(c.id <> o.id)
  from public.questions c
  join public.questions o on o.version_id = current_setting('t.v2')::uuid and o.text = c.text
  where c.version_id = current_setting('t.vc')::uuid), 'копия для другого бренда сохраняет линию');

reset role;

-- ─── Данные ──────────────────────────────────────────────────────────────────
-- Вторая локация Оша (Скайберри, опросник-копия).
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000002',
  'b0000000-0000-0000-0000-000000000003', 'ул. Пробная, 3');

-- Несколько отчётов одной локации за период правила не допускают; проверяем, что средние
-- всё равно считаются по отчётам. Индекс снимается только внутри этой транзакции.
drop index public.assignments_one_per_period;

set local session_replication_role = replica;

-- id задания: f5…0NN, отчёта: f6…0NN с тем же номером.
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit, reason)
select ('f5000000-0000-0000-0000-' || lpad(v.n::text, 12, '0'))::uuid, v.period, v.location::uuid,
  coalesce((select curator_id from public.locations where id = v.location::uuid), '20000000-0000-0000-0000-000000000003'),
  v.agent::uuid, v.status::public.assignment_status, v.version, 2000,
  case when v.status in ('cancelled', 'declined') then 'Причина' end
from (values
  (1, (select pb from per2), '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', current_setting('t.v1')::uuid),
  (2, (select pb from per2), '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'approved', current_setting('t.v1')::uuid),
  (3, (select pb from per2), '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'approved', current_setting('t.v1')::uuid),
  (4, (select pb from per2), '10c00000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'approved', current_setting('t.v1')::uuid),
  (5, (select pb from per2), '10c00000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000004', 'approved', current_setting('t.v2')::uuid),
  (6, (select pb from per2), '10c00000-0000-0000-0000-000000000005', '30000000-0000-0000-0000-000000000004', 'approved', current_setting('t.vc')::uuid),
  -- Принято без отчёта и принято без балла: в баллы не входят.
  (11, (select pb from per2), '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'approved', current_setting('t.v1')::uuid),
  (12, (select pb from per2), '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'approved', current_setting('t.v1')::uuid),
  -- С баллом, но не принятые админом: не входят.
  (13, (select pb from per2), '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'admin_review', current_setting('t.v1')::uuid),
  (14, (select pb from per2), '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'curator_review', current_setting('t.v1')::uuid),
  (15, (select pb from per2), '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'returned', current_setting('t.v1')::uuid),
  -- Пропущенные визиты: только числом в сводке.
  (16, (select pb from per2), '10c00000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'overdue', current_setting('t.v1')::uuid),
  (17, (select pb from per2), '10c00000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'declined', current_setting('t.v1')::uuid),
  (18, (select pb from per2), '10c00000-0000-0000-0000-000000000004', null, 'cancelled', current_setting('t.v1')::uuid),
  (7, (select pc from per2), '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', current_setting('t.v1')::uuid),
  (8, (select pd from per2), '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', current_setting('t.v1')::uuid)
) as v (n, period, location, agent, status, version);

-- Итоги отчётов (так же их считает scoring.ts, см. analytics.test.ts):
-- R1 L1  9/19   СУ 0/5 = 0,     СО 2/5 = 40,     СБ 7/9 = 77,78
-- R2 L1 10/18   СУ 5/5 = 100,   СО 5/10 = 50,    СБ 0/3 = 0
-- R3 L2 −5/18   СУ −2/5 → 0,    СО −3/10 → 0,    СБ 0/3 = 0     (сумма ниже нуля, процент 0)
-- R4 L3  0/0    максимум 0: в средние не входит
-- R5 L4 12/21   СУ 1/5 = 20,    СО 11/13,        СБ 0/3 = 0     (v2)
-- R6 L5 13/19   СУ 5/5 = 100,   СО 5/8 = 62,5,   СБ 3/6 = 50    (копия)
-- R7 L1 15/18   (PC)
-- R12, R13, R14, R15 — 10/18, не входят (без балла / не приняты).
create function pg_temp.cat(su numeric, sum_su int, co numeric, sum_co int, sb numeric, sum_sb int) returns jsonb
language sql as $$
  select jsonb_build_object('byCategory', jsonb_build_object(
    'ca000000-0000-0000-0000-000000000003', jsonb_build_object('points', 0, 'max', sum_su, 'percent', su),
    'ca000000-0000-0000-0000-000000000001', jsonb_build_object('points', 0, 'max', sum_co, 'percent', co),
    'ca000000-0000-0000-0000-000000000002', jsonb_build_object('points', 0, 'max', sum_sb, 'percent', sb)))
$$;

insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at)
select ('f6000000-0000-0000-0000-' || lpad(v.n::text, 12, '0'))::uuid,
  ('f5000000-0000-0000-0000-' || lpad(v.n::text, 12, '0'))::uuid,
  a.questionnaire_version_id, v.points, v.maximum, v.details, now()
from (values
  (1, 9, 19, pg_temp.cat(0, 5, 40, 5, 700.0 / 9, 9)),
  (2, 10, 18, pg_temp.cat(100, 5, 50, 10, 0, 3)),
  (3, -5, 18, pg_temp.cat(0, 5, 0, 10, 0, 3)),
  (4, 0, 0, pg_temp.cat(null, 0, null, 0, null, 0)),
  (5, 12, 21, pg_temp.cat(20, 5, 1100.0 / 13, 13, 0, 3)),
  (6, 13, 19, pg_temp.cat(100, 5, 62.5, 8, 50, 6)),
  (7, 15, 18, pg_temp.cat(100, 5, 100, 10, 0, 3)),
  (8, 3, 3, '{}'::jsonb),
  (12, null, null, null),
  (13, 10, 18, pg_temp.cat(100, 5, 50, 10, 0, 3)),
  (14, 10, 18, pg_temp.cat(100, 5, 50, 10, 0, 3)),
  (15, 10, 18, pg_temp.cat(100, 5, 50, 10, 0, 3))
) as v (n, points, maximum, details)
join public.assignments a on a.id = ('f5000000-0000-0000-0000-' || lpad(v.n::text, 12, '0'))::uuid;

-- Ответы. Вопрос и вариант v1 задаются кодом; для v2 и копии вопрос ищется по линии,
-- вариант — по баллу. 'na' — «Неприменимо».
create function pg_temp.answer(n int, question text, points int) returns void
language sql as $$
  insert into public.answers (report_id, question_id, option_id, not_applicable)
  select ('f6000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, q.id,
    case when answer.points is not null then (select o.id from public.question_options o
      where o.question_id = q.id and o.points = answer.points) end,
    answer.points is null
  from public.reports r
  join public.questions q on q.version_id = r.questionnaire_version_id
    and q.lineage_id = ('f3000000-0000-0000-0000-0000000000' || question)::uuid
  where r.id = ('f6000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;

select pg_temp.answer(v.n, v.q, v.p) from (values
  -- R1: QA 2, QB «Неприменимо: максимум», QC «Неприменимо: исключать», QD −3, QH −2,
  -- QE «Есть», QF 3 (показан), QG 1 (показан цепочкой).
  (1, 'a0', 2), (1, 'b0', null), (1, 'c0', null), (1, 'd0', -3), (1, '20', -2),
  (1, 'e0', 3), (1, 'f0', 3), (1, '10', 1),
  -- R2: детской нет — ответы QF и QG остались от черновика, оба скрыты (QG — цепочкой).
  (2, 'a0', 3), (2, 'b0', 0), (2, 'c0', 5), (2, 'd0', 0), (2, '20', 2),
  (2, 'e0', 0), (2, 'f0', 3), (2, '10', 3),
  -- R3: сумма ниже нуля.
  (3, 'a0', 0), (3, 'b0', 0), (3, 'c0', 0), (3, 'd0', -3), (3, '20', -2), (3, 'e0', 0),
  -- R5 (v2): QA 1, новый QN 3.
  (5, 'a0', 1), (5, '30', 3), (5, 'b0', 5), (5, 'c0', 3), (5, 'd0', 0), (5, '20', 0), (5, 'e0', 0),
  -- R6 (копия): QF 0 — QG скрыт, хотя на него есть ответ; QD «Неприменимо: максимум» при максимуме 0.
  (6, 'a0', 3), (6, '30', 0), (6, 'b0', 5), (6, 'c0', null), (6, 'd0', null), (6, '20', 2),
  (6, 'e0', 3), (6, 'f0', 0), (6, '10', 3),
  -- R7 (PC).
  (7, 'a0', 3), (7, 'b0', 5), (7, 'c0', 5), (7, 'd0', 0), (7, '20', 2), (7, 'e0', 0),
  -- Не принятые и без балла — тоже с ответами: в вопросы не входят.
  (12, 'a0', 0), (13, 'a0', 0), (14, 'a0', 0), (15, 'a0', 0)
) as v (n, q, p);

-- Отчёт R8 (PD) — для сломанного условия, см. ниже.
select pg_temp.answer(8, 'a0', 3), pg_temp.answer(8, 'e0', 3), pg_temp.answer(8, 'f0', 0),
  pg_temp.answer(8, '10', 3);

set local session_replication_role = origin;

-- ─── Админ ───────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- Отчёты: только принятые с баллом; процент от 0 до 100, при максимуме 0 — null.
create temp table rep2 on commit drop as
select * from public.analytics_reports(array[(select pb from per2)]);
select pg_temp.expect((select array_agg(report_id::text order by report_id) from rep2) = array[
  'f6000000-0000-0000-0000-000000000001', 'f6000000-0000-0000-0000-000000000002',
  'f6000000-0000-0000-0000-000000000003', 'f6000000-0000-0000-0000-000000000004',
  'f6000000-0000-0000-0000-000000000005', 'f6000000-0000-0000-0000-000000000006'],
  'в расчёт — только принятые отчёты с баллом (без отчёта, без балла, на проверке, возвращённый — нет)');
select pg_temp.expect((select percent = 0 from rep2 where report_id = 'f6000000-0000-0000-0000-000000000003'),
  'отчёт с суммой ниже нуля — 0%');
select pg_temp.expect((select percent is null from rep2 where report_id = 'f6000000-0000-0000-0000-000000000004'),
  'отчёт с максимумом 0 — без процента');

-- Сумма баллов и максимумов показанных вопросов совпадает с итогом отчёта (его считает scoring.ts).
select pg_temp.expect((
  select bool_and(a.points = r.points and a.maximum = r.maximum) and count(*) = 5
  from rep2 r
  join (select x.report_id, sum(x.points) as points, sum(x.maximum) as maximum
        from public.analytics_answers(array[(select pb from per2)]) x group by x.report_id) a
    on a.report_id = r.report_id), 'баллы вопросов складываются в итог отчёта');

create temp table ov2 on commit drop as
select public.analytics_overview((select pb from per2)) as j;
grant select on ov2 to authenticated;

-- Средний процент: R4 (максимум 0) не входит.
select pg_temp.expect(pg_temp.near(((select j from ov2) #>> '{score,percent}')::numeric,
  (900.0 / 19 + 1000.0 / 18 + 0 + 1200.0 / 21 + 1300.0 / 19) / 5), 'сводка: средний процент без отчёта с максимумом 0');
select pg_temp.expect(pg_temp.near(((select j from ov2) #>> '{score,points}')::numeric, 39.0 / 5),
  'сводка: средние баллы без отчёта с максимумом 0 (раздел 8: «в средние не входит»)');
select pg_temp.expect(pg_temp.near(((select j from ov2) #>> '{score,maximum}')::numeric, 95.0 / 5),
  'сводка: средний максимум без отчёта с максимумом 0');
-- Прошлая половина (PA) есть, но отчётов в ней нет: сравнения нет.
select pg_temp.expect((select j #>> '{score,previous}' is null and (j #>> '{score,previousReports}')::int = 0
  and j ->> 'previousPeriod' = (select pa::text from per2) from ov2), 'прошлый период без отчётов — сравнения нет');
select pg_temp.expect((select j -> 'visits' from ov2) = '{"total": 13, "planned": 0, "inWork": 0,
  "submitted": 10, "curatorReview": 1, "adminReview": 1, "approved": 8, "returned": 1,
  "declined": 1, "overdue": 1}'::jsonb, 'сводка: визиты по статусам, отменённый не считается');

select pg_temp.expect((
  select pg_temp.near((c ->> 'percent')::numeric, (900.0 / 19 + 1000.0 / 18 + 0) / 3)
  from ov2, jsonb_array_elements(j -> 'cities') c where c ->> 'name' = 'Бишкек'),
  'город: среднее процентов отчётов, два отчёта одной локации — оба');
select pg_temp.expect((
  select pg_temp.near((c ->> 'percent')::numeric, (1200.0 / 21 + 1300.0 / 19) / 2)
  from ov2, jsonb_array_elements(j -> 'cities') c where c ->> 'name' = 'Ош'), 'город Ош');
select pg_temp.expect((
  select pg_temp.near((b ->> 'percent')::numeric, 1300.0 / 19)
  from ov2, jsonb_array_elements(j -> 'brands') b where b ->> 'name' = 'Скайберри'),
  'бренд: отчёт с максимумом 0 в среднее не входит');

create temp table cats2 on commit drop as
select c ->> 'code' as code, (c ->> 'percent')::numeric as percent, (c ->> 'reports')::int as reports,
  (c ->> 'locations')::int as locations, (c ->> 'low')::int as low
from ov2, jsonb_array_elements(j -> 'categories') c;
grant select on cats2 to authenticated;
select pg_temp.expect((select pg_temp.near(percent, (0 + 100 + 0 + 20 + 100) / 5.0) and reports = 5
  and locations = 4 and low = 2 from cats2 where code = 'СУ'),
  'категория СУ: локация 1 — (0 + 100) / 2 = 50, не проседает');
select pg_temp.expect((select pg_temp.near(percent, (40 + 50 + 0 + 1100.0 / 13 + 62.5) / 5) and reports = 5
  from cats2 where code = 'СО'), 'категория СО');
select pg_temp.expect((select pg_temp.near(percent, (700.0 / 9 + 0 + 0 + 0 + 50) / 5) and locations = 4
  and low = 3 from cats2 where code = 'СБ'), 'категория СБ: 50 в локации 5 не проседает');

-- Рейтинг локаций: L5 68,42; L4 57,14; L1 (47,37 + 55,56) / 2; L2 0; L3 без процента — в конце.
create temp table loc2 on commit drop as
select * from public.analytics_locations((select pb from per2));
grant select on loc2 to authenticated;
select pg_temp.expect((select array_agg(location_id::text order by place, address) from loc2) = array[
  '10c00000-0000-0000-0000-000000000005', '10c00000-0000-0000-0000-000000000004',
  '10c00000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000002',
  '10c00000-0000-0000-0000-000000000003'], 'рейтинг: локация без процента последняя');
select pg_temp.expect((select pg_temp.near(percent, (900.0 / 19 + 1000.0 / 18) / 2) and reports = 2
  and pg_temp.near(points, 9.5) and pg_temp.near(maximum, 18.5)
  and pg_temp.near((categories ->> 'ca000000-0000-0000-0000-000000000003')::numeric, 50)
  and pg_temp.near((categories ->> 'ca000000-0000-0000-0000-000000000002')::numeric, 350.0 / 9)
  and previous is null
  from loc2 where location_id = '10c00000-0000-0000-0000-000000000001'),
  'локация с двумя отчётами: средние по отчётам');
select pg_temp.expect((select percent = 0 and pg_temp.near(points, -5) from loc2
  where location_id = '10c00000-0000-0000-0000-000000000002'), 'локация с суммой ниже нуля: 0%, баллы как есть');
select pg_temp.expect((select percent is null and place = 5 from loc2
  where location_id = '10c00000-0000-0000-0000-000000000003'), 'локация с максимумом 0: без процента');

-- Вопросы по линии (v1, v2 и копия вместе).
create temp table qs2 on commit drop as
select * from public.analytics_questions((select pb from per2));
grant select on qs2 to authenticated;
create function pg_temp.qrow(code text) returns qs2
language sql as $$ select * from qs2 where lineage_id = ('f3000000-0000-0000-0000-0000000000' || code)::uuid $$;
grant execute on function pg_temp.qrow(text) to authenticated;

select pg_temp.expect((select count(*) = 8 from qs2) and (pg_temp.qrow('d0')).lineage_id is null,
  'вопрос с максимумом 0 (и с «Неприменимо: максимум») в рейтинг не входит');
select pg_temp.expect((select pg_temp.near(percent, (200.0 / 3 + 100 + 0 + 100.0 / 3 + 100) / 5)
  and answers = 5 and locations = 4 and low_locations = 2
  and question_text = 'Чистота столов и стульев' and section_title = 'Зал' and category_code = 'СУ'
  from pg_temp.qrow('a0')), 'вопрос по линии через v1, v2 и копию; текст из последней версии');
select pg_temp.expect((select pg_temp.near(percent, 60) and answers = 5 from pg_temp.qrow('b0')),
  '0/5 и «Неприменимо: максимум» = 100%');
select pg_temp.expect((select pg_temp.near(percent, 160.0 / 3) and answers = 3 from pg_temp.qrow('c0')),
  '0/1/3/5 и «Неприменимо: исключать» не входит');
select pg_temp.expect((select pg_temp.near(percent, 40) and answers = 5 from pg_temp.qrow('e0')), 'да/нет 0/3');
select pg_temp.expect((select pg_temp.near(percent, 50) and answers = 2 and locations = 2 from pg_temp.qrow('f0')),
  'условный вопрос: только там, где показан');
select pg_temp.expect((select pg_temp.near(percent, 100.0 / 3) and answers = 1 from pg_temp.qrow('10')),
  'условие на условный вопрос: скрыт, если скрыт вопрос условия или там другой вариант');
select pg_temp.expect((select pg_temp.near(percent, (0 + 100 + 0 + 0 + 100) / 5.0) and answers = 5 and low_locations = 2 from pg_temp.qrow('20')),
  'вариант ниже нуля — 0%');
select pg_temp.expect((select pg_temp.near(percent, 50) and answers = 2 and question_text = 'Предложили десерт'
  from pg_temp.qrow('30')), 'вопрос, добавленный в v2, — своя линия, копия её сохраняет');

-- Фильтры.
select pg_temp.expect(pg_temp.near((public.analytics_overview((select pb from per2),
  brand => 'b0000000-0000-0000-0000-000000000003') #>> '{score,percent}')::numeric, 1300.0 / 19),
  'фильтр по бренду');
select pg_temp.expect((select count(*) = 0 from public.analytics_locations((select pb from per2),
  city => 'c0000000-0000-0000-0000-000000000002', brand => 'b0000000-0000-0000-0000-000000000002')),
  'фильтр по бренду, которого нет в городе');

-- Период без отчётов и периоды без предыдущей половины.
select pg_temp.expect((select j #>> '{score,percent}' is null and (j #>> '{score,reports}')::int = 0
  and j ->> 'previousPeriod' is null and j -> 'categories' = '[]' and j -> 'cities' = '[]'
  from (select public.analytics_overview((select pa from per2)) as j) x),
  'период без отчётов и без прошлого — пустая сводка');
select pg_temp.expect((select count(*) = 0 from public.analytics_locations((select pa from per2))),
  'период без отчётов — пустой рейтинг');
-- Перед PC половины 2020-04-01 нет в таблице: прошлый период — не PB (раздел 8: «с предыдущей
-- половиной месяца»).
select pg_temp.expect((select j ->> 'previousPeriod' is null and j #>> '{score,previous}' is null
  from (select public.analytics_overview((select pc from per2)) as j) x),
  'нет предыдущей половины месяца — сравнения нет, а не сравнение с более ранним периодом');
select pg_temp.expect((select previous is null from public.analytics_locations((select pc from per2))
  where location_id = '10c00000-0000-0000-0000-000000000001'),
  'рейтинг: нет предыдущей половины месяца — сравнения нет');

select pg_temp.expect((select array_agg(coalesce(round(percent, 3), -1) order by starts_on)
  = array[-1, round((900.0 / 19 + 1000.0 / 18 + 0 + 1200.0 / 21 + 1300.0 / 19) / 5, 3), round(1500.0 / 18, 3)]
  and array_agg(reports order by starts_on) = array[0, 6, 1]
  from public.analytics_trend((select pc from per2), size => 3)), 'динамика: пустой период и все отчёты периода');
select pg_temp.expect((select array_agg(coalesce(round(percent, 3), -1) order by starts_on)
  = array[-1, round((900.0 / 19 + 1000.0 / 18) / 2, 3), round(1500.0 / 18, 3)]
  from public.analytics_trend((select pc from per2), location => '10c00000-0000-0000-0000-000000000001', size => 3)),
  'динамика локации с двумя отчётами в периоде');

-- Сломанное условие (вопроса условия нет, варианты остались) — так его хранит конструктор,
-- опубликовать такую версию нельзя. QF со сломанным условием не показан, как и в scoring.ts
-- (условие на несуществующий вопрос скрывает вопрос), а с ним и зависящий от него QG.
reset role;
set local session_replication_role = replica;
update public.questions set show_if_question_id = null
where id = 'f3000000-0000-0000-0000-0000000000f0';
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.expect((select array_agg(lineage_id::text order by lineage_id::text)
  from public.analytics_answers(array[(select pd from per2)])) = array[
  'f3000000-0000-0000-0000-0000000000a0', 'f3000000-0000-0000-0000-0000000000e0'],
  'сломанное условие скрывает вопрос и всё, что от него зависит');

-- ─── Куратор: свои задания, второй куратор города, чужой город, отключённый ────
-- Раздел 8: куратор видит только свои задания (локации, которые за ним в периоде), даже если
-- в городе есть второй куратор. Здесь: L1, L2 — первый куратор Бишкека, L3 — второй, L4, L5 — Ош.

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.expect((select array_agg(report_id::text order by report_id) from public.analytics_reports(
  array[(select pb from per2)])) = array['f6000000-0000-0000-0000-000000000001',
  'f6000000-0000-0000-0000-000000000002', 'f6000000-0000-0000-0000-000000000003'],
  'куратор: только отчёты своих заданий (R1–R3), без локации второго куратора');
select pg_temp.expect((select count(*) = 0 from public.analytics_reports(array[(select pb from per2)],
  city => 'c0000000-0000-0000-0000-000000000002')), 'куратор: отчёты чужого города фильтром не открыть');
select pg_temp.expect((select count(*) = 0 from public.analytics_answers(array[(select pb from per2)],
  location => '10c00000-0000-0000-0000-000000000003')), 'куратор: ответы локации второго куратора не видны');
select pg_temp.expect((select count(*) = 0 from public.analytics_answers(array[(select pb from per2)],
  location => '10c00000-0000-0000-0000-000000000004')), 'куратор: ответы локации чужого города не видны');
select pg_temp.expect((select count(*) = 0 from public.analytics_questions((select pb from per2),
  location => '10c00000-0000-0000-0000-000000000005')), 'куратор: вопросы локации чужого города не видны');
select pg_temp.expect((select bool_and(reports = 0) from public.analytics_trend((select pb from per2),
  location => '10c00000-0000-0000-0000-000000000004', size => 2)), 'куратор: динамика чужой локации пустая');
select pg_temp.expect((select count(*) = 0 from public.analytics_locations((select pb from per2))
  where location_id = '10c00000-0000-0000-0000-000000000003'), 'куратор: локации второго куратора нет в рейтинге');
select pg_temp.expect((select (j #>> '{score,reports}')::int = 0 and j -> 'categories' = '[]' and j -> 'brands' = '[]'
  and (j #>> '{visits,total}')::int = 0
  from (select public.analytics_overview((select pb from per2), city => 'c0000000-0000-0000-0000-000000000002') as j) x),
  'куратор: сводка чужого города пустая');
select pg_temp.expect((select (public.analytics_overview((select pb from per2),
  brand => 'b0000000-0000-0000-0000-000000000003') #>> '{score,reports}')::int = 0),
  'куратор: бренд, который есть только у второго куратора, — пусто');
select pg_temp.expect((select (public.analytics_overview((select pb from per2),
  brand => 'b0000000-0000-0000-0000-000000000002') #>> '{score,reports}')::int = 1),
  'куратор: фильтр по своему бренду');
select pg_temp.expect(pg_temp.near((public.analytics_overview((select pb from per2)) #>> '{score,percent}')::numeric,
  (900.0 / 19 + 1000.0 / 18 + 0) / 3), 'куратор: средний по своим заданиям');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.expect((select array_agg(report_id::text) from public.analytics_reports(array[(select pb from per2)]))
  = array['f6000000-0000-0000-0000-000000000004'], 'второй куратор того же города: только свой отчёт');
select pg_temp.expect((select j -> 'visits' from (select public.analytics_overview((select pb from per2)) as j) x)
  = '{"total": 3, "planned": 0, "inWork": 0, "submitted": 1, "curatorReview": 0, "adminReview": 0,
  "approved": 1, "returned": 0, "declined": 1, "overdue": 1}'::jsonb, 'второй куратор: визиты только своих заданий');
select pg_temp.expect((select count(*) = 0 from public.analytics_questions((select pb from per2),
  location => '10c00000-0000-0000-0000-000000000001')), 'второй куратор: вопросы локации первого не видны');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.expect((select count(*) = 2 from public.analytics_reports(array[(select pb from per2)])),
  'куратор Оша: свои два отчёта');
select pg_temp.expect((select (public.analytics_overview((select pb from per2),
  brand => 'b0000000-0000-0000-0000-000000000002') #>> '{score,reports}')::int = 0
  and (select count(*) = 0 from public.analytics_questions((select pb from per2),
  brand => 'b0000000-0000-0000-0000-000000000002'))), 'куратор Оша: бренд только из Бишкека — пусто');

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select * from public.analytics_reports(array[(select pb from per2)])$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_answers(array[(select pb from per2)])$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_trend((select pb from per2))$q$, '42501');

reset role;
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.fails($q$select * from public.analytics_reports(array[(select pb from per2)])$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_answers(array[(select pb from per2)])$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_trend((select pb from per2))$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_locations((select pb from per2))$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_questions((select pb from per2))$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_periods()$q$, '42501');
-- Без входа.
reset role;
set local role anon;
select pg_temp.fails($q$select public.analytics_overview((select pb from per2))$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_reports(array[(select pb from per2)])$q$, '42501');
select pg_temp.fails($q$select * from public.analytics_answers(array[(select pb from per2)])$q$, '42501');
reset role;

do $$
declare
  list text;
begin
  select string_agg(label, E'\n') into list from failures;
  if list is not null then
    raise exception E'Не выполнено:\n%', list;
  end if;
end $$;

\echo analytics edge cases: ok
rollback;
