-- Гонка отправки письма заведению (#40): два одновременных старта по одному отчёту.
-- Два соединения через dblink, поэтому данные коммитятся и в конце удаляются.
-- Отчёт за 2000-01 на локации из seed, текущие отчёты не трогаются.
--
--   psql -v ON_ERROR_STOP=1 -v race_conn='host=… port=… dbname=… user=postgres' \
--        -f supabase/tests/venue_emails_race.test.sql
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

delete from public.venue_reports where id = 'ee200000-0000-0000-0000-000000000001';
insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email) values
  ('ee200000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001', '2000-01-01', 'ready', true, 'race@example.com');

select extensions.dblink_connect('a', :'race_conn');
select extensions.dblink_connect('b', :'race_conn');
select extensions.dblink_exec(c, 'set role authenticated') from unnest(array['a', 'b']) c;
select extensions.dblink_exec(c, 'set request.jwt.claim.sub = ''10000000-0000-0000-0000-000000000001''')
from unnest(array['a', 'b']) c;

-- 1. Разные запросы (два админа или две вкладки): первый держит транзакцию, второй ждёт и
--    получает «уже отправляется».
select extensions.dblink_exec('a', 'begin');
select * from extensions.dblink('a', $$select (public.venue_email_start('ee200000-0000-0000-0000-000000000001',
  'f2000000-0000-0000-0000-000000000001')).status$$) as t(status text);
select extensions.dblink_send_query('b', $$select (public.venue_email_start('ee200000-0000-0000-0000-000000000001',
  'f2000000-0000-0000-0000-000000000002')).status$$);
select pg_sleep(0.3);
select pg_temp.ok(extensions.dblink_is_busy('b') = 1, 'второй старт ждёт первый');
select extensions.dblink_exec('a', 'commit');
do $$
begin
  perform * from extensions.dblink_get_result('b') as t(status text);
  raise exception 'Не выполнено: второй старт прошёл';
exception when others then
  perform pg_temp.ok(sqlerrm like '%уже отправляется%', 'второй старт — уже отправляется: ' || sqlerrm);
end $$;
select * from extensions.dblink_get_result('b', false) as t(status text);
select pg_temp.ok((select count(*) from public.venue_report_emails
  where report_id = 'ee200000-0000-0000-0000-000000000001') = 1, 'одна запись письма');
delete from public.venue_report_emails where report_id = 'ee200000-0000-0000-0000-000000000001';

-- 2. Один и тот же запрос дважды одновременно (повтор вызова функции): второго письма нет.
select extensions.dblink_exec('a', 'begin');
select * from extensions.dblink('a', $$select (public.venue_email_start('ee200000-0000-0000-0000-000000000001',
  'f2000000-0000-0000-0000-000000000003')).status$$) as t(status text);
select extensions.dblink_send_query('b', $$select (public.venue_email_start('ee200000-0000-0000-0000-000000000001',
  'f2000000-0000-0000-0000-000000000003')).status$$);
select pg_sleep(0.3);
select extensions.dblink_exec('a', 'commit');
do $$
begin
  perform * from extensions.dblink_get_result('b') as t(status text);
exception when others then
  -- Допустимо: «уже отправляется». Главное — без второй записи.
  perform pg_temp.ok(sqlerrm like '%уже отправляется%', 'повтор того же запроса: ' || sqlerrm);
end $$;
select * from extensions.dblink_get_result('b', false) as t(status text);
select pg_temp.ok((select count(*) from public.venue_report_emails
  where report_id = 'ee200000-0000-0000-0000-000000000001') = 1, 'одна запись при одном запросе');

select extensions.dblink_disconnect('a');
select extensions.dblink_disconnect('b');
delete from public.venue_report_emails where report_id = 'ee200000-0000-0000-0000-000000000001';
delete from public.venue_reports where id = 'ee200000-0000-0000-0000-000000000001';
select 'venue emails race: ok';
