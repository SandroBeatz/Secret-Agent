-- Гонки смены статуса задания (#16): два одновременных вызова на одно задание.
-- Два соединения через dblink, поэтому данные коммитятся и в конце удаляются.
-- Задания создаются в своих периодах (2000 и 2099 год), текущий план не трогается.
--
--   psql -v ON_ERROR_STOP=1 -v race_conn='host=… port=… dbname=… user=postgres' \
--        -f supabase/tests/lifecycle_race.test.sql
--
-- race_conn — как dblink подключиться к этой же базе; по умолчанию dbname=<текущая> user=postgres.

\if :{?race_conn}
\else
  select format('dbname=%s user=postgres', current_database()) as race_conn \gset
\endif

create extension if not exists dblink with schema extensions;

-- ─── Данные ───────────────────────────────────────────────────────────────────

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

select (public.ensure_period('2099-01-05')).id as future_period \gset
select (public.ensure_period('2000-01-05')).id as past_period \gset

-- Локация 1: куратор 20…01, его агенты 30…01 и 30…02.
create temp table race (name text primary key, id uuid);
with made as (
  insert into public.assignments (period_id, location_id, agent_id, status)
  values (:'future_period', '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'assigned')
  returning id
) insert into race select 'future', id from made;
with made as (
  insert into public.assignments (period_id, location_id, agent_id, status)
  values (:'past_period', '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'in_progress')
  returning id
) insert into race select 'past', id from made;
insert into public.reports (assignment_id, questionnaire_version_id)
select id, questionnaire_version_id from public.assignments where id in (select id from race);

-- Ставит заданию статус (без журнала: служебная подготовка).
create function pg_temp.reset_task(name text, st text, late boolean default false) returns void
language plpgsql as $$
begin
  update public.assignments set status = st::public.assignment_status, late_until = case when late then now() + interval '1 day' end, reason = null,
    agent_id = '30000000-0000-0000-0000-000000000001'
  where id = (select id from race where race.name = reset_task.name);
end $$;

create function pg_temp.task(name text) returns uuid language sql as $$
  select id from race where race.name = task.name
$$;

create function pg_temp.log_count(name text, to_status text) returns bigint language sql as $$
  select count(*) from public.audit_log
  where entity_id = pg_temp.task(name) and action = 'status_changed' and to_value = to_status
$$;

-- Соединение a открывает транзакцию от имени пользователя и выполняет вызов, не коммитя:
-- строка задания остаётся заблокированной.
create function pg_temp.open_as(conn text, connstr text, who text, role text default 'authenticated') returns void
language plpgsql as $$
begin
  if conn = any (coalesce(extensions.dblink_get_connections(), '{}')) then
    perform extensions.dblink_disconnect(conn);
  end if;
  perform extensions.dblink_connect(conn, connstr);
  perform extensions.dblink_exec(conn, 'begin');
  perform extensions.dblink_exec(conn, format('set local role %I', role));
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

-- Второй вызов уходит асинхронно и ждёт блокировку.
create function pg_temp.send(conn text, statement text) returns void
language plpgsql as $$
begin
  perform extensions.dblink_send_query(conn, statement);
end $$;

-- Ждёт, пока соединение b встанет на блокировке (не дольше 5 секунд).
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

-- ─── 1. Один и тот же запрос дважды одновременно ─────────────────────────────

select pg_temp.reset_task('future', 'assigned');
select pg_temp.open_as('a', :'race_conn', '30000000-0000-0000-0000-000000000001');
select pg_temp.open_as('b', :'race_conn', '30000000-0000-0000-0000-000000000001');
select pg_temp.ok(pg_temp.call('a', format(
  $q$select public.change_assignment(%L, 'accept', null, null, 'cccccccc-0000-0000-0000-000000000001')::text$q$,
  pg_temp.task('future'))) = 'accepted', 'первый вызов принят');
select pg_temp.send('b', format(
  $q$select /*b*/ public.change_assignment(%L, 'accept', null, null, 'cccccccc-0000-0000-0000-000000000001')::text$q$,
  pg_temp.task('future')));
select pg_temp.ok(pg_temp.wait_blocked('b'), 'второй вызов ждёт первый');
select pg_temp.finish('a');
select pg_temp.ok(pg_temp.result('b') = 'accepted', 'второй вызов того же запроса — тот же ответ, без ошибки');
select pg_temp.finish('b');
select pg_temp.ok(pg_temp.log_count('future', 'accepted') = 1, 'в журнале одно принятие');

-- ─── 2. Двойное нажатие: два разных запроса «принять» одновременно ───────────

select pg_temp.reset_task('future', 'assigned');
select pg_temp.open_as('a', :'race_conn', '30000000-0000-0000-0000-000000000001');
select pg_temp.open_as('b', :'race_conn', '30000000-0000-0000-0000-000000000001');
select pg_temp.ok(pg_temp.call('a', format($q$select public.change_assignment(%L, 'accept')::text$q$,
  pg_temp.task('future'))) = 'accepted', 'первое нажатие принято');
select pg_temp.send('b', format($q$select /*b*/ public.change_assignment(%L, 'accept')::text$q$, pg_temp.task('future')));
select pg_temp.ok(pg_temp.wait_blocked('b'), 'второе нажатие ждёт первое');
select pg_temp.finish('a');
select pg_temp.ok(pg_temp.result('b') like 'ERROR: %невозможно%', 'второе нажатие отклонено как недопустимый переход');
select pg_temp.finish('b');
select pg_temp.ok(pg_temp.log_count('future', 'accepted') = 2, 'в журнале прибавилось ровно одно принятие');

-- ─── 3. Агент принимает, пока админ отменяет ─────────────────────────────────

select pg_temp.reset_task('future', 'assigned');
select pg_temp.open_as('a', :'race_conn', '10000000-0000-0000-0000-000000000001');
select pg_temp.open_as('b', :'race_conn', '30000000-0000-0000-0000-000000000001');
select pg_temp.ok(pg_temp.call('a', format($q$select public.change_assignment(%L, 'cancel', 'Закрылись')::text$q$,
  pg_temp.task('future'))) = 'cancelled', 'админ отменил');
select pg_temp.send('b', format($q$select /*b*/ public.change_assignment(%L, 'accept')::text$q$, pg_temp.task('future')));
select pg_temp.ok(pg_temp.wait_blocked('b'), 'принятие ждёт отмену');
select pg_temp.finish('a');
select pg_temp.ok(pg_temp.result('b') like 'ERROR: %невозможно%', 'принять отменённое нельзя');
select pg_temp.finish('b');
select pg_temp.ok((select status from public.assignments where id = pg_temp.task('future')) = 'cancelled',
  'задание осталось отменённым');

-- ─── 4. Агент сдаёт в последний момент, пока идёт задача просрочки ───────────
-- Агент начал сдачу до дедлайна; дедлайн прошёл, пока его транзакция не закрыта.

select pg_temp.reset_task('past', 'in_progress');
update public.periods set deadline = now() + interval '1 hour' where id = :'past_period';
select pg_temp.open_as('a', :'race_conn', '30000000-0000-0000-0000-000000000001');
select pg_temp.ok(pg_temp.call('a', format($q$select public.change_assignment(%L, 'submit')::text
  from (select set_config('app.submit_checked', 'on', false)) checked$q$,
  pg_temp.task('past'))) = 'curator_review', 'агент сдал до дедлайна');
update public.periods set deadline = now() - interval '1 minute' where id = :'past_period';
select pg_temp.open_as('b', :'race_conn', '', 'service_role');
select pg_temp.send('b', 'select /*b*/ public.expire_overdue_assignments()::text');
select pg_temp.ok(pg_temp.wait_blocked('b'), 'просрочка ждёт сдачу');
select pg_temp.finish('a');
select pg_temp.ok(pg_temp.result('b') = '0', 'просрочка не тронула сданное');
select pg_temp.finish('b');
select pg_temp.ok((select status from public.assignments where id = pg_temp.task('past')) = 'curator_review',
  'отчёт остался на проверке');

-- ─── 5. Задача просрочки первой, агент сдаёт следом ──────────────────────────

select pg_temp.reset_task('past', 'in_progress');
select pg_temp.open_as('a', :'race_conn', '', 'service_role');
select pg_temp.ok(pg_temp.call('a', 'select public.expire_overdue_assignments()::text') = '1', 'просрочка поставлена');
select pg_temp.open_as('b', :'race_conn', '30000000-0000-0000-0000-000000000001');
select pg_temp.send('b', format($q$select /*b*/ public.change_assignment(%L, 'submit')::text
  from (select set_config('app.submit_checked', 'on', false)) checked$q$, pg_temp.task('past')));
select pg_temp.ok(pg_temp.wait_blocked('b'), 'сдача ждёт просрочку');
select pg_temp.finish('a');
select pg_temp.ok(pg_temp.result('b') like 'ERROR: %overdue%невозможно%', 'сдать просроченное без разрешения нельзя');
select pg_temp.finish('b');
select pg_temp.ok((select status from public.assignments where id = pg_temp.task('past')) = 'overdue',
  'задание просрочено');

-- ─── 6. Куратор и админ одновременно разрешают сдачу с опозданием ────────────

select pg_temp.open_as('a', :'race_conn', '20000000-0000-0000-0000-000000000001');
select pg_temp.open_as('b', :'race_conn', '10000000-0000-0000-0000-000000000001');
select pg_temp.ok(pg_temp.call('a', format($q$select public.change_assignment(%L, 'reopen', 'Два дня')::text$q$,
  pg_temp.task('past'))) = 'in_progress', 'куратор разрешил');
select pg_temp.send('b', format($q$select /*b*/ public.change_assignment(%L, 'reopen', 'Неделя')::text$q$, pg_temp.task('past')));
select pg_temp.ok(pg_temp.wait_blocked('b'), 'админ ждёт куратора');
select pg_temp.finish('a');
select pg_temp.ok(pg_temp.result('b') like 'ERROR: %невозможно%', 'второе разрешение отклонено');
select pg_temp.finish('b');
select pg_temp.ok((select count(*) from public.audit_log where entity_id = pg_temp.task('past')
  and from_value = 'overdue') = 1, 'в журнале одно разрешение');

-- ─── Уборка ───────────────────────────────────────────────────────────────────

-- Журнал только дописывается: записи тестовых заданий удаляются в обход триггеров.
set session_replication_role = replica;
delete from public.audit_log where entity_id in (select id from race)
  or entity_id in (select r.id from public.reports r where r.assignment_id in (select id from race));
set session_replication_role = default;
delete from public.reports where assignment_id in (select id from race);
delete from public.assignments where id in (select id from race);
delete from public.periods where id in (:'future_period', :'past_period');

\echo lifecycle race tests: ok
