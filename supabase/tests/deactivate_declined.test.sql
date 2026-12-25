-- Отключение агента с отказом (#71): отказ, локацию которого в периоде уже закрывает
-- другое задание, отменяется, а не возвращается в план; отключение не падает.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/deactivate_declined.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

grant execute on function pg_temp.ok(boolean, text) to authenticated;

-- Seed: локация 3 — агент 30…03 (куратор 20…02) «принято». Локацию 2 отдаём тому же
-- агенту «назначено»: остальные задания отключаемого агента должны уйти в план, как раньше.
update public.assignments
set curator_id = '20000000-0000-0000-0000-000000000002',
  agent_id = '30000000-0000-0000-0000-000000000003', status = 'assigned'
where location_id = '10c00000-0000-0000-0000-000000000002';

-- ─── Отказ без нового задания → в план, как раньше ───────────────────────────

savepoint s;
update public.assignments set status = 'declined', reason = 'заболел'
where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select status = 'planned' and agent_id is null and reason is null
  from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003'),
  'отказ без нового задания возвращается в план');
select pg_temp.ok((select status = 'planned' and agent_id is null
  from public.assignments where location_id = '10c00000-0000-0000-0000-000000000002'),
  'назначенное задание отключённого агента в плане');
rollback to savepoint s;

-- ─── Отказ, а на локацию в периоде уже новое задание (сценарий #71) ──────────

savepoint s;
update public.assignments set status = 'declined', reason = 'заболел'
where location_id = '10c00000-0000-0000-0000-000000000003';
insert into public.assignments (period_id, location_id, status)
select period_id, location_id, 'planned' from public.assignments
where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select status from public.profiles where id = '30000000-0000-0000-0000-000000000003')
  = 'deactivated', 'агент с отказом отключён');
select pg_temp.ok((select count(*) = 1 and bool_and(agent_id is null and reason = 'заболел')
  from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000003' and status = 'cancelled'),
  'отказ отменён, причина отказа сохранена');
select pg_temp.ok((select count(*) = 1 from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000003' and status = 'planned'),
  'новое задание на локацию осталось в плане одно');
select pg_temp.ok((select status = 'planned' and agent_id is null
  from public.assignments where location_id = '10c00000-0000-0000-0000-000000000002'),
  'остальные задания отключённого агента в плане');
select pg_temp.ok(exists (
  select 1 from public.audit_log l
  join public.assignments a on a.id = l.entity_id and a.status = 'cancelled'
  where l.entity = 'assignment' and l.action = 'status_changed'
    and l.from_value = 'declined' and l.to_value = 'cancelled' and l.comment like 'Агент отключён%'),
  'отмена отказа записана в журнал');
select pg_temp.ok(exists (
  select 1 from public.audit_log l
  join public.assignments a on a.id = l.entity_id and a.status = 'cancelled'
  where l.entity = 'assignment' and l.action = 'status_changed' and l.to_value = 'declined'),
  'сам отказ остался в журнале');
-- Отказ по-прежнему считается за агентом.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select declined from public.analytics_agents()
  where agent_id = '30000000-0000-0000-0000-000000000003') = 1, 'отказ в статистике агента');
-- Доска показывает одно задание на локацию.
select pg_temp.ok((select count(*) from public.board_tasks(
    (select period_id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003'
     and status = 'planned'))
  where address = 'ул. Вымышленная, 5') = 1, 'на доске одно задание на локацию');
reset role;
rollback to savepoint s;

-- ─── Новое задание на ту же локацию досталось тому же агенту ─────────────────

savepoint s;
update public.assignments set status = 'declined', reason = 'заболел'
where location_id = '10c00000-0000-0000-0000-000000000003';
insert into public.assignments (period_id, location_id, agent_id, status)
select period_id, location_id, '30000000-0000-0000-0000-000000000003', 'assigned'
from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select string_agg(status::text, ',' order by status::text)
  from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003'
    and agent_id is null) = 'cancelled,planned',
  'отказ отменён, новое задание того же агента в плане');
rollback to savepoint s;

-- ─── Два отказа агента на одну локацию в периоде ─────────────────────────────

savepoint s;
update public.assignments set status = 'declined', reason = 'заболел'
where location_id = '10c00000-0000-0000-0000-000000000003';
insert into public.assignments (period_id, location_id, agent_id, status, reason, created_at)
select period_id, location_id, '30000000-0000-0000-0000-000000000003', 'declined', 'уехал',
  created_at + interval '1 minute'
from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select string_agg(status::text || ':' || coalesce(reason, '-'), ',' order by status::text)
  from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003')
  = 'cancelled:заболел,planned:-', 'в план возвращается последний отказ, ранний отменён');
rollback to savepoint s;

rollback;
