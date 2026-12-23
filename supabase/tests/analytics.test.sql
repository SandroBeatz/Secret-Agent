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

-- ─── Куратор: только свой город ─────────────────────────────────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.near((public.analytics_overview((select cur from per)) #>> '{score,percent}')::numeric,
  (1000.0 / 17 + 1200.0 / 19) / 2), 'куратор видит средний по своему городу');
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
