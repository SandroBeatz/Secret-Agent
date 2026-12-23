-- План периода (#17): периоды, дедлайн, черновик, отправка кураторам.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/plan.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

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

-- Локация 5: Бишкек, Капито, без опросника у локации и бренда — для проверки предупреждений.
insert into public.questionnaires (id, name) values ('a0000000-0000-0000-0000-0000000000ff', 'Пустой');
insert into public.brands (id, name, questionnaire_id, visit_requirements) values
  ('b0000000-0000-0000-0000-0000000000ff', 'Без опросника', 'a0000000-0000-0000-0000-0000000000ff', '{"Прийти вдвоём"}');
insert into public.locations (id, city_id, brand_id, address, curator_id) values
  ('10c00000-0000-0000-0000-0000000000ff', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-0000000000ff', 'ул. Пустая, 9', '20000000-0000-0000-0000-000000000001');

-- ─── Периоды и права ─────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table p on commit drop as select * from public.plan_periods();
select pg_temp.ok((select count(*) from p) = 2, 'текущий и следующий периоды');
select pg_temp.ok((select max(starts_on) from p) = (select min(ends_on) from p) + 1,
  'следующий период начинается после текущего');
select pg_temp.ok((select count(*) from public.periods) = 2, 'период создаётся один раз');
select pg_temp.ok((select count(*) from public.plan_periods()) = 2, 'повторный вызов не дублирует');

create temp table next_p on commit drop as select max(id::text)::uuid as id from p
  where starts_on = (select max(starts_on) from p);
grant select on next_p, p to authenticated;

-- Дедлайн: конец выбранного дня по Бишкеку, не раньше начала.
select pg_temp.ok((select deadline = ((starts_on + 5)::timestamp at time zone 'Asia/Bishkek')
    from public.set_period_deadline((select id from next_p), (select starts_on + 4 from p
      where id = (select id from next_p)))), 'дедлайн — конец дня по Бишкеку');
select pg_temp.fails(format($q$select public.set_period_deadline(%L, %L)$q$,
  (select id from next_p), (select starts_on - 1 from p where id = (select id from next_p))),
  '23514', 'deadline_early');

-- ─── Строки плана: значения по умолчанию ─────────────────────────────────────

select pg_temp.ok((select count(*) from public.plan_rows((select id from next_p))) = 5,
  'все локации в плане');
select pg_temp.ok((select not has_questionnaire and template = '{"Прийти вдвоём"}'
  from public.plan_rows((select id from next_p)) where address = 'ул. Пустая, 9'),
  'локация без опубликованного опросника помечена');
select pg_temp.ok((select location_curator_id is not null and has_questionnaire and check_limit = 2500
  from public.plan_rows((select id from next_p)) where address = 'пр. Примерный, 10'),
  'лимит чека локации');
reset role;

-- Прошлый визит: принятый отчёт в текущем периоде виден в плане следующего.
update public.assignments set status = 'approved'
where location_id = '10c00000-0000-0000-0000-000000000003';
insert into public.reports (assignment_id, questionnaire_version_id, visit_started_at, score_points, score_max, submitted_at)
select id, questionnaire_version_id, '2026-12-05 12:00+06', 30, 40, '2026-12-05 14:00+06'
from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003';

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select last_visit_at = '2026-12-05 12:00+06' and last_score_points = 30 and last_score_max = 40
  from public.plan_rows((select id from next_p)) where address = 'ул. Вымышленная, 5'),
  'прошлый визит и балл');
select pg_temp.ok((select last_visit_at is null
  from public.plan_rows((select id from p where id <> (select id from next_p)))
  where address = 'ул. Вымышленная, 5'), 'визит текущего периода не «прошлый» для него самого');

-- ─── Права ───────────────────────────────────────────────────────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select * from public.plan_periods()$q$, '42501');
select pg_temp.fails(format($q$select * from public.plan_rows(%L)$q$, (select id from next_p)), '42501');
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from next_p)), '42501');
select pg_temp.fails(format($q$select public.set_period_deadline(%L, current_date + 20)$q$,
  (select id from next_p)), '42501');
select pg_temp.fails(format($q$insert into public.plan_items (period_id, location_id, included)
  values (%L, '10c00000-0000-0000-0000-000000000001', false)$q$, (select id from next_p)), '42501');
reset role;
set local role anon;
select pg_temp.fails($q$select * from public.plan_periods()$q$, '42501');
reset role;

-- ─── Отправка ────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- Локация без опросника в плане — отправка не проходит, ничего не создаётся.
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from next_p)),
  '23514', 'no_questionnaire');
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from next_p)) = 0,
  'после ошибки заданий нет');

-- Черновик: локацию без опросника убираем, локации 2 — другой куратор и свои требования,
-- локация 4 (Ош) остаётся с куратором по умолчанию.
insert into public.plan_items (period_id, location_id, included) values
  ((select id from next_p), '10c00000-0000-0000-0000-0000000000ff', false);
insert into public.plan_items (period_id, location_id, included, curator_id, requirements) values
  ((select id from next_p), '10c00000-0000-0000-0000-000000000002', true,
   '20000000-0000-0000-0000-000000000002', '{"Оплата картой", "Прийти вдвоём"}');
select pg_temp.ok((select bool_and(changed) from public.plan_items), 'новая строка — изменённая');

select pg_temp.ok(public.send_plan((select id from next_p)) = 4, 'отправлено 4 локации');
select pg_temp.ok((select plan_sent_at is not null from public.periods where id = (select id from next_p)),
  'время отправки');
select pg_temp.ok((select count(*) from public.assignments
  where period_id = (select id from next_p) and status = 'planned' and agent_id is null) = 4,
  'задания в плане без агента');
select pg_temp.ok((select curator_id = '20000000-0000-0000-0000-000000000002' and check_limit = 2500
  from public.assignments where period_id = (select id from next_p)
    and location_id = '10c00000-0000-0000-0000-000000000002'), 'куратор на период и лимит');
select pg_temp.ok((select array_agg(r.text order by r.position) from public.assignment_requirements r
  join public.assignments a on a.id = r.assignment_id
  where a.period_id = (select id from next_p) and a.location_id = '10c00000-0000-0000-0000-000000000002')
  = '{"Оплата картой", "Прийти вдвоём"}', 'требования из черновика');
select pg_temp.ok((select array_agg(r.text) from public.assignment_requirements r
  join public.assignments a on a.id = r.assignment_id
  where a.period_id = (select id from next_p) and a.location_id = '10c00000-0000-0000-0000-000000000001')
  = '{"Заказать горячее, десерт и напиток"}', 'требования из шаблона бренда');
select pg_temp.ok((select curator_id = '20000000-0000-0000-0000-000000000003' from public.assignments
  where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000004'),
  'Ош: единственный куратор города');
select pg_temp.ok((select not bool_or(changed) from public.plan_items), 'после отправки строки не изменены');
reset role;
select pg_temp.ok((select array_agg(user_id::text order by user_id) from public.notifications where type = 'plan_sent')
  = array['20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002',
          '20000000-0000-0000-0000-000000000003'], 'уведомления кураторам');

-- Куратор видит свои задания плана, агент — нет.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from next_p)) = 2,
  'куратор 2 видит свои локации плана');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from next_p)) = 0,
  'агент не видит план');

-- Повторная отправка без правок ничего не меняет.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.send_plan((select id from next_p)) = 0, 'без правок — ничего');

-- Куратор добавил требование; админ правит другую строку — требования не перезаписаны.
reset role;
insert into public.assignment_requirements (assignment_id, text, position)
select id, 'От куратора', 5 from public.assignments
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
insert into public.plan_items (period_id, location_id, included) values
  ((select id from next_p), '10c00000-0000-0000-0000-000000000003', false);
select pg_temp.ok(public.send_plan((select id from next_p)) = 1, 'ушла одна правка');
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from next_p)
  and location_id = '10c00000-0000-0000-0000-000000000003') = 0, 'локацию убрали — задание удалено');
select pg_temp.ok((select count(*) from public.assignment_requirements r join public.assignments a on a.id = r.assignment_id
  where a.period_id = (select id from next_p) and a.location_id = '10c00000-0000-0000-0000-000000000001') = 2,
  'требование куратора на месте');

-- Возвращаем локацию — задание создаётся заново.
update public.plan_items set included = true
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok(public.send_plan((select id from next_p)) = 1, 'вернули локацию');

-- Запись «changed = false» напрямую не проходит.
update public.plan_items set included = false
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000003';
update public.plan_items set changed = false
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok((select changed from public.plan_items where period_id = (select id from next_p)
  and location_id = '10c00000-0000-0000-0000-000000000003'), 'пометку снимает только отправка');
update public.plan_items set included = true
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000003';

-- Агент уже назначен: убрать локацию или сменить куратора нельзя.
reset role;
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000003'
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
savepoint s;
update public.plan_items set included = false
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from next_p)),
  '23514', 'assignment_started');
rollback to savepoint s;
savepoint s;
update public.plan_items set curator_id = '20000000-0000-0000-0000-000000000001'
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from next_p)),
  '23514', 'assignment_started');
rollback to savepoint s;
-- Требования при назначенном агенте ещё можно поменять.
update public.plan_items set requirements = '{"Только десерт"}'
where period_id = (select id from next_p) and location_id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.ok(public.send_plan((select id from next_p)) >= 1, 'требования при назначенном агенте');
select pg_temp.ok((select array_agg(r.text) from public.assignment_requirements r join public.assignments a on a.id = r.assignment_id
  where a.period_id = (select id from next_p) and a.location_id = '10c00000-0000-0000-0000-000000000002')
  = '{"Только десерт"}', 'требования заменены');

-- Куратор локации в справочнике — другого города? Нет: куратор без локации в плане.
reset role;
update public.locations set curator_id = null where id = '10c00000-0000-0000-0000-000000000001';
delete from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001'
  and period_id = (select id from next_p);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from next_p)),
  '23514', 'no_curator');

rollback;

\echo plan tests: ok
