-- План периода (#17): периоды, дедлайн, черновик, отправка кураторам.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/plan.test.sql (на базе с seed.sql, всё откатывается)

-- Помощники живут до конца сеанса: ими пользуются все блоки файла.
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

begin;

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

-- ═══ Дополнительно: периоды, дедлайн, права, повторная отправка, статусы ═══════

begin;

-- ─── Границы периодов (ensure_period, на нём держится plan_periods) ──────────

select pg_temp.ok((select (starts_on, ends_on) = ('2027-02-01'::date, '2027-02-15'::date)
  from public.ensure_period('2027-02-15')), '15 февраля — период 1–15');
select pg_temp.ok((select (starts_on, ends_on) = ('2027-02-16'::date, '2027-02-28'::date)
  from public.ensure_period('2027-02-16')), '16 февраля — период 16–28');
select pg_temp.ok((select starts_on = '2027-02-16' from public.ensure_period('2027-02-28')),
  '28 февраля — тот же период, что и 16-е');
select pg_temp.ok((select ends_on = '2028-02-29' from public.ensure_period('2028-02-20')),
  'високосный февраль кончается 29-го');
select pg_temp.ok((select ends_on = '2027-04-30' from public.ensure_period('2027-04-30')),
  'месяц из 30 дней');
select pg_temp.ok((select ends_on = '2027-01-31' from public.ensure_period('2027-01-16')),
  'месяц из 31 дня');
-- Следующий период для plan_periods: день после конца текущего.
select pg_temp.ok((select (starts_on, ends_on) = ('2027-03-01'::date, '2027-03-15'::date)
  from public.ensure_period((select ends_on + 1 from public.ensure_period('2027-02-16')))),
  'после 16–28 февраля — 1–15 марта');
select pg_temp.ok((select (starts_on, ends_on) = ('2027-01-01'::date, '2027-01-15'::date)
  from public.ensure_period((select ends_on + 1 from public.ensure_period('2026-12-31')))),
  'после 16–31 декабря — 1–15 января следующего года');
select pg_temp.ok((select (starts_on, ends_on) = ('2027-01-16'::date, '2027-01-31'::date)
  from public.ensure_period((select ends_on + 1 from public.ensure_period('2027-01-15')))),
  'после 1–15 — 16-е того же месяца');
-- Дедлайн по умолчанию — полночь по Бишкеку после последнего дня.
select pg_temp.ok((select deadline = '2027-02-28 18:00Z' from public.periods where starts_on = '2027-02-16'),
  'дедлайн 16–28 февраля — 1 марта 00:00 по Бишкеку');
select pg_temp.ok((select count(*) from public.periods where starts_on = '2027-02-16') = 1,
  'период не дублируется');

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- Текущий период — по календарю Бишкека, а не по поясу сеанса.
set local timezone = 'America/Los_Angeles';
create temp table pa on commit drop as select starts_on, ends_on from public.plan_periods();
set local timezone = 'Pacific/Kiritimati';
select pg_temp.ok((select array_agg(starts_on order by starts_on) from public.plan_periods())
  = (select array_agg(starts_on order by starts_on) from pa), 'периоды не зависят от пояса сеанса');
reset timezone;
select pg_temp.ok((select (now() at time zone 'Asia/Bishkek')::date between min(starts_on) and min(ends_on)
  from pa), 'текущий период содержит сегодняшний день Бишкека');

create temp table q on commit drop as select * from public.plan_periods();
create temp table nx on commit drop as select id, starts_on, ends_on from q
  where starts_on = (select max(starts_on) from q);
create temp table feb on commit drop as select id, starts_on, ends_on from public.periods
  where starts_on = '2027-02-16';
grant select on nx, feb to authenticated, anon;

-- ─── Дедлайн ─────────────────────────────────────────────────────────────────

select pg_temp.ok((select deadline = ((starts_on + 1)::timestamp at time zone 'Asia/Bishkek')
  from public.set_period_deadline((select id from nx), (select starts_on from nx))),
  'дедлайн в первый день периода можно');
select pg_temp.ok((select deadline = ((ends_on + 6)::timestamp at time zone 'Asia/Bishkek')
  from public.set_period_deadline((select id from nx), (select ends_on + 5 from nx))),
  'дедлайн позже конца периода можно');
set local timezone = 'America/New_York';
select pg_temp.ok((select deadline = '2027-02-28 18:00Z'
  from public.set_period_deadline((select id from feb), '2027-02-28')),
  'дедлайн 28 февраля — полночь по Бишкеку при другом поясе сеанса');
select pg_temp.ok((select deadline = '2027-03-01 18:00Z'
  from public.set_period_deadline((select id from feb), '2027-03-01')),
  'дедлайн 1 марта для 16–28 февраля');
reset timezone;
select pg_temp.fails(format($q$select public.set_period_deadline(%L, null)$q$, (select id from nx)),
  '23514', 'deadline_early');
select pg_temp.fails($q$select public.set_period_deadline('00000000-0000-0000-0000-0000000000aa', '2027-01-01')$q$,
  'P0002');
select pg_temp.ok((select deadline = '2027-03-01 18:00Z' from public.periods where id = (select id from feb)),
  'ошибка не меняет дедлайн');

-- Напрямую период не меняет даже админ: только set_period_deadline с проверкой.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$update public.periods set deadline = now() where id = %L$q$,
  (select id from feb)), '42501');
-- Дедлайн и отметку отправки не меняют ни куратор, ни агент: ни функцией, ни напрямую.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails(format($q$select public.set_period_deadline(%L, '2027-02-20')$q$, (select id from feb)), '42501');
select pg_temp.fails(format($q$update public.periods set deadline = now(), plan_sent_at = now() where id = %L$q$,
  (select id from feb)), '42501');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$select public.set_period_deadline(%L, '2027-02-20')$q$, (select id from feb)), '42501');
select pg_temp.fails($q$select * from public.plan_periods()$q$, '42501');
select pg_temp.fails(format($q$select * from public.plan_rows(%L)$q$, (select id from feb)), '42501');
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from feb)), '42501');
select pg_temp.fails(format($q$update public.periods set deadline = now(), plan_sent_at = now() where id = %L$q$,
  (select id from feb)), '42501');
reset role;
select pg_temp.ok((select deadline = '2027-03-01 18:00Z' and plan_sent_at is null
  from public.periods where id = (select id from feb)), 'куратор и агент не изменили период');
set local role anon;
select pg_temp.fails(format($q$select public.set_period_deadline(%L, '2027-02-20')$q$, (select id from feb)), '42501');
select pg_temp.fails(format($q$select * from public.plan_rows(%L)$q$, (select id from feb)), '42501');
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from feb)), '42501');
select pg_temp.fails($q$select count(*) from public.plan_items$q$, '42501');
select pg_temp.fails(format($q$insert into public.plan_items (period_id, location_id, included)
  values (%L, '10c00000-0000-0000-0000-000000000001', false)$q$, (select id from feb)), '42501');
reset role;

-- ─── Черновик видит и пишет только админ ─────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
insert into public.plan_items (period_id, location_id, included, requirements) values
  ((select id from feb), '10c00000-0000-0000-0000-000000000001', true, '{"Черновик админа"}');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.plan_items) = 0, 'куратор не видит черновик своей локации');
update public.plan_items set included = false;
delete from public.plan_items;
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from feb)) = 0,
  'до отправки у куратора нет заданий периода');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.plan_items) = 0, 'агент не видит черновик');
update public.plan_items set included = false;
delete from public.plan_items;
select pg_temp.fails(format($q$insert into public.plan_items (period_id, location_id, included)
  values (%L, '10c00000-0000-0000-0000-000000000002', false)$q$, (select id from feb)), '42501');
reset role;
select pg_temp.ok((select included and requirements = '{"Черновик админа"}' and changed
  from public.plan_items where period_id = (select id from feb)
    and location_id = '10c00000-0000-0000-0000-000000000001'), 'черновик не изменён куратором и агентом');

-- ─── Отправка: ошибка ничего не оставляет ────────────────────────────────────

-- У локации 3 нет ответственного, а в Бишкеке два куратора: отправка не проходит.
update public.locations set curator_id = null where id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from feb)), '23514', 'no_curator');
reset role;
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from feb)) = 0
  and (select plan_sent_at is null from public.periods where id = (select id from feb))
  and (select changed from public.plan_items where period_id = (select id from feb)
         and location_id = '10c00000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.notifications where type = 'plan_sent'),
  'неудачная отправка: ни заданий, ни отметки, ни уведомлений, черновик остаётся изменённым');
update public.locations set curator_id = '20000000-0000-0000-0000-000000000002'
where id = '10c00000-0000-0000-0000-000000000003';

-- ─── Приостановленная локация ────────────────────────────────────────────────

update public.locations set status = 'paused' where id = '10c00000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select not location_active and item_included is null
  from public.plan_rows((select id from feb)) where location_id = '10c00000-0000-0000-0000-000000000002'),
  'приостановленная локация видна в плане');
select pg_temp.ok(public.send_plan((select id from feb)) = 3, 'приостановленная по умолчанию не уходит');
select pg_temp.ok(not exists (select 1 from public.assignments where period_id = (select id from feb)
  and location_id = '10c00000-0000-0000-0000-000000000002'), 'задания на приостановленную нет');
select pg_temp.ok((select array_agg(r.text) from public.assignment_requirements r
  join public.assignments a on a.id = r.assignment_id
  where a.period_id = (select id from feb) and a.location_id = '10c00000-0000-0000-0000-000000000001')
  = '{"Черновик админа"}', 'черновик ушёл после исправления');
-- Её можно включить вручную.
insert into public.plan_items (period_id, location_id, included) values
  ((select id from feb), '10c00000-0000-0000-0000-000000000002', true);
select pg_temp.ok(public.send_plan((select id from feb)) = 1, 'приостановленную включили');
select pg_temp.ok((select curator_id = '20000000-0000-0000-0000-000000000001' and status = 'planned'
  from public.assignments where period_id = (select id from feb)
    and location_id = '10c00000-0000-0000-0000-000000000002'), 'задание на приостановленную создано');

-- Локацию приостановили после отправки: без правки строки задание остаётся.
reset role;
update public.locations set status = 'paused' where id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.send_plan((select id from feb)) = 0, 'пауза после отправки — без изменений');
select pg_temp.ok(exists (select 1 from public.assignments where period_id = (select id from feb)
  and location_id = '10c00000-0000-0000-0000-000000000003'), 'отправленное задание не снято паузой');
reset role;
update public.locations set status = 'active' where id in
  ('10c00000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000003');

-- ─── Кто что видит после отправки ────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select array_agg(location_id::text order by location_id) from public.assignments
  where period_id = (select id from feb)) = array['10c00000-0000-0000-0000-000000000001',
  '10c00000-0000-0000-0000-000000000002'], 'куратор 1 видит только свои задания');
select pg_temp.ok((select count(*) from public.assignment_requirements r join public.assignments a
  on a.id = r.assignment_id where a.location_id = '10c00000-0000-0000-0000-000000000003'
  and a.period_id = (select id from feb)) = 0, 'куратор 1 не видит требования чужого задания');
select pg_temp.ok((select count(*) from public.notifications) = 2
  and (select bool_and(user_id = '20000000-0000-0000-0000-000000000001') from public.notifications),
  'куратор видит только своё уведомление');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select array_agg(location_id::text) from public.assignments
  where period_id = (select id from feb)) = array['10c00000-0000-0000-0000-000000000003'],
  'второй куратор того же города — только своё');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select array_agg(location_id::text) from public.assignments
  where period_id = (select id from feb)) = array['10c00000-0000-0000-0000-000000000004'],
  'куратор другого города — только свой город');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from feb)) = 0,
  'агент не видит задания плана без назначения');
reset role;
set local role anon;
select pg_temp.fails($q$select count(*) from public.assignments$q$, '42501');
reset role;

-- Уведомление пришло каждому куратору один раз за отправку.
select pg_temp.ok((select count(*) from public.notifications where type = 'plan_sent'
  and user_id = '20000000-0000-0000-0000-000000000001') = 2
  and (select count(*) from public.notifications where type = 'plan_sent'
  and user_id = '20000000-0000-0000-0000-000000000002') = 1,
  'куратор 1: два уведомления (две отправки с его локациями), куратор 2: одно');
select pg_temp.ok((select bool_and(n.payload = jsonb_build_object('periodId', f.id, 'startsOn', f.starts_on,
  'endsOn', f.ends_on)) from feb f, public.notifications n where n.type = 'plan_sent'), 'в уведомлении период');

-- ─── Повторная отправка: смена куратора и требований ─────────────────────────

delete from public.notifications;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
insert into public.plan_items (period_id, location_id, included, curator_id) values
  ((select id from feb), '10c00000-0000-0000-0000-000000000003', true, '20000000-0000-0000-0000-000000000001');
select pg_temp.ok(public.send_plan((select id from feb)) = 1, 'смена куратора уходит одной строкой');
reset role;
select pg_temp.ok((select array_agg(user_id::text order by user_id) from public.notifications)
  = array['20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002'],
  'при смене куратора уведомлены оба');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from feb)) = 0,
  'прежний куратор больше не видит задание');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from feb)) = 3,
  'новый куратор видит задание');

-- Только требования: уведомлён только его куратор.
reset role;
delete from public.notifications;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
update public.plan_items set requirements = '{"Новое"}' where period_id = (select id from feb)
  and location_id = '10c00000-0000-0000-0000-000000000001';
select pg_temp.ok(public.send_plan((select id from feb)) = 1, 'замена требований');
reset role;
select pg_temp.ok((select array_agg(user_id::text) from public.notifications)
  = array['20000000-0000-0000-0000-000000000001'], 'уведомлён только куратор локации');

-- Правка, которая вернула отправленное значение: задание не меняется, уведомления нет.
delete from public.notifications;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
update public.plan_items set included = false where period_id = (select id from feb)
  and location_id = '10c00000-0000-0000-0000-000000000004';
update public.plan_items set included = true where period_id = (select id from feb)
  and location_id = '10c00000-0000-0000-0000-000000000004';
insert into public.plan_items (period_id, location_id, included) values
  ((select id from feb), '10c00000-0000-0000-0000-000000000004', true)
on conflict (period_id, location_id) do update set included = excluded.included;
create temp table before_ids on commit drop as select id from public.assignments where period_id = (select id from feb);
grant select on before_ids to authenticated;
select pg_temp.ok(public.send_plan((select id from feb)) is not null, 'отправка правки без изменений проходит');
reset role;
select pg_temp.ok(not exists (select 1 from public.notifications), 'правка без изменений — без уведомления');
select pg_temp.ok((select array_agg(id order by id) from public.assignments where period_id = (select id from feb))
  = (select array_agg(id order by id) from before_ids), 'задания те же');

-- ─── Запреты по статусам: совпадают с locks() на клиенте ─────────────────────
-- Убрать и сменить куратора — только пока planned; требования — пока planned или assigned.

reset role;
create temp table st on commit drop as select unnest(array['accepted', 'in_progress', 'curator_review',
  'admin_review', 'approved', 'returned', 'overdue'])::public.assignment_status as status;

do $$
declare
  s public.assignment_status;
  task uuid := (select id from public.assignments where period_id = (select id from feb)
    and location_id = '10c00000-0000-0000-0000-000000000001');
  period uuid := (select id from feb);
  kind text;
begin
  for s in select status from st loop
    foreach kind in array array['exclude', 'curator', 'requirements'] loop
      begin
        update public.assignments set status = s, agent_id = '30000000-0000-0000-0000-000000000001'
        where id = task;
        perform set_config('role', 'authenticated', true);
        perform set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
        if kind = 'exclude' then
          update public.plan_items set included = false
          where period_id = period and location_id = '10c00000-0000-0000-0000-000000000001';
        elsif kind = 'curator' then
          update public.plan_items set curator_id = '20000000-0000-0000-0000-000000000002'
          where period_id = period and location_id = '10c00000-0000-0000-0000-000000000001';
        else
          update public.plan_items set requirements = '{"Другое"}'
          where period_id = period and location_id = '10c00000-0000-0000-0000-000000000001';
        end if;
        perform pg_temp.fails(format('select public.send_plan(%L)', period), '23514', 'assignment_started');
        raise exception using errcode = 'ZZ001';
      exception when sqlstate 'ZZ001' then
        null; -- откатываем попытку
      end;
    end loop;
  end loop;
end $$;
select pg_temp.ok((select status = 'planned' from public.assignments where period_id = (select id from feb)
  and location_id = '10c00000-0000-0000-0000-000000000001'), 'попытки откатились');

rollback;

-- ═══ Найденные тестером ошибки (исправлены) ═══════════════════════════════

begin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
create temp table b on commit drop as select id from public.plan_periods()
  order by starts_on desc limit 1;
grant select on b to authenticated;

-- Возврат к шаблону бренда: экран записывает сам шаблон (null — «не менял», тогда
-- требования задания с добавками куратора остаются).
insert into public.plan_items (period_id, location_id, included, requirements) values
  ((select id from b), '10c00000-0000-0000-0000-000000000001', true, '{"Своё требование"}');
select pg_temp.ok(public.send_plan((select id from b)) = 4, 'отправлено с особыми требованиями');
update public.plan_items set requirements = '{"Заказать горячее, десерт и напиток"}'
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000001';
select pg_temp.ok(public.send_plan((select id from b)) = 1, 'возврат к шаблону уходит');
select pg_temp.ok((select array_agg(r.text order by r.position) from public.assignment_requirements r
  join public.assignments a on a.id = r.assignment_id
  where a.period_id = (select id from b) and a.location_id = '10c00000-0000-0000-0000-000000000001')
  = '{"Заказать горячее, десерт и напиток"}', 'после возврата к шаблону у задания требования бренда');
rollback;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
create temp table b on commit drop as select id from public.plan_periods()
  order by starts_on desc limit 1;
grant select on b to authenticated;
select pg_temp.ok(public.send_plan((select id from b)) = 4, 'план отправлен');

-- Агент отказался: задание остаётся у куратора, он переназначает его (SPEC, разделы 5 и 6;
-- change_assignment разрешает assign из declined). Повторная отправка плана без правок
-- (решение 2 в #67) не должна создавать второе задание на ту же локацию.
reset role;
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000001'
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000001';
update public.assignments set status = 'declined', reason = 'Не успеваю'
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select assignment_id is not null from public.plan_rows((select id from b))
  where location_id = '10c00000-0000-0000-0000-000000000001'), 'отказ виден в плане как отправленное задание');
select pg_temp.ok(public.send_plan((select id from b)) = 0, 'повторная отправка без правок ничего не создаёт');
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from b)
  and location_id = '10c00000-0000-0000-0000-000000000001') = 1, 'одно задание на локацию');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select id from public.assignments
  where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000001'),
  'assign', null, '30000000-0000-0000-0000-000000000002') = 'assigned', 'куратор переназначил после отказа');
rollback;

-- ═══ Повторная отправка: отмена, куратор, журнал (ревью #68) ════════════════

begin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
create temp table b on commit drop as select id from public.plan_periods()
  order by starts_on desc limit 1;
grant select on b to authenticated;
select pg_temp.ok(public.send_plan((select id from b)) = 4, 'план отправлен');

-- Куратор добавил требование, админ меняет только куратора: добавка остаётся.
reset role;
insert into public.assignment_requirements (assignment_id, text, position)
select id, 'Проверить веранду', 9 from public.assignments
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
insert into public.plan_items (period_id, location_id, included, curator_id) values
  ((select id from b), '10c00000-0000-0000-0000-000000000002', true, '20000000-0000-0000-0000-000000000002');
select pg_temp.ok(public.send_plan((select id from b)) = 1, 'смена куратора');
select pg_temp.ok((select array_agg(r.text order by r.position) from public.assignment_requirements r
  join public.assignments a on a.id = r.assignment_id
  where a.period_id = (select id from b) and a.location_id = '10c00000-0000-0000-0000-000000000002')
  = '{"Проверить веранду"}', 'требование куратора не стёрто сменой куратора');
reset role;
select pg_temp.ok((select count(*) from public.audit_log where action = 'curator_changed'
  and to_value = '20000000-0000-0000-0000-000000000002') = 1, 'смена куратора в журнале');

-- Отменённое задание не возвращается само.
update public.assignments set status = 'cancelled', reason = 'Ремонт'
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select cancelled and assignment_id is null from public.plan_rows((select id from b))
  where location_id = '10c00000-0000-0000-0000-000000000003'), 'отмена видна в плане');
select pg_temp.ok(public.send_plan((select id from b)) = 0, 'отменённое не пересоздаётся');
-- Админ вернул локацию в план — задание создаётся заново.
insert into public.plan_items (period_id, location_id, included) values
  ((select id from b), '10c00000-0000-0000-0000-000000000003', true);
select pg_temp.ok(public.send_plan((select id from b)) = 1, 'возвращённая локация уходит');
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from b)
  and location_id = '10c00000-0000-0000-0000-000000000003' and status = 'planned') = 1, 'новое задание');
-- Отменили снова; строка черновика уже «включена» с теми же значениями — повторная
-- запись тех же значений всё равно возвращает локацию.
reset role;
update public.assignments set status = 'cancelled', reason = 'Снова ремонт'
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000003'
  and status = 'planned';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.send_plan((select id from b)) = 0, 'отмена держится');
update public.plan_items set included = true
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok(public.send_plan((select id from b)) = 1, 'те же значения — локация вернулась');

-- Убрали локацию — в журнале.
update public.plan_items set included = false
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok(public.send_plan((select id from b)) = 1, 'локацию убрали');
reset role;
select pg_temp.ok((select count(*) from public.audit_log where action = 'removed_from_plan') = 1,
  'удаление из плана в журнале');

-- Куратор на период отключён — понятная ошибка.
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
update public.plan_items set included = true, curator_id = '20000000-0000-0000-0000-000000000002'
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from b)),
  '23514', 'curator_inactive');
-- Куратор другого города.
update public.plan_items set curator_id = '20000000-0000-0000-0000-000000000003'
where period_id = (select id from b) and location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.fails(format($q$select public.send_plan(%L)$q$, (select id from b)),
  '23514', 'curator_inactive');
rollback;

\echo plan tests: ok

