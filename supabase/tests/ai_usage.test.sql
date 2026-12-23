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

rollback;
