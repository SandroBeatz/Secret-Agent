-- Команда (#11): списки, отключение агента и куратора с передачей дел.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/team.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text, text)
to anon, authenticated;

-- Задания seed: локация 1 — агент 30…01 «назначено», 3 — агент 30…03 «принято»,
-- 4 (Ош) — агент 30…04 «назначено». Агент 30…01 вошёл по ссылке, 30…02 — ещё нет.
insert into public.agent_invites (agent_id, token_hash, created_by, expires_at, used_at) values
  ('30000000-0000-0000-0000-000000000001', repeat('a', 64), '20000000-0000-0000-0000-000000000001',
   now() + interval '7 days', now()),
  ('30000000-0000-0000-0000-000000000002', repeat('b', 64), '20000000-0000-0000-0000-000000000001',
   now() + interval '7 days', null);
update auth.users set last_sign_in_at = now() where id = '20000000-0000-0000-0000-000000000001';

-- ─── Списки ──────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select array_agg(full_name order by full_name collate "C") from public.team_agents())
  = array['Агент Второй', 'Агент Первый'], 'куратор видит только своих агентов');
select pg_temp.ok((select joined and invite_expires_at is null and task_status = 'assigned'
    and task_label = 'Нават · ул. Тестовая, 1' and visits = 0
  from public.team_agents() where full_name = 'Агент Первый'),
  'агент, который вошёл: текущее задание, визиты');
select pg_temp.ok((select not joined and invite_expires_at > now() and task_label is null
  from public.team_agents() where full_name = 'Агент Второй'), 'агент, который ещё не вошёл: «Приглашён»');
select pg_temp.ok((select count(*) from public.team_curators()) = 0, 'куратор не видит список кураторов');

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.team_agents()) = 0, 'агент не видит команду');

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.team_agents()) = 4, 'админ видит всех агентов');
select pg_temp.ok((select string_agg(full_name || ':' || agents || ':' || joined, ', ' order by full_name collate "C")
  from public.team_curators())
  = 'Куратор Бишкек Второй:1:false, Куратор Бишкек Первый:2:true, Куратор Ош:1:false',
  'админ видит кураторов: число активных агентов и вошёл ли куратор');
reset role;

set local role anon;
select pg_temp.fails($q$select * from public.team_agents()$q$, '42501');
reset role;

-- ─── Отключение агента ───────────────────────────────────────────────────────

-- Черновик отчёта по принятому заданию агента 30…03.
insert into public.reports (assignment_id, review)
select id, 'черновик' from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003';

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select status = 'planned' and agent_id is null from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000003'), 'задание отключённого агента вернулось в план');
select pg_temp.ok(not exists (select 1 from public.reports r join public.assignments a on a.id = r.assignment_id
  where a.location_id = '10c00000-0000-0000-0000-000000000003'), 'и его черновик удалён');
select pg_temp.ok((select comment from public.audit_log where to_value = 'planned'
  and entity_id = (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003')
  order by id desc limit 1) = 'Агент отключён', 'в журнале причина');

-- Агента в середине визита не отключить.
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000003';
update public.assignments set status = 'in_progress', agent_id = '30000000-0000-0000-0000-000000000003'
where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
select pg_temp.fails($q$update public.profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000003'$q$, '23514', 'agent_busy');
-- Чужого агента куратор не отключит: строка ему не видна.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select status from public.profiles where id = '30000000-0000-0000-0000-000000000003') = 'active',
  'чужого агента куратор не отключает');

-- ─── Отключение куратора с передачей дел ─────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002')$q$, '42501');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001')$q$,
  '23514', 'successor_required');
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000003')$q$, '23514', 'successor_invalid');
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000001')$q$, '23514', 'successor_invalid');
select pg_temp.fails($q$select public.deactivate_curator('30000000-0000-0000-0000-000000000001')$q$, 'P0002');

select public.deactivate_curator('20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
reset role;
select pg_temp.ok((select status from public.profiles where id = '20000000-0000-0000-0000-000000000001') = 'deactivated',
  'куратор отключён');
select pg_temp.ok(not exists (select 1 from public.profiles where curator_id = '20000000-0000-0000-0000-000000000001'),
  'все его агенты у преемника');
select pg_temp.ok((select curator_id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001')
  = '20000000-0000-0000-0000-000000000002', 'открытое задание у преемника, агент на месте');
select pg_temp.ok((select agent_id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001')
  = '30000000-0000-0000-0000-000000000001', 'и агент задания не сменился');
select pg_temp.ok(not exists (select 1 from public.locations where curator_id = '20000000-0000-0000-0000-000000000001'),
  'локации у преемника');

-- Преемник управляет полученным: снимает агента с задания.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok(public.change_assignment(
  (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001'), 'unassign')
  = 'planned', 'преемник работает с переданным заданием');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002')$q$, '23514', 'already_deactivated');

-- Куратор без дел отключается и без преемника; его локации остаются без куратора,
-- а если в городе один куратор — достаются ему.
reset role;
update public.assignments set status = 'cancelled', reason = 'тест'
where location_id = '10c00000-0000-0000-0000-000000000004';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000004';
update public.locations set curator_id = '20000000-0000-0000-0000-000000000003'
where id = '10c00000-0000-0000-0000-000000000004';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.deactivate_curator('20000000-0000-0000-0000-000000000003');
reset role;
select pg_temp.ok((select curator_id from public.locations where id = '10c00000-0000-0000-0000-000000000004') is null,
  'без преемника локация остаётся без куратора');

-- Флаг передачи не остаётся после функции: обычная смена куратора агента с заданием запрещена.
update public.assignments set agent_id = '30000000-0000-0000-0000-000000000002', status = 'assigned'
where location_id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.fails($q$update public.profiles set curator_id = '20000000-0000-0000-0000-000000000001'
  where id = '30000000-0000-0000-0000-000000000002'$q$, '23514');

rollback;

\echo team tests: ok
