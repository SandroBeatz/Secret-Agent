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
select pg_temp.fails($q$select * from public.team_curators()$q$, '42501');
reset role;

-- ─── Отключение агента: каждый статус задания ────────────────────────────────
-- Каждый случай — в своей точке сохранения, данные seed не меняются.

-- Назначено → в план.
savepoint s;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.ok((select status = 'planned' and agent_id is null from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000001'), 'назначенное задание отключённого агента в плане');
select pg_temp.ok((select curator_id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001')
  = '20000000-0000-0000-0000-000000000001', 'куратор задания не меняется');
rollback to savepoint s;

-- Отказ агента → в план, причина отказа стирается.
savepoint s;
update public.assignments set status = 'declined', reason = 'заболел'
where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select status = 'planned' and agent_id is null and reason is null from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000003'), 'отклонённое задание отключённого агента в плане');
rollback to savepoint s;

-- На доработке — не отключить, задание и агент остаются как были.
savepoint s;
update public.assignments set status = 'returned' where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$update public.profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000003'$q$, '23514', 'agent_busy');
reset role;
select pg_temp.ok((select status from public.profiles where id = '30000000-0000-0000-0000-000000000003') = 'active',
  'агент на доработке остался активным');
rollback to savepoint s;

-- Отчёт сдан (на проверке) — агента отключить можно, сданное остаётся за ним.
savepoint s;
insert into public.reports (assignment_id, review)
select id, 'сдан' from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003';
update public.assignments set status = 'curator_review' where location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select status = 'curator_review' and agent_id = '30000000-0000-0000-0000-000000000003'
  from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003'),
  'сданное задание остаётся у агента на проверке');
select pg_temp.ok(exists (select 1 from public.reports r join public.assignments a on a.id = r.assignment_id
  where a.location_id = '10c00000-0000-0000-0000-000000000003'), 'сданный отчёт не удалён');
rollback to savepoint s;

-- Повторное отключение и включение обратно.
savepoint s;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select status from public.profiles where id = '30000000-0000-0000-0000-000000000003') = 'active',
  'куратор включил своего агента обратно');
select pg_temp.ok((select task_status is null from public.team_agents()
  where id = '30000000-0000-0000-0000-000000000003'), 'после включения прежнего задания у агента нет');
reset role;
select pg_temp.ok((select status = 'planned' and agent_id is null from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000003'), 'задание осталось в плане');
rollback to savepoint s;

-- ─── Права на отключение ─────────────────────────────────────────────────────

savepoint s;
set local role authenticated;
-- Куратор не отключает другого куратора и себя.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$update public.profiles set status = 'deactivated'
  where id = '20000000-0000-0000-0000-000000000002'$q$, '42501');
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000002')$q$, '42501');
-- Агент не отключает ни куратора, ни другого агента.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002')$q$, '42501');
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
-- Куратор другого города не отключает агента Бишкека.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.ok((select count(*) from public.profiles where status <> 'active') = 0,
  'никто без права никого не отключил');
set local role anon;
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002')$q$, '42501');
reset role;
-- Отключённый админ прав не имеет.
update public.profiles set status = 'deactivated' where id = '10000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002')$q$, '42501');
select pg_temp.ok((select count(*) from public.team_agents()) = 0, 'отключённый админ не видит агентов');
reset role;
rollback to savepoint s;

-- ─── Преемник и отключаемый: недопустимые значения ───────────────────────────

savepoint s;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
-- Агент и админ — не кураторы.
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000003')$q$, '23514', 'successor_invalid');
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001')$q$, '23514', 'successor_invalid');
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '99999999-0000-0000-0000-000000000000')$q$, '23514', 'successor_invalid');
select pg_temp.fails($q$select public.deactivate_curator(null)$q$, 'P0002');
select pg_temp.fails($q$select public.deactivate_curator('10000000-0000-0000-0000-000000000001')$q$, 'P0002');
reset role;
-- Отключённый куратор того же города преемником быть не может.
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001',
  '20000000-0000-0000-0000-000000000002')$q$, '23514', 'successor_invalid');
reset role;
select pg_temp.ok((select status from public.profiles where id = '20000000-0000-0000-0000-000000000001') = 'active'
  and (select count(*) from public.profiles where curator_id = '20000000-0000-0000-0000-000000000001') = 2,
  'после отказа ничего не изменилось');
rollback to savepoint s;

-- ─── Передача дел: отключённые агенты и списки преемника ─────────────────────

savepoint s;
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.deactivate_curator('20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002');
select pg_temp.ok((select string_agg(full_name || ':' || agents, ', ' order by full_name collate "C")
  from public.team_curators() where city_id = 'c0000000-0000-0000-0000-000000000001')
  = 'Куратор Бишкек Второй:2, Куратор Бишкек Первый:0', 'у преемника два активных агента, у отключённого ноль');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select array_agg(full_name order by full_name collate "C") from public.team_agents())
  = array['Агент Второй', 'Агент Первый', 'Агент Третий'], 'преемник видит переданных агентов, и отключённого тоже');
select pg_temp.ok((select count(*) from public.locations) = 3, 'преемник видит свои и переданные локации');
-- Отключённого агента преемник может включить: он теперь его.
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select status from public.profiles where id = '30000000-0000-0000-0000-000000000002') = 'active',
  'преемник включил переданного агента');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.team_agents()) = 0, 'отключённый куратор не видит агентов');
reset role;
rollback to savepoint s;

-- Куратор без дел отключается без преемника; единственный оставшийся куратор
-- города получает его локации (SPEC, раздел 2).
savepoint s;
update public.assignments set status = 'cancelled', reason = 'тест'
where curator_id = '20000000-0000-0000-0000-000000000001';
update public.profiles set status = 'deactivated' where curator_id = '20000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.deactivate_curator('20000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.ok((select count(*) from public.locations where city_id = 'c0000000-0000-0000-0000-000000000001'
  and curator_id is distinct from '20000000-0000-0000-0000-000000000002') = 0,
  'все локации Бишкека у единственного оставшегося куратора');
rollback to savepoint s;

-- Запланированное задание — тоже дело: без преемника не отключить.
savepoint s;
update public.assignments set status = 'cancelled', reason = 'тест'
where location_id = '10c00000-0000-0000-0000-000000000001';
update public.profiles set status = 'deactivated' where curator_id = '20000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000001')$q$,
  '23514', 'successor_required');
reset role;
rollback to savepoint s;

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

-- Включение куратора обратно: единственный куратор города снова получает локации без ответственного.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
update public.profiles set status = 'active' where id = '20000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.ok((select curator_id from public.locations where id = '10c00000-0000-0000-0000-000000000004')
  = '20000000-0000-0000-0000-000000000003', 'включённый куратор Оша снова отвечает за локацию');

-- ─── Целостность команды после отключений ────────────────────────────────────
-- Два правила (SPEC, раздел 2: агент закреплён за куратором, куратор видит своих агентов;
-- миграция team: агента посреди визита не отключить):
--   1) у активного агента активный куратор;
--   2) у отключённого агента нет заданий «в работе» и «на доработке».
-- Каждый сценарий проверяется отдельно, нарушения собираются и выводятся вместе.

create temp table broken (label text);
create function pg_temp.try(statement text) returns void
language plpgsql as $$
begin
  execute statement;
exception when others then
  null;
end $$;
grant execute on function pg_temp.try(text) to authenticated;

-- Возвращает нарушения текстом (пусто — всё в порядке). Сценарий откатывается к точке
-- сохранения, поэтому результат забирается в переменную psql до отката.
create function pg_temp.check_team(label text) returns text
language plpgsql as $$
declare
  found text[] := '{}';
begin
  if exists (select 1 from public.profiles a join public.profiles c on c.id = a.curator_id
             where a.role = 'agent' and a.status = 'active' and c.status <> 'active') then
    found := found || (label || ': активный агент у отключённого куратора');
  end if;
  if exists (select 1 from public.assignments t join public.profiles a on a.id = t.agent_id
             where a.status <> 'active' and t.status in ('in_progress', 'returned')) then
    found := found || (label || ': отключённый агент с заданием в работе');
  end if;
  return array_to_string(found, '; ');
end $$;

-- А. Админ отключает куратора обычным обновлением профиля, минуя deactivate_curator
-- (так делает setActive). Ожидание: отказ или передача дел, но не брошенные агенты.
savepoint s;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.try($q$update public.profiles set status = 'deactivated'
  where id = '20000000-0000-0000-0000-000000000002'$q$);
reset role;
select pg_temp.check_team('А. куратор отключён обновлением профиля') as found \gset
rollback to savepoint s;
insert into broken select :'found' where :'found' <> '';

-- Б. Агент остался у куратора, отключённого без преемника (отключённых агентов
-- deactivate_curator без преемника не передаёт), и админ включает агента обратно.
savepoint s;
update public.assignments set status = 'cancelled', reason = 'тест'
where curator_id = '20000000-0000-0000-0000-000000000003' and status <> 'cancelled';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.try($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000003')$q$);
select pg_temp.try($q$update public.profiles set status = 'active'
  where id = '30000000-0000-0000-0000-000000000004'$q$);
reset role;
select pg_temp.check_team('Б. агент включён у отключённого куратора') as found \gset
rollback to savepoint s;
insert into broken select :'found' where :'found' <> '';

-- В. Визит просрочен из «в работе», агента отключают, куратор разрешает сдать с опозданием.
savepoint s;
update public.assignments set status = 'overdue', overdue_from = 'in_progress',
  agent_id = '30000000-0000-0000-0000-000000000002'
where location_id = '10c00000-0000-0000-0000-000000000002';
insert into public.reports (assignment_id, review)
select id, 'начат' from public.assignments where location_id = '10c00000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.try($q$update public.profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000002'$q$);
select pg_temp.try(format($q$select public.change_assignment(%L, 'reopen')$q$,
  (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000002')));
reset role;
select pg_temp.check_team('В. просроченный визит отключённого агента возвращён в работу') as found \gset
rollback to savepoint s;
insert into broken select :'found' where :'found' <> '';

select pg_temp.ok(not exists (select 1 from broken),
  'целостность команды: ' || coalesce((select string_agg(label, '; ') from broken), ''));

rollback;

\echo team tests: ok
