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

-- Запрос падает с кодом sqlstate (и, если задан, с подсказкой hint).
create function pg_temp.fails(statement text, state text, code text default null) returns void
language plpgsql as $$
declare
  got_hint text;
begin
  begin
    execute statement;
  exception when others then
    get stacked diagnostics got_hint = pg_exception_hint;
    if sqlstate <> state or (code is not null and got_hint is distinct from code) then
      raise exception 'Ожидался код % %, получен % % («%»): %',
        state, coalesce(code, ''), sqlstate, coalesce(got_hint, ''), sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидался код %, но запрос прошёл: %', state, statement;
end $$;

-- Отказ агента 30…03 на локацию 3 в текущем периоде (в seed — «принято»).
create function pg_temp.decline3() returns uuid
language sql as $$
  update public.assignments set status = 'declined', reason = 'заболел'
  where location_id = '10c00000-0000-0000-0000-000000000003' and status = 'accepted'
  returning id
$$;

-- Ещё одно задание на локацию 3 в том же периоде: у агента 30…02 (или без агента).
create function pg_temp.occupy3(st public.assignment_status, agent uuid default
  '30000000-0000-0000-0000-000000000002', is_archived boolean default false) returns uuid
language sql as $$
  insert into public.assignments (period_id, location_id, agent_id, status, reason, archived)
  select period_id, location_id, agent, st,
    case when st in ('declined', 'cancelled') then 'другое' end, is_archived
  from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000003' and status = 'declined'
    and reason = 'заболел'
  returning id
$$;

-- Задания локации 3 в периоде seed (не в периоде 2020 года из сценариев ниже):
-- «статус:агент» (две последние цифры id агента).
create function pg_temp.loc3() returns text
language sql as $$
  select string_agg(a.status::text || ':' || coalesce(right(a.agent_id::text, 2), '-'), ','
    order by a.status::text, a.agent_id::text)
  from public.assignments a
  join public.periods p on p.id = a.period_id
  where a.location_id = '10c00000-0000-0000-0000-000000000003' and p.starts_on > '2020-12-31'
$$;

grant execute on function pg_temp.fails(text, text, text) to authenticated;

-- Seed: локация 3 — агент 30…03 (куратор 20…02) «принято». Локацию 2 отдаём тому же
-- агенту «назначено»: остальные задания отключаемого агента должны уйти в план, как раньше.
update public.assignments
set curator_id = '20000000-0000-0000-0000-000000000002',
  agent_id = '30000000-0000-0000-0000-000000000003', status = 'assigned'
where location_id = '10c00000-0000-0000-0000-000000000002';
-- Агент 30…02 тоже у куратора 20…02: ему достаётся новое задание на локацию 3.
update public.profiles set curator_id = '20000000-0000-0000-0000-000000000002'
where id = '30000000-0000-0000-0000-000000000002';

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


-- ─── Новое задание на локацию в любом статусе: отказ отменяется ─────────────

savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('assigned');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'assigned:02,cancelled:-', 'новое задание «assigned» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('accepted');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'accepted:02,cancelled:-', 'новое задание «accepted» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('in_progress');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'cancelled:-,in_progress:02', 'новое задание «in_progress» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('curator_review');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'cancelled:-,curator_review:02', 'новое задание «curator_review» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('admin_review');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'admin_review:02,cancelled:-', 'новое задание «admin_review» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('approved');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'approved:02,cancelled:-', 'новое задание «approved» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('returned');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'cancelled:-,returned:02', 'новое задание «returned» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('overdue');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'cancelled:-,overdue:02', 'новое задание «overdue» другого агента: отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('approved', null, true);
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'approved:-,cancelled:-', 'архивный визит в периоде (#36): отказ отменён: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;

-- ─── Отменённое задание или чужой отказ место не занимают: отказ в план ─────

savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('cancelled', null);
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'cancelled:-,planned:-', 'отменённое задание на локацию: отказ вернулся в план: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('declined');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'declined:02,planned:-', 'отказ другого агента на локацию: свой отказ в план, чужой не тронут: ' || coalesce(pg_temp.loc3(), 'null'));
rollback to savepoint s;

-- План периода (plan_rows) показывает локацию одной строкой с новым заданием.
savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('assigned');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 and bool_and(assignment_status = 'assigned' and not cancelled)
  from public.plan_rows((select period_id from public.assignments
    where location_id = '10c00000-0000-0000-0000-000000000003' and status = 'assigned'))
  where location_id = '10c00000-0000-0000-0000-000000000003'),
  'в плане локация одной строкой с новым заданием, не «отменено»');
select pg_temp.ok((select count(*) = 1 and bool_and(status = 'assigned' and agent_id is not null)
  from public.board_tasks((select period_id from public.assignments
    where location_id = '10c00000-0000-0000-0000-000000000003' and status = 'assigned'))
  where location_id = '10c00000-0000-0000-0000-000000000003'),
  'на доске админа на локации только новое задание');
reset role;
rollback to savepoint s;

-- ─── Отказы в прошлом периоде ────────────────────────────────────────────────
-- Период 2020 года (все задания у куратора 20…02): отказ на локацию 3, где потом загружен
-- архивный визит, и отказ на локацию 1 без другого задания.

savepoint s;
select public.ensure_period('2020-03-05');
insert into public.assignments (period_id, location_id, curator_id, agent_id, status, reason, archived)
select p.id, x.location_id, '20000000-0000-0000-0000-000000000002', x.agent_id,
  x.status::public.assignment_status, x.reason, x.archived
from public.periods p,
  (values
    ('10c00000-0000-0000-0000-000000000003'::uuid, '30000000-0000-0000-0000-000000000003'::uuid,
     'declined', 'уехал', false),
    ('10c00000-0000-0000-0000-000000000003'::uuid, null, 'approved', null, true),
    ('10c00000-0000-0000-0000-000000000001'::uuid, '30000000-0000-0000-0000-000000000003'::uuid,
     'declined', 'уехал', false)
  ) as x (location_id, agent_id, status, reason, archived)
where p.starts_on = '2020-03-01';
-- Текущий период: тот же отказ с новым заданием (#71).
select pg_temp.decline3();
select pg_temp.occupy3('assigned');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select string_agg(a.status::text, ',' order by a.status::text)
  from public.assignments a join public.periods p on p.id = a.period_id
  where p.starts_on = '2020-03-01' and a.location_id = '10c00000-0000-0000-0000-000000000003')
  = 'approved,cancelled', 'прошлый период: отказ при архивном визите отменён');
select pg_temp.ok((select string_agg(a.status::text || ':' || coalesce(a.agent_id::text, '-'), ',')
  from public.assignments a join public.periods p on p.id = a.period_id
  where p.starts_on = '2020-03-01' and a.location_id = '10c00000-0000-0000-0000-000000000001')
  = 'planned:-', 'прошлый период: отказ без другого задания — в план, как раньше');
select pg_temp.ok(pg_temp.loc3() = 'assigned:02,cancelled:-', 'текущий период: отказ отменён');
select pg_temp.ok(not exists (select 1 from public.assignments
  where agent_id = '30000000-0000-0000-0000-000000000003'),
  'за отключённым агентом не осталось ни отказов, ни заданий');
rollback to savepoint s;

-- ─── Агент в середине визита: отключение отклоняется, отказ не тронут ────────

savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('assigned');
update public.assignments set status = 'in_progress'
where location_id = '10c00000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$update public.profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000003'$q$, '23514', 'agent_busy');
reset role;
select pg_temp.ok(pg_temp.loc3() = 'assigned:02,declined:03', 'отказ занятого агента не отменён');
rollback to savepoint s;

-- ─── Отключение куратора с передачей дел отказы не отменяет ──────────────────

savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('planned', null);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.deactivate_curator('20000000-0000-0000-0000-000000000002',
  '20000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.ok(pg_temp.loc3() = 'declined:03,planned:-',
  'передача дел куратора: отказ агента остался отказом');
select pg_temp.ok((select bool_and(curator_id = '20000000-0000-0000-0000-000000000001')
  from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003'),
  'передача дел куратора: оба задания у преемника');
select pg_temp.ok((select status = 'active' and curator_id = '20000000-0000-0000-0000-000000000001'
  from public.profiles where id = '30000000-0000-0000-0000-000000000003'),
  'передача дел куратора: агент активен у преемника');
-- Новый куратор отключает агента — тот же сценарий #71.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'cancelled:-,planned:-',
  'после передачи дел преемник отключает агента: отказ отменён');
rollback to savepoint s;

-- ─── Повторное включение и отключение агента ─────────────────────────────────

savepoint s;
select pg_temp.decline3();
select pg_temp.occupy3('assigned');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok(pg_temp.loc3() = 'assigned:02,cancelled:-',
  'включение агента: отменённый отказ не вернулся');
select pg_temp.ok(not exists (select 1 from public.assignments
  where agent_id = '30000000-0000-0000-0000-000000000003'),
  'включение агента: заданий за ним нет');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select declined from public.analytics_agents()
  where agent_id = '30000000-0000-0000-0000-000000000003') = 1,
  'повторное отключение: отказ в статистике один раз');
reset role;
select pg_temp.ok(pg_temp.loc3() = 'assigned:02,cancelled:-', 'повторное отключение ничего не меняет');
rollback to savepoint s;

-- ─── Отчёты, выплаты и срывы сроков отключённого агента не меняются ──────────
-- Период 2020 года: принятый отчёт с выплатой (локация 1), отчёт на проверке у админа
-- (локация 2) и просрочка (локация 3). В текущем периоде — сценарий #71.

savepoint s;
select public.ensure_period('2020-03-05');
insert into public.assignments (period_id, location_id, curator_id, agent_id, status)
select p.id, x.location_id, '20000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000003', 'curator_review'
from public.periods p,
  (values ('10c00000-0000-0000-0000-000000000001'::uuid),
          ('10c00000-0000-0000-0000-000000000002'::uuid)) as x (location_id)
where p.starts_on = '2020-03-01';
insert into public.reports (assignment_id, questionnaire_version_id, receipt_amount,
  score_points, score_max, submitted_at)
select a.id, a.questionnaire_version_id, 1500, 10, 20, '2020-03-05 12:00+06'
from public.assignments a join public.periods p on p.id = a.period_id
where p.starts_on = '2020-03-01';
update public.assignments a set status = 'admin_review'
from public.periods p where p.id = a.period_id and p.starts_on = '2020-03-01';
update public.assignments a set status = 'approved'
from public.periods p where p.id = a.period_id and p.starts_on = '2020-03-01'
  and a.location_id = '10c00000-0000-0000-0000-000000000001';
insert into public.assignments (period_id, location_id, agent_id, status)
select id, '10c00000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'assigned'
from public.periods where starts_on = '2020-03-01';
update public.assignments a set status = 'overdue', overdue_from = 'assigned'
from public.periods p where p.id = a.period_id and p.starts_on = '2020-03-01'
  and a.location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 1 from public.payouts
  where agent_id = '30000000-0000-0000-0000-000000000003'), 'выплата создана при принятии');

select pg_temp.decline3();
select pg_temp.occupy3('assigned');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select string_agg(a.status::text || ':' || coalesce(right(a.agent_id::text, 2), '-'),
    ',' order by a.location_id)
  from public.assignments a join public.periods p on p.id = a.period_id
  where p.starts_on = '2020-03-01')
  = 'approved:03,admin_review:03,planned:-',
  'принятый отчёт и отчёт на проверке остались за агентом, неначатая просрочка — в план');
select pg_temp.ok((select count(*) = 1 and bool_and(status = 'pending')
  from public.payouts where agent_id = '30000000-0000-0000-0000-000000000003'),
  'выплата отключённому агенту осталась');
select pg_temp.ok((select count(*) = 2 from public.reports r
  join public.assignments a on a.id = r.assignment_id
  where a.agent_id = '30000000-0000-0000-0000-000000000003'),
  'сданные отчёты отключённого агента на месте');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select visits = 1 and overdue = 1 and declined = 1 and submitted = 2
  from public.analytics_agents()
  where agent_id = '30000000-0000-0000-0000-000000000003'),
  'статистика агента: визит, срыв, отказ и сданные отчёты после отключения');
-- Куратор видит ту же статистику своего агента.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select overdue = 1 and declined = 1 from public.analytics_agents()
  where agent_id = '30000000-0000-0000-0000-000000000003'),
  'статистика у куратора: срыв и отказ после отключения');
reset role;
rollback to savepoint s;

rollback;
