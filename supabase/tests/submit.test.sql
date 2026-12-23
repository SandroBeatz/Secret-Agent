-- Отправка отчёта (#23): только service_role, от имени агента, балл пишет сервер.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/submit.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.fails(statement text, state text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then
      raise exception 'Ожидался код %, получен % («%»): %', state, sqlstate, sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидался код %, но запрос прошёл: %', state, statement;
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to authenticated, service_role;

-- Задание 1 seed: агент 30…01, «назначено».
create temp table t on commit drop as
select id as t1 from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated, service_role;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, review) values ((select t1 from t), 'Хорошо');

-- Агент не может вызвать submit_report и подставить балл.
select pg_temp.fails($q$select public.submit_report((select t1 from t),
  '30000000-0000-0000-0000-000000000001', gen_random_uuid(), 100, 100, '{}')$q$, '42501');
-- И не пишет балл сам.
select pg_temp.fails($q$update public.reports set score_points = 100, score_max = 100$q$, '42501');

-- Сервер отправляет от имени агента.
reset role;
set local role service_role;
set local request.jwt.claim.sub = '';
select pg_temp.ok(public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000001', 42, 50, '{"byCategory": {}, "bySection": {}}') = 'curator_review',
  'отчёт у куратора');
-- Повтор того же запроса (ответ потерялся) — без ошибки, статус тот же.
select pg_temp.ok(public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000001', 42, 50, '{}') = 'curator_review', 'повтор безопасен');
reset role;
select pg_temp.ok((select score_points = 42 and score_max = 50 and submitted_at is not null
  from public.reports where assignment_id = (select t1 from t)), 'балл и время отправки записаны');
select pg_temp.ok((select actor_id = '30000000-0000-0000-0000-000000000001' from public.audit_log
  where entity_id = (select t1 from t) and request_id = 'b0000000-0000-0000-0000-000000000001' limit 1),
  'в журнале — агент');

-- Чужой агент через сервер не отправит.
set local role service_role;
select pg_temp.fails($q$select public.submit_report((select t1 from t),
  '30000000-0000-0000-0000-000000000002', gen_random_uuid(), 1, 1, '{}')$q$, '42501');
-- Уже отправлен: повторная отправка новым запросом — неверный переход.
select pg_temp.fails($q$select public.submit_report((select t1 from t),
  '30000000-0000-0000-0000-000000000001', gen_random_uuid(), 1, 1, '{}')$q$, '23514');
reset role;

rollback;

\echo submit tests: ok
