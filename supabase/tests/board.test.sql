-- Доска периода (#18): периоды, карточки, агенты для назначения, переназначение, отмена.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/board.test.sql (на базе с seed.sql, всё откатывается)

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

-- Задания seed (текущий период): 1 — агент 30…01 «назначено» (куратор Бишкек 1),
-- 2 — «в плане» (куратор Бишкек 1), 3 — агент 30…03 «принято» (куратор Бишкек 2),
-- 4 (Ош) — агент 30…04 «назначено».
create temp table t on commit drop as
select location_id, id from public.assignments;
grant select on t to authenticated;
create function pg_temp.task(n integer) returns uuid language sql as $$
  select id from t where location_id = ('10c00000-0000-0000-0000-00000000000' || n)::uuid
$$;
grant execute on function pg_temp.task(integer) to authenticated;

-- Прошлый визит агента 30…02 в локацию 2: принятый отчёт в прошлом периоде.
select public.ensure_period('2026-01-05');
insert into public.assignments (period_id, location_id, agent_id, status)
select id, '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'approved'
from public.periods where starts_on = '2026-01-01';
insert into public.reports (assignment_id, questionnaire_version_id, visit_started_at, submitted_at)
select a.id, a.questionnaire_version_id, '2026-01-07 12:00+06', '2026-01-07 15:00+06'
from public.assignments a join public.periods p on p.id = a.period_id
where p.starts_on = '2026-01-01';

-- Черновик агента 30…01 в задании 1: 2 ответа из вопросов версии, одно фото.
insert into public.reports (assignment_id, questionnaire_version_id, score_points, score_max, receipt_amount)
select id, questionnaire_version_id, 5, 10, 1800 from public.assignments where id = pg_temp.task(1);
insert into public.answers (report_id, question_id, option_id)
select r.id, q.id, (select o.id from public.question_options o where o.question_id = q.id limit 1)
from public.reports r join public.assignments a on a.id = r.assignment_id
join public.questions q on q.version_id = a.questionnaire_version_id
where a.id = pg_temp.task(1)
order by q.position limit 2;

-- ─── Периоды ─────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.board_periods()) = 1, 'куратор: текущий период');
select pg_temp.ok((select starts_on <= (now() at time zone 'Asia/Bishkek')::date
  and ends_on >= (now() at time zone 'Asia/Bishkek')::date from public.board_periods()),
  'текущий период содержит сегодня');

-- ─── Карточки ────────────────────────────────────────────────────────────────

create temp table cur on commit drop as select id from public.board_periods();
select pg_temp.ok((select array_agg(address order by address collate "C") from public.board_tasks((select id from cur)))
  = '{"пр. Примерный, 10", "ул. Тестовая, 1"}', 'куратор видит только свои задания');
select pg_temp.ok((select answered = 2 and questions > 2 and score_points is null and receipt_amount is null
    and photos is null and agent_name = 'Агент Первый'
  from public.board_tasks((select id from cur)) where id = pg_temp.task(1)),
  'черновик: прогресс есть, балл и чек скрыты');
select pg_temp.ok((select requirements = '{}' and status = 'planned' and agent_id is null
  from public.board_tasks((select id from cur)) where id = pg_temp.task(2)), 'задание в плане');

reset role;
update public.assignments set status = 'curator_review' where id = pg_temp.task(1);
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select score_points = 5 and score_max = 10 and receipt_amount = 1800 and photos = 0
  from public.board_tasks((select id from cur)) where id = pg_temp.task(1)), 'сданный отчёт: балл и чек');
reset role;
update public.assignments set status = 'assigned' where id = pg_temp.task(1);

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.board_tasks((select id from cur))) = 4, 'админ видит все');

-- ─── Агенты для назначения ───────────────────────────────────────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select array_agg(full_name order by full_name collate "C") from public.board_agents(pg_temp.task(2)))
  = '{"Агент Второй", "Агент Первый"}', 'только агенты куратора');
select pg_temp.ok((select active_tasks = 1 from public.board_agents(pg_temp.task(2))
  where full_name = 'Агент Первый'), 'у первого одно текущее задание');
select pg_temp.ok((select active_tasks = 0 and last_visit_at = '2026-01-07 12:00+06'
  from public.board_agents(pg_temp.task(2)) where full_name = 'Агент Второй'),
  'второй свободен и был здесь в январе');
select pg_temp.fails(format($q$select * from public.board_agents(%L)$q$, pg_temp.task(3)), 'P0002');

-- Права: агент и чужой куратор.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select * from public.board_periods()$q$, '42501');
select pg_temp.fails(format($q$select * from public.board_tasks(%L)$q$, (select id from cur)), '42501');
select pg_temp.fails(format($q$select * from public.board_agents(%L)$q$, pg_temp.task(1)), 'P0002');
reset role;
set local role anon;
select pg_temp.fails($q$select * from public.board_periods()$q$, '42501');
reset role;

-- ─── Требования к визиту: куратор добавляет, пока агент не взялся ────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.set_requirements(pg_temp.task(2), '{"  Оплата картой ", "", "Прийти вдвоём"}');
select pg_temp.ok((select requirements = '{"Оплата картой", "Прийти вдвоём"}'
  from public.board_tasks((select id from cur)) where id = pg_temp.task(2)), 'требования заменены целиком');
select public.set_requirements(pg_temp.task(2), '{"Оплата картой"}');
-- Чужое задание и задание, за которое агент взялся, — нельзя.
select pg_temp.fails(format($q$select public.set_requirements(%L, '{"x"}')$q$, pg_temp.task(3)), '42501');
select pg_temp.ok((select requirements = '{"Оплата картой"}'
  from public.board_tasks((select id from cur)) where id = pg_temp.task(2)), 'требование добавлено');

-- ─── Назначение и переназначение ─────────────────────────────────────────────

select pg_temp.ok(public.change_assignment(pg_temp.task(2), 'assign', null,
  '30000000-0000-0000-0000-000000000002') = 'assigned', 'назначен агент');

-- Просроченное задание куратор отдаёт другому агенту: новый срок 48 часов.
reset role;
update public.assignments set status = 'overdue', overdue_from = 'assigned' where id = pg_temp.task(1);
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment(pg_temp.task(1), 'assign', null,
  '30000000-0000-0000-0000-000000000002') = 'assigned', 'переназначено после просрочки');
select pg_temp.ok((select late_until > now() + interval '47 hours' and overdue_from is null
    and agent_id = '30000000-0000-0000-0000-000000000002'
  from public.assignments where id = pg_temp.task(1)), 'новый агент получил 48 часов');
select pg_temp.ok(not exists (select 1 from public.reports where assignment_id = pg_temp.task(1)),
  'черновик прежнего агента удалён');

-- Обычная смена агента срок не даёт.
select pg_temp.ok(public.change_assignment(pg_temp.task(1), 'assign', null,
  '30000000-0000-0000-0000-000000000001') = 'assigned', 'смена агента');
select pg_temp.ok((select late_until is null from public.assignments where id = pg_temp.task(1)),
  'обычная смена агента срок сбрасывает');

-- ─── Отмена: куратор своего задания, с причиной ──────────────────────────────

select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel')$q$, pg_temp.task(1)),
  '23514', 'comment_required');
select pg_temp.ok(public.change_assignment(pg_temp.task(1), 'cancel', 'Закрыто на ремонт') = 'cancelled',
  'куратор отменил');
select pg_temp.ok((select reason = 'Закрыто на ремонт' from public.assignments where id = pg_temp.task(1)),
  'причина сохранена');
select pg_temp.ok(not exists (select 1 from public.board_tasks((select id from cur))
  where id = pg_temp.task(1)), 'отменённое не на доске');
-- Чужое задание куратор не отменяет.
select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel', 'x')$q$, pg_temp.task(3)),
  '42501');
-- Сданный отчёт не отменить.
reset role;
update public.assignments set status = 'curator_review' where id = pg_temp.task(2);
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel', 'x')$q$, pg_temp.task(2)),
  '23514', 'invalid_transition');

rollback;

\echo board tests: ok
