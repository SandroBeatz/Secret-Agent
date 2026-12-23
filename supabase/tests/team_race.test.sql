-- Гонка отключения агента (#11): агент начинает визит, пока куратор его отключает.
-- Два соединения через dblink, поэтому данные коммитятся и в конце удаляются.
-- Задание создаётся в своём периоде (2099 год), текущий план не трогается.
--
--   psql -v ON_ERROR_STOP=1 -v race_conn='host=… port=… dbname=… user=postgres' \
--        -f supabase/tests/team_race.test.sql
--
-- race_conn — как dblink подключиться к этой же базе; по умолчанию dbname=<текущая> user=postgres.

\if :{?race_conn}
\else
  select format('dbname=%s user=postgres', current_database()) as race_conn \gset
\endif

create extension if not exists dblink with schema extensions;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.open_as(conn text, connstr text, who text) returns void
language plpgsql as $$
begin
  if conn = any (coalesce(extensions.dblink_get_connections(), '{}')) then
    perform extensions.dblink_disconnect(conn);
  end if;
  perform extensions.dblink_connect(conn, connstr);
  perform extensions.dblink_exec(conn, 'begin');
  perform extensions.dblink_exec(conn, 'set local role authenticated');
  perform extensions.dblink_exec(conn, format('set local request.jwt.claim.sub = %L', who));
end $$;

create function pg_temp.call(conn text, statement text) returns text
language plpgsql as $$
declare
  result text;
begin
  select r into result from extensions.dblink(conn, statement) as x (r text);
  return result;
exception when others then
  return 'ERROR: ' || sqlerrm;
end $$;

create function pg_temp.wait_blocked(conn text) returns boolean
language plpgsql as $$
begin
  for i in 1..100 loop
    perform pg_stat_clear_snapshot();
    if exists (
      select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and query like '%/*' || conn || '*/%'
    ) then
      return true;
    end if;
    perform pg_sleep(0.05);
  end loop;
  return false;
end $$;

-- Ответ асинхронного запроса: «UPDATE 1» или текст ошибки.
create function pg_temp.result(conn text) returns text
language plpgsql as $$
declare
  result text;
begin
  select r into result from extensions.dblink_get_result(conn, false) as x (r text);
  if result is null then
    result := 'ERROR: ' || extensions.dblink_error_message(conn);
  end if;
  -- Дочитать конец ответа.
  perform * from extensions.dblink_get_result(conn, false) as x (r text);
  return result;
end $$;

create function pg_temp.finish(conn text) returns void
language plpgsql as $$
begin
  perform extensions.dblink_exec(conn, 'commit');
  perform extensions.dblink_disconnect(conn);
exception when others then
  perform extensions.dblink_disconnect(conn);
end $$;

-- Агент 30…02 (куратор 20…01), задание «принято» на локации 1 в периоде 2099 года.
select (public.ensure_period('2099-02-05')).id as race_period \gset
insert into public.assignments (period_id, location_id, agent_id, status)
values (:'race_period', '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'accepted')
returning id as race_task \gset

-- Агент начал визит (транзакция ещё не закрыта), куратор в этот момент отключает агента.
select pg_temp.open_as('a', :'race_conn', '30000000-0000-0000-0000-000000000002');
select pg_temp.call('a', format($q$select public.change_assignment(%L, 'start')::text$q$, :'race_task'))
  as started \gset
select pg_temp.open_as('b', :'race_conn', '20000000-0000-0000-0000-000000000001');
select extensions.dblink_send_query('b', $q$update /*b*/ public.profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000002'$q$) as sent \gset
select pg_temp.wait_blocked('b') as blocked \gset
select pg_temp.finish('a');
select pg_temp.result('b') as deactivated \gset
select pg_temp.finish('b');

select (select status::text from public.profiles where id = '30000000-0000-0000-0000-000000000002') as agent_status,
  (select status::text from public.assignments where id = :'race_task') as task_status \gset

-- ─── Уборка (до проверок, чтобы упавшая проверка не оставила данных) ─────────

update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000002';
set session_replication_role = replica;
delete from public.audit_log where entity_id = :'race_task'
  or entity_id in (select r.id from public.reports r where r.assignment_id = :'race_task');
set session_replication_role = default;
delete from public.reports where assignment_id = :'race_task';
delete from public.assignments where id = :'race_task';
delete from public.periods where id = :'race_period';

-- ─── Проверки ────────────────────────────────────────────────────────────────

select pg_temp.ok(:'started' = 'in_progress', 'агент начал визит');
select pg_temp.ok(:'blocked', 'отключение ждёт начатый визит');
\echo отключение агента: :deactivated
-- Агента посреди визита не отключить (миграция team): либо отключение отклонено,
-- либо визит не начат. Отключённый агент с заданием «в работе» — ошибка.
select pg_temp.ok(not (:'agent_status' = 'deactivated' and :'task_status' = 'in_progress'),
  format('агент отключён (%s), а его задание в работе (%s)', :'agent_status', :'task_status'));

\echo team race tests: ok
