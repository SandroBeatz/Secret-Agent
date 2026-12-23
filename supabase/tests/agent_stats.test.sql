-- Статистика агентов (#34) и ответы для выгрузки (#35): визиты, срывы, возвраты, средний
-- балл, метки «щедрый» и «строгий», границы доступа.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/agent_stats.test.sql (на базе с seed.sql, всё откатывается)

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

-- ─── Данные: десять периодов 2020 года, все визиты в локации 1 ──────────────

create temp table per on commit drop as
select n, (public.ensure_period(make_date(2020, 1 + (n - 1) / 2, case when n % 2 = 1 then 1 else 16 end))).id
  as id
from generate_series(1, 10) n;
grant select on per to authenticated;

set local session_replication_role = replica;

-- Агент 1 (куратор Бишкек 1): четыре визита по 90%. Агент 2 (тот же куратор): четыре по 60%.
-- Агент 3 (куратор Бишкек 2): два по 75% — сравнить есть с чем, но визитов мало для метки.
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit)
select ('ac000000-0000-0000-0000-0000000000' || lpad(p.n::text, 2, '0'))::uuid, p.id,
  '10c00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
  case when p.n <= 4 then '30000000-0000-0000-0000-000000000001'::uuid
       when p.n <= 8 then '30000000-0000-0000-0000-000000000002'::uuid
       else '30000000-0000-0000-0000-000000000003'::uuid end,
  'approved', 'a1000000-0000-0000-0000-000000000001', 2000
from per p;

insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  submitted_at, visit_started_at)
select ('ad000000-0000-0000-0000-0000000000' || lpad(p.n::text, 2, '0'))::uuid,
  ('ac000000-0000-0000-0000-0000000000' || lpad(p.n::text, 2, '0'))::uuid,
  'a1000000-0000-0000-0000-000000000001',
  case when p.n <= 4 then 18 when p.n <= 8 then 12 else 15 end, 20,
  '2020-06-01', '2020-06-01'
from per p;

-- Один отчёт агента 1 возвращался на доработку.
insert into public.report_returns (report_id, comment)
values ('ad000000-0000-0000-0000-000000000001', 'Добавьте фото');

-- Агент 4 (Ош): одно просроченное задание, один отказ, отчётов нет.
insert into public.assignments (period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit, reason)
select p.id, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000004', s::public.assignment_status,
  'a1000000-0000-0000-0000-000000000001', 2000,
  case when s = 'declined' then 'Заболел' end
from per p, (values ('overdue'), ('declined')) v (s)
where p.n = case s when 'overdue' then 1 else 2 end;

-- Ответ с примечанием для выгрузки: отчёт агента 1 за первый период.
insert into public.answers (report_id, question_id, option_id, note) values
  ('ad000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000013', 'Грязный коврик');

set local session_replication_role = origin;

-- Задания вставлены в обход триггеров, поэтому в журнале нет переходов. Срывы и отказы
-- считаются по журналу: дописываем переход для каждой просрочки и отказа.
insert into public.audit_log (entity, entity_id, action, from_value, to_value)
select 'assignment', a.id, 'status_changed', 'assigned', a.status::text
from public.assignments a
where a.status in ('overdue', 'declined')
  and not exists (select 1 from public.audit_log l
    where l.entity_id = a.id and l.action = 'status_changed' and l.to_value = a.status::text);

-- ─── Админ ──────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table st on commit drop as select * from public.analytics_agents();

select pg_temp.ok((select count(*) = 4 from st), 'админ видит всех агентов');
select pg_temp.ok((select visits = 4 and pg_temp.near(percent, 90) and compared = 4
  and pg_temp.near(bias, 25) and label = 'generous' and submitted = 4 and returned = 1
  from st where agent_id = '30000000-0000-0000-0000-000000000001'),
  'агент 1: щедрый, +25 к другим в той же локации ((4 × 60 + 2 × 75) / 6 = 65), один возврат');
-- Средний других для агента 2: (4 × 90 + 2 × 75) / 6 = 85.
select pg_temp.ok((select visits = 4 and pg_temp.near(bias, -25) and label = 'strict'
  from st where agent_id = '30000000-0000-0000-0000-000000000002'), 'агент 2: строгий');
select pg_temp.ok((select visits = 2 and compared = 2 and label is null
  from st where agent_id = '30000000-0000-0000-0000-000000000003'),
  'агент 3: визитов меньше порога — без метки');
select pg_temp.ok((select visits = 0 and overdue = 1 and declined = 1 and percent is null
  and compared = 0 and label is null
  from st where agent_id = '30000000-0000-0000-0000-000000000004'), 'агент 4: срыв и отказ');

-- Порог задаётся: с min_visits 2 агент 3 по-прежнему без метки — у него 0 отклонения.
select pg_temp.ok((select label is null from public.analytics_agents(2, 10)
  where agent_id = '30000000-0000-0000-0000-000000000003'), 'нулевое отклонение — без метки');
select pg_temp.ok((select label is null from public.analytics_agents(5, 10)
  where agent_id = '30000000-0000-0000-0000-000000000001'), 'порог 5 визитов — без метки');

-- Выгрузка ответов: строка на ответ, примечание; фильтр бренда отсекает.
select pg_temp.ok((select count(*) = 1 and bool_and(question_text = 'Чистота входной группы'
  and note = 'Грязный коврик' and address = 'ул. Тестовая, 1' and maximum > 0)
  from public.analytics_export_answers((select id from per where n = 1))), 'ответ в выгрузке');
select pg_temp.ok((select count(*) = 0 from public.analytics_export_answers(
  (select id from per where n = 1), null, 'b0000000-0000-0000-0000-000000000002')),
  'фильтр бренда');

-- ─── Кураторы и агент ───────────────────────────────────────────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 2 and bool_and(curator_id = '20000000-0000-0000-0000-000000000001')
  from public.analytics_agents()), 'куратор видит только своих агентов');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
-- Сравнение всё равно с отчётами всех агентов локации: метка не зависит от того, кто смотрит.
select pg_temp.ok((select count(*) = 1 and bool_and(pg_temp.near(bias, 0))
  from public.analytics_agents()), 'второй куратор — один агент, отклонение по всей сети');
select pg_temp.ok((select count(*) = 0 from public.analytics_export_answers(
  (select id from per where n = 1))), 'чужие ответы второму куратору не выгружаются');

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.analytics_agents();
  raise exception 'агент не должен видеть статистику и метки';
exception when insufficient_privilege then null;
end $$;

reset role;
rollback;

\echo 'agent stats: ok'

-- ═══ Границы и крайние случаи (тестировщик, #34, #35) ═══════════════════════
-- Отдельная транзакция: данные выше откатились, начинаем с чистого seed.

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

create temp table per on commit drop as
select n, (public.ensure_period(make_date(2019, 1 + (n - 1) / 2, case when n % 2 = 1 then 1 else 16 end))).id
  as id
from generate_series(1, 24) n;
grant select on per to authenticated, anon;

set local session_replication_role = replica;

-- Ещё два вымышленных агента: агент 5 у куратора Бишкек 1, агент 6 (отключён) у куратора Ош.
insert into auth.users (id) values
  ('30000000-0000-0000-0000-000000000005'), ('30000000-0000-0000-0000-000000000006');
insert into public.profiles (id, role, full_name, phone, city_id, curator_id, status) values
  ('30000000-0000-0000-0000-000000000005', 'agent', 'Агент Пятый', '+996000000005',
   'c0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'active'),
  ('30000000-0000-0000-0000-000000000006', 'agent', 'Агент Шестой', '+996000000006',
   'c0000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', 'deactivated');

-- Визит: задание периода n в локации, отчёт с баллом. Возвращает id отчёта.
create function pg_temp.visit(n integer, loc uuid, curator uuid, agent uuid, st text,
  points integer, maximum integer, submitted boolean default true,
  visited timestamptz default '2019-06-01 12:00+06') returns uuid
language plpgsql as $$
declare
  a uuid;
  r uuid;
begin
  insert into public.assignments (period_id, location_id, curator_id, agent_id, status,
    questionnaire_version_id, check_limit, reason)
  values ((select id from per where per.n = visit.n), loc, curator, agent,
    st::public.assignment_status, 'a1000000-0000-0000-0000-000000000001', 2000,
    case when st in ('declined', 'cancelled') then 'Причина' end)
  returning id into a;
  if st in ('planned', 'cancelled', 'overdue', 'declined') then
    return null;
  end if;
  insert into public.reports (assignment_id, questionnaire_version_id, score_points, score_max,
    submitted_at, visit_started_at)
  values (a, 'a1000000-0000-0000-0000-000000000001', points, maximum,
    case when submitted then visited end, visited)
  returning id into r;
  return r;
end $$;

-- Локация 2 (Бишкек, Капито, куратор 1): агент 1 — 3 × 70%, агент 2 — 3 × 60%.
-- Отклонение ровно ±10 при ровно 3 сравнимых визитах: метка ставится.
select pg_temp.visit(n, '10c00000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001', 'approved', 14, 20) from generate_series(1, 3) n;
select pg_temp.visit(n, '10c00000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000002', 'approved', 12, 20) from generate_series(4, 6) n;

-- Локация 3 (Бишкек, Скайберри, куратор 2): агент 3 — 3 × 69,95%, агент 4 — 3 × 60%.
-- Отклонение ±9,95 — чуть меньше порога, метки нет.
select pg_temp.visit(n, '10c00000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000003', 'approved', 1399, 2000) from generate_series(1, 3) n;
select pg_temp.visit(n, '10c00000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000004', 'approved', 1200, 2000) from generate_series(4, 6) n;

-- Локация 4 (Ош, Нават, куратор Ош): агент 5 — 2 × 100%, отключённый агент 6 — 1 × 50%.
select pg_temp.visit(n, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000005', 'approved', 20, 20) from generate_series(1, 2) n;
select pg_temp.visit(3, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000006', 'approved', 10, 20);

-- Агент 5, крайние случаи:
-- принятый отчёт с максимумом 0 (все вопросы «Неприменимо» с исключением);
select pg_temp.visit(4, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000005', 'approved', 0, 0);
-- сданный, но ещё не принятый отчёт, который возвращали на доработку;
insert into public.report_returns (report_id, comment)
select pg_temp.visit(5, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000005', 'admin_review', 5, 20), 'Добавьте фото';
-- второй возврат того же отчёта не делает его двумя возвратами;
insert into public.report_returns (report_id, comment)
select r.id, 'Ещё раз' from public.reports r
join public.assignments a on a.id = r.assignment_id
where a.status = 'admin_review' and a.agent_id = '30000000-0000-0000-0000-000000000005';
-- черновик (не сдан) — не входит в «сданные»;
select pg_temp.visit(6, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000005', 'in_progress', null, null, false, null);
-- просрочки и отказ;
select pg_temp.visit(n, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000005', 'overdue', null, null, false) from generate_series(7, 8) n;
select pg_temp.visit(9, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  '30000000-0000-0000-0000-000000000005', 'declined', null, null, false);
-- задания без агента (план и отмена) никому не засчитываются.
select pg_temp.visit(10, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  null, 'planned', null, null, false);
select pg_temp.visit(11, '10c00000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003',
  null, 'cancelled', null, null, false);

set local session_replication_role = origin;

-- Задания вставлены в обход триггеров, поэтому в журнале нет переходов. Срывы и отказы
-- считаются по журналу: дописываем переход для каждой просрочки и отказа.
insert into public.audit_log (entity, entity_id, action, from_value, to_value)
select 'assignment', a.id, 'status_changed', 'assigned', a.status::text
from public.assignments a
where a.status in ('overdue', 'declined')
  and not exists (select 1 from public.audit_log l
    where l.entity_id = a.id and l.action = 'status_changed' and l.to_value = a.status::text);

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
create temp table st on commit drop as select * from public.analytics_agents();

select pg_temp.ok((select count(*) = 6 from st), 'админ видит всех шестерых агентов, включая отключённого');
select pg_temp.ok((select visits = 3 and compared = 3 and pg_temp.near(bias, 10) and label = 'generous'
  from st where agent_id = '30000000-0000-0000-0000-000000000001'),
  'ровно 3 визита и ровно +10 — «щедрый»');
select pg_temp.ok((select visits = 3 and compared = 3 and pg_temp.near(bias, -10) and label = 'strict'
  from st where agent_id = '30000000-0000-0000-0000-000000000002'),
  'ровно 3 визита и ровно −10 — «строгий»');
select pg_temp.ok((select compared = 3 and pg_temp.near(bias, 9.95) and label is null
  from st where agent_id = '30000000-0000-0000-0000-000000000003'), '+9,95 — без метки');
select pg_temp.ok((select compared = 3 and pg_temp.near(bias, -9.95) and label is null
  from st where agent_id = '30000000-0000-0000-0000-000000000004'), '−9,95 — без метки');
-- Агент 5: сравнение только в своей локации, с отключённым агентом 6 — он тоже агент сети.
select pg_temp.ok((select compared = 2 and pg_temp.near(bias, 50) and label is null
  from st where agent_id = '30000000-0000-0000-0000-000000000005'),
  'агент 5: +50, но 2 сравнимых визита — без метки');
select pg_temp.ok((select label = 'generous' from public.analytics_agents(2, 10)
  where agent_id = '30000000-0000-0000-0000-000000000005'), 'порог 2 визита — метка есть');
select pg_temp.ok((select label = 'generous' from public.analytics_agents(3, 9.95)
  where agent_id = '30000000-0000-0000-0000-000000000003'), 'порог 9,95 включительно');
select pg_temp.ok((select pg_temp.near(percent, 100) and overdue = 2 and declined = 1
  from st where agent_id = '30000000-0000-0000-0000-000000000005'),
  'агент 5: средний процент без отчёта с максимумом 0, две просрочки, один отказ');
select pg_temp.ok((select submitted = 4 and returned = 1
  from st where agent_id = '30000000-0000-0000-0000-000000000005'),
  'агент 5: сданы 3 принятых и 1 на проверке, черновик не считается; два возврата одного отчёта — один');
select pg_temp.ok((select compared = 1 and pg_temp.near(bias, -50) and visits = 1 and pg_temp.near(percent, 50)
  from st where agent_id = '30000000-0000-0000-0000-000000000006'), 'отключённый агент со статистикой');
select pg_temp.ok((select sum(overdue) = 2 and sum(declined) = 1 from st),
  'задания без агента никому не засчитаны');
-- ─── Доступ к статистике ────────────────────────────────────────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select array_agg(agent_id order by agent_id) = array[
    '30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002',
    '30000000-0000-0000-0000-000000000005']::uuid[] from public.analytics_agents()),
  'куратор 1 — только свои агенты 1, 2, 5');
-- Метка не зависит от того, кто смотрит: у агента 5 те же цифры, что у админа.
select pg_temp.ok((select compared = 2 and pg_temp.near(bias, 50) from public.analytics_agents()
  where agent_id = '30000000-0000-0000-0000-000000000005'),
  'куратор 1 видит отклонение агента 5 по отчётам чужой локации и чужого куратора');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select array_agg(agent_id) = array['30000000-0000-0000-0000-000000000003']::uuid[]
  from public.analytics_agents()), 'второй куратор того же города — только агент 3');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select array_agg(agent_id order by agent_id) = array[
    '30000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000006']::uuid[]
  from public.analytics_agents()), 'куратор Ош — агенты 4 и 6 (отключённый тоже)');

do $$
declare
  who uuid;
begin
  foreach who in array array['30000000-0000-0000-0000-000000000001',
    '30000000-0000-0000-0000-000000000005']::uuid[] loop
    perform set_config('request.jwt.claim.sub', who::text, true);
    begin
      perform public.analytics_agents();
      raise exception 'агент % получил статистику', who;
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;

reset role;
set local role anon;
set local request.jwt.claim.sub = '';
do $$
begin
  perform public.analytics_agents();
  raise exception 'гость без входа получил статистику';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  perform public.analytics_export_answers((select id from per where n = 12));
  raise exception 'гость без входа получил выгрузку';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ─── Выгрузка ответов ───────────────────────────────────────────────────────

set local session_replication_role = replica;

-- Период 12: принятые отчёты в локациях 2 (Бишкек, Капито), 3 (Бишкек, Скайберри),
-- 4 (Ош, Нават) и непринятый в локации 1. Период 13: ещё один принятый в локации 2.
create temp table ex on commit drop as
select 'l2' as k, pg_temp.visit(12, '10c00000-0000-0000-0000-000000000002',
  '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', 10, 20,
  true, '2019-07-01 23:30+06') as id
union all select 'l3', pg_temp.visit(12, '10c00000-0000-0000-0000-000000000003',
  '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000003', 'approved', 10, 20)
union all select 'l4', pg_temp.visit(12, '10c00000-0000-0000-0000-000000000004',
  '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000005', 'approved', 10, 20,
  true, '2019-07-02 08:00+06')
union all select 'l1', pg_temp.visit(12, '10c00000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'admin_review', 10, 20)
union all select 'l2next', pg_temp.visit(13, '10c00000-0000-0000-0000-000000000002',
  '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', 10, 20);
grant select on ex to authenticated;

-- Визит в Оше без начала визита: в выгрузку идёт время сдачи.
update public.reports set visit_started_at = null where id = (select id from ex where k = 'l4');

insert into public.answers (report_id, question_id, option_id, not_applicable, note)
select (select id from ex where k = v.k), v.q::uuid, v.o::uuid, v.na, v.note from (values
  -- Локация 2: обычный ответ, «Неприменимо» с исключением и с максимумом, штраф,
  -- «детской комнаты нет» и ответ на скрытый из-за этого вопрос.
  ('l2', 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000013', false, 'Чисто'),
  ('l2', 'a3000000-0000-0000-0000-000000000003', null, true, null),
  ('l2', 'a3000000-0000-0000-0000-000000000004', 'a4000000-0000-0000-0000-000000000041', false, null),
  ('l2', 'a3000000-0000-0000-0000-000000000006', null, true, null),
  ('l2', 'a3000000-0000-0000-0000-000000000007', 'a4000000-0000-0000-0000-000000000071', false, null),
  ('l2', 'a3000000-0000-0000-0000-000000000008', 'a4000000-0000-0000-0000-000000000081', false, 'Скрыт'),
  ('l3', 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000011', false, null),
  -- Локация 4: детская комната есть — условный вопрос показан.
  ('l4', 'a3000000-0000-0000-0000-000000000007', 'a4000000-0000-0000-0000-000000000072', false, null),
  ('l4', 'a3000000-0000-0000-0000-000000000008', 'a4000000-0000-0000-0000-000000000080', false, null),
  ('l1', 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000010', false, null),
  ('l2next', 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000012', false, null)
) v (k, q, o, na, note);

set local session_replication_role = origin;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table xa on commit drop as
select row_number() over () as i, * from public.analytics_export_answers((select id from per where n = 12));
grant select on xa to authenticated;

select pg_temp.ok((select count(*) = 7 from xa),
  'админ: 4 ответа локации 2, 1 — локации 3, 2 — локации 4; непринятый отчёт и другой период не входят');
select pg_temp.ok((select count(*) = 0 from xa where address = 'ул. Тестовая, 1'), 'отчёт на проверке не выгружается');
select pg_temp.ok((select count(*) = 0 from xa where note = 'Скрыт'), 'скрытый условием вопрос не выгружается');
select pg_temp.ok((select count(*) = 0 from xa where question_text = 'Подача меню'),
  '«Неприменимо» с исключением не выгружается');
select pg_temp.ok((select points = 3 and maximum = 3 and pg_temp.near(percent, 100) from xa
  where question_text = 'Чистота зеркал'), '«Неприменимо» с максимумом — полный балл');
select pg_temp.ok((select points = -5 and maximum = 0 and percent is null from xa
  where question_text = 'Меню подали позже 10 минут'), 'штраф: максимум 0, процента нет');
select pg_temp.ok((select points = 0 and maximum = 3 and pg_temp.near(percent, 0) and city_name = 'Ош'
  from xa where question_text = 'Безопасность детской комнаты'), 'показанный условный вопрос выгружается');
select pg_temp.ok((select visited_at = '2019-07-01 23:30+06' and category_code = 'СУ'
  and section_title = 'Входная группа' and note = 'Чисто' and brand_name = 'Капито'
  from xa where i = 1), 'первая строка — Бишкек, Капито, по порядку вопросов');
select pg_temp.ok((select bool_and(visited_at = '2019-07-02 08:00+06') from xa where city_name = 'Ош'),
  'без начала визита — время сдачи');
select pg_temp.ok((select array_agg(city_name || '/' || brand_name order by i) = array[
    'Бишкек/Капито', 'Бишкек/Капито', 'Бишкек/Капито', 'Бишкек/Капито', 'Бишкек/Скайберри',
    'Ош/Нават', 'Ош/Нават'] from xa), 'порядок: город, бренд');

select pg_temp.ok((select count(*) = 2 and bool_and(city_name = 'Ош') from public.analytics_export_answers(
  (select id from per where n = 12), 'c0000000-0000-0000-0000-000000000002')), 'фильтр города');
select pg_temp.ok((select count(*) = 4 and bool_and(brand_name = 'Капито') from public.analytics_export_answers(
  (select id from per where n = 12), null, 'b0000000-0000-0000-0000-000000000002')), 'фильтр бренда');
select pg_temp.ok((select count(*) = 0 from public.analytics_export_answers(
  (select id from per where n = 12), 'c0000000-0000-0000-0000-000000000002',
  'b0000000-0000-0000-0000-000000000002')), 'город и бренд вместе');
select pg_temp.ok((select count(*) = 1 and bool_and(points = 2) from public.analytics_export_answers(
  (select id from per where n = 13))), 'другой период — свои ответы');
select pg_temp.ok((select count(*) = 0 from public.analytics_export_answers(
  (select id from per where n = 20))), 'период без отчётов — пусто');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 4 and bool_and(address = 'пр. Примерный, 10')
  from public.analytics_export_answers((select id from per where n = 12))),
  'куратор 1 — только свой принятый отчёт');
select pg_temp.ok((select count(*) = 0 from public.analytics_export_answers(
  (select id from per where n = 12), 'c0000000-0000-0000-0000-000000000002')),
  'куратор 1 с фильтром чужого города — пусто');
select pg_temp.ok((select count(*) = 0 from public.analytics_export_answers(
  (select id from per where n = 12), null, 'b0000000-0000-0000-0000-000000000003')),
  'куратор 1 с брендом второго куратора — пусто');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 1 and bool_and(brand_name = 'Скайберри')
  from public.analytics_export_answers((select id from per where n = 12))),
  'второй куратор того же города — только свой отчёт');

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.analytics_export_answers((select id from per where n = 12));
  raise exception 'агент не должен получать выгрузку';
exception when insufficient_privilege then null;
end $$;

-- ─── Найденные расхождения со спецификацией ─────────────────────────────────

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
-- Раздел 8: «визиты — принятые отчёты». Отчёт с максимумом 0 принят, но в визиты не попадает.
select pg_temp.ok((select visits = 3 from st where agent_id = '30000000-0000-0000-0000-000000000005'),
  'визиты агента 5: три принятых отчёта, включая отчёт с максимумом 0');

reset role;
rollback;

\echo 'agent stats edge cases: ok'

-- ─── Срыв остаётся за агентом после переназначения и отключения ────────────

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;
grant execute on function pg_temp.ok(boolean, text) to authenticated;

-- Журнал заданий пишут триггеры: правим задания как обычно, без обхода.
create temp table t on commit drop as
select (public.ensure_period(make_date(2021, 3, 1))).id as period;

insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status) values
  ('ae000000-0000-0000-0000-000000000001', (select period from t),
   '10c00000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', 'assigned'),
  ('ae000000-0000-0000-0000-000000000002', (select period from t),
   '10c00000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000002', 'assigned');

create temp table before on commit drop as
select agent_id, overdue, declined from public.analytics_agents()
where false;
grant select, insert on before to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
insert into before select agent_id, overdue, declined from public.analytics_agents();
reset role;

-- Агент 1 просрочил, задание переназначили агенту 2. Агент 2 отказался, задание вернули в план.
update public.assignments set status = 'overdue' where id = 'ae000000-0000-0000-0000-000000000001';
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000002'
where id = 'ae000000-0000-0000-0000-000000000001';
update public.assignments set status = 'declined', reason = 'Заболел'
where id = 'ae000000-0000-0000-0000-000000000002';
update public.assignments set status = 'planned', agent_id = null, reason = null
where id = 'ae000000-0000-0000-0000-000000000002';

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select a.overdue = b.overdue + 1 and a.declined = b.declined
  from public.analytics_agents() a join before b using (agent_id)
  where a.agent_id = '30000000-0000-0000-0000-000000000001'), 'просрочка осталась за агентом 1');
select pg_temp.ok((select a.overdue = b.overdue and a.declined = b.declined + 1
  from public.analytics_agents() a join before b using (agent_id)
  where a.agent_id = '30000000-0000-0000-0000-000000000002'),
  'отказ остался за агентом 2, чужая просрочка ему не досталась');

reset role;
rollback;

\echo 'agent stats history: ok'
