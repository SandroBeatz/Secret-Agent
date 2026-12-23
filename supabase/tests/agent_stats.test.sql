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
