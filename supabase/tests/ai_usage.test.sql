-- ИИ-резюме (#39): генерацию берёт только тот, кому доступны отчёты заведениям, не для
-- отправленного отчёта, и не больше 100 в сутки на всю сеть.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/ai_usage.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

grant execute on function pg_temp.ok(boolean, text) to authenticated, anon;

insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email) values
  ('ee000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001', '2021-04-01', 'draft', false, null),
  ('ee000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000002', '2021-04-01', 'ready', true, 'a@example.com');
set local session_replication_role = replica;
update public.venue_reports set status = 'sent', sent_at = now(), snapshot = '{}'
where id = 'ee000000-0000-0000-0000-000000000002';
set local session_replication_role = origin;

-- Админ: первая генерация разрешена и записана.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.ai_usage_take('ee000000-0000-0000-0000-000000000001'), 'админ генерирует');

-- Таблица расхода клиенту не видна.
do $$
begin
  perform 1 from public.ai_usage;
  raise exception 'ai_usage читается клиентом';
exception when insufficient_privilege then null;
end $$;

-- Отправленный отчёт не генерируется.
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000002');
  raise exception 'отправленный отчёт сгенерировался';
exception when invalid_parameter_value then
  perform pg_temp.ok(sqlerrm like '%отправлен%', 'ошибка про отправленный');
end $$;

-- Чужой id — «не найден».
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-0000000000ff');
  raise exception 'несуществующий отчёт сгенерировался';
exception when no_data_found then null;
end $$;

-- Куратор и агент — нет доступа.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000001');
  raise exception 'куратор сгенерировал';
exception when insufficient_privilege then null;
end $$;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000001');
  raise exception 'агент сгенерировал';
exception when insufficient_privilege then null;
end $$;

-- Лимит: вчерашние генерации не считаются, сегодняшние — до 100.
reset role;
insert into public.ai_usage (report_id, user_id, created_at)
select 'ee000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', now() - interval '2 days'
from generate_series(1, 150);
insert into public.ai_usage (report_id, user_id)
select 'ee000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'
from generate_series(1, 98);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.ai_usage_take('ee000000-0000-0000-0000-000000000001'), '100-я генерация разрешена');
select pg_temp.ok(not public.ai_usage_take('ee000000-0000-0000-0000-000000000001'), '101-я — нет');
reset role;
select pg_temp.ok((select count(*) from public.ai_usage where created_at > now() - interval '1 day') = 100,
  'отказ не записан');

-- ─── Граничные случаи ───────────────────────────────────────────────────────

-- Готовый (ready) отчёт: ещё не отправлен, генерировать можно.
insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email) values
  ('ee000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000001', '2021-05-01', 'ready', true, 'b@example.com');

-- Начало суток по Бишкеку (UTC+6, без перехода на летнее время), посчитанное через UTC,
-- чтобы не повторять формулу функции.
create function pg_temp.bishkek_midnight() returns timestamptz
language sql stable as $$
  select (date_trunc('day', (now() at time zone 'UTC') + interval '6 hours') - interval '6 hours')
    at time zone 'UTC'
$$;
grant execute on function pg_temp.bishkek_midnight() to authenticated;

-- Пояс сессии не влияет на границу суток.
set local timezone = 'America/Los_Angeles';

-- Генерации за секунду до полуночи по Бишкеку — вчерашние: лимит свободен.
delete from public.ai_usage;
insert into public.ai_usage (report_id, user_id, created_at)
select 'ee000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
  pg_temp.bishkek_midnight() - interval '1 second'
from generate_series(1, 100);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.ai_usage_take('ee000000-0000-0000-0000-000000000003'),
  'генерации до полуночи по Бишкеку не считаются (пояс сессии — Лос-Анджелес)');

-- Ровно в полночь по Бишкеку — уже сегодняшние.
reset role;
delete from public.ai_usage;
insert into public.ai_usage (report_id, user_id, created_at)
select 'ee000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
  pg_temp.bishkek_midnight()
from generate_series(1, 100);
set local timezone = 'Pacific/Kiritimati';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(not public.ai_usage_take('ee000000-0000-0000-0000-000000000003'),
  'генерации с полуночи по Бишкеку считаются (пояс сессии — UTC+14)');
reset timezone;

-- Лимит общий на сеть: генерации по другому отчёту тоже считаются.
reset role;
delete from public.ai_usage;
insert into public.ai_usage (report_id, user_id)
select 'ee000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'
from generate_series(1, 99);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.ai_usage_take('ee000000-0000-0000-0000-000000000003'),
  'готовый отчёт генерируется, 100-я по сети разрешена');
select pg_temp.ok(not public.ai_usage_take('ee000000-0000-0000-0000-000000000001'),
  'лимит общий для всех отчётов');
reset role;
select pg_temp.ok((select count(*) from public.ai_usage
    where report_id = 'ee000000-0000-0000-0000-000000000003'
      and user_id = '10000000-0000-0000-0000-000000000001') = 1,
  'генерация записана на отчёт и на того, кто генерировал');

-- Отправленный отчёт при исчерпанном лимите — всё равно ошибка «отправлен» с hint 'sent'
-- (по нему функция отвечает 409), и ничего не записано.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
do $$
declare
  h text;
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000002');
  raise exception 'отправленный отчёт сгенерировался';
exception when invalid_parameter_value then
  get stacked diagnostics h = pg_exception_hint;
  perform pg_temp.ok(h = 'sent', 'hint = sent');
end $$;
reset role;
select pg_temp.ok((select count(*) from public.ai_usage
    where report_id = 'ee000000-0000-0000-0000-000000000002') = 0,
  'по отправленному отчёту ничего не записано');

-- Клиент не пишет и не чистит расход сам, отчёт удалить тоже не может.
delete from public.ai_usage;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
do $$
begin
  insert into public.ai_usage (report_id) values ('ee000000-0000-0000-0000-000000000001');
  raise exception 'клиент записал ai_usage';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  delete from public.ai_usage;
  raise exception 'клиент удалил ai_usage';
exception when insufficient_privilege then null;
end $$;
select pg_temp.ok(public.ai_usage_take('ee000000-0000-0000-0000-000000000001'), 'генерация для каскада');
do $$
begin
  delete from public.venue_reports where id = 'ee000000-0000-0000-0000-000000000001';
  raise exception 'клиент удалил отчёт и обнулил расход';
exception when insufficient_privilege then null;
end $$;

-- Удаление отчёта (только сервером) уносит его записи расхода.
reset role;
delete from public.venue_reports where id = 'ee000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.ai_usage) = 0, 'каскад при удалении отчёта');

-- Гость без входа функцию не вызывает.
set local role anon;
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000003');
  raise exception 'гость сгенерировал';
exception when insufficient_privilege then null;
end $$;

-- Авторизованная роль без пользователя в токене — нет доступа.
set local role authenticated;
set local request.jwt.claim.sub = '';
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000003');
  raise exception 'без пользователя сгенерировалось';
exception when insufficient_privilege then null;
end $$;

-- Второй куратор и куратор другого города — тоже нет.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000003');
  raise exception 'второй куратор сгенерировал';
exception when insufficient_privilege then null;
end $$;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000003');
  raise exception 'куратор Оша сгенерировал';
exception when insufficient_privilege then null;
end $$;

-- Права — по разрешению, а не по роли: куратору с venue_reports.manage можно.
reset role;
insert into public.role_permissions (role, permission) values ('curator', 'venue_reports.manage');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok(public.ai_usage_take('ee000000-0000-0000-0000-000000000003'),
  'куратор с правом отчётов заведениям генерирует');

-- Деактивированный админ — нет доступа.
reset role;
update public.profiles set status = 'deactivated' where id = '10000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.ai_usage_take('ee000000-0000-0000-0000-000000000003');
  raise exception 'деактивированный админ сгенерировал';
exception when insufficient_privilege then null;
end $$;
reset role;

rollback;
