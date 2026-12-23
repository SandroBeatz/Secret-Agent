-- Архивные отчёты (#36): админ загружает принятый отчёт без агента, выплат и уведомлений
-- нет, отчёт попадает в аналитику, повторная загрузка того же визита отклоняется.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/archive_reports.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

grant execute on function pg_temp.ok(boolean, text) to authenticated, anon;

create temp table counts on commit drop as
select (select count(*) from public.payouts) as payouts,
  (select count(*) from public.notifications) as notifications;
grant select on counts to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table loaded on commit drop as
select public.archive_import(
  '10c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2025-12-21',
  '2025-12-21 15:25+06', '2025-12-21 16:40+06', 3, 'Официант',
  '[{"question_id": "a3000000-0000-0000-0000-000000000001", "option_id": "a4000000-0000-0000-0000-000000000011", "note": " Хорошо "},
    {"question_id": "a3000000-0000-0000-0000-000000000003", "option_id": "a4000000-0000-0000-0000-000000000031"}]',
  2, 4, '{"byCategory": {}, "bySection": {}}') as report;
reset role;

select pg_temp.ok((select a.status = 'approved' and a.archived and a.agent_id is null
    and a.curator_id = '20000000-0000-0000-0000-000000000001' and a.check_limit = 2000
  from public.assignments a join public.reports r on r.assignment_id = a.id
  where r.id = (select report from loaded)), 'принятое архивное задание без агента');
select pg_temp.ok((select p.starts_on = '2025-12-16' from public.reports r
  join public.assignments a on a.id = r.assignment_id join public.periods p on p.id = a.period_id
  where r.id = (select report from loaded)), 'период по дате визита');
select pg_temp.ok((select score_points = 2 and score_max = 4 and guests = 3 and waiter_name = 'Официант'
  and submitted_at = '2025-12-21 16:40+06' from public.reports where id = (select report from loaded)),
  'балл, шапка и время сдачи');
select pg_temp.ok((select count(*) = 2 and bool_or(note = 'Хорошо') from public.answers
  where report_id = (select report from loaded)), 'ответы и примечание');
select pg_temp.ok((select count(*) from public.payouts) = (select payouts from counts), 'выплат нет');
select pg_temp.ok((select count(*) from public.notifications) = (select notifications from counts),
  'уведомлений нет');

-- Тот же визит второй раз не загрузить.
set local role authenticated;
do $$
begin
  perform public.archive_import(
    '10c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2025-12-20',
    null, null, null, null, '[]', 0, 0, '{}');
  raise exception 'повтор загрузился';
exception when unique_violation then null;
end $$;

-- Куратор и агент загружать не могут.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.archive_import(
    '10c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2025-11-05',
    null, null, null, null, '[]', 0, 0, '{}');
  raise exception 'куратор загрузил';
exception when insufficient_privilege then null;
end $$;
reset role;

-- Архивным может быть только принятое задание, обычное принятое без агента — нельзя.
do $$
begin
  update public.assignments set status = 'curator_review' where archived;
  raise exception 'архивное задание сменило статус';
exception when check_violation then null;
end $$;

rollback;
