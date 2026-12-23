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


-- ═══ Доска: права, граничные статусы, повторный визит, просрочка (проверки tester, #18) ═══
-- Периоды берутся относительно текущего, поэтому проверки не зависят от даты запуска:
-- cur — текущий, p1 — предыдущий, p2 — позапрошлый (ещё в окне доски), p3 — за окном.

\set ADMIN '10000000-0000-0000-0000-000000000001'
\set C1 '20000000-0000-0000-0000-000000000001'
\set C2 '20000000-0000-0000-0000-000000000002'
\set COSH '20000000-0000-0000-0000-000000000003'
\set A1 '30000000-0000-0000-0000-000000000001'
\set A2 '30000000-0000-0000-0000-000000000002'
\set A3 '30000000-0000-0000-0000-000000000003'

reset role;
create temp table bk (key text primary key, id uuid) on commit drop;
grant select on bk to authenticated, anon;
create function pg_temp.k(name text) returns uuid language sql stable as $$
  select id from bk where key = name
$$;
grant execute on function pg_temp.k(text) to authenticated, anon;

insert into bk select 'cur', (public.ensure_period((now() at time zone 'Asia/Bishkek')::date)).id;
insert into bk select 'p1', (public.ensure_period(p.starts_on - 1)).id from public.periods p where p.id = pg_temp.k('cur');
insert into bk select 'p2', (public.ensure_period(p.starts_on - 1)).id from public.periods p where p.id = pg_temp.k('p1');
insert into bk select 'p3', (public.ensure_period(p.starts_on - 1)).id from public.periods p where p.id = pg_temp.k('p2');

-- Задание в периоде по номеру локации seed и агента (1, 2 — агенты куратора Бишкек 1).
create function pg_temp.add(name text, period text, loc integer, agent integer,
  st public.assignment_status) returns uuid language plpgsql as $$
declare
  new_id uuid;
begin
  insert into public.assignments (period_id, location_id, agent_id, status, reason)
  values (pg_temp.k(period), ('10c00000-0000-0000-0000-00000000000' || loc)::uuid,
    case when agent is not null then ('30000000-0000-0000-0000-00000000000' || agent)::uuid end,
    st, case when st in ('declined', 'cancelled') then 'Тест' end)
  returning id into new_id;
  insert into bk values (name, new_id);
  return new_id;
end $$;

-- Начатый агентом отчёт (визит начат в момент started).
create function pg_temp.visit(name text, started timestamptz) returns void language sql as $$
  insert into public.reports (assignment_id, questionnaire_version_id, visit_started_at)
  select id, questionnaire_version_id, started from public.assignments where id = pg_temp.k(name)
$$;

-- Статус задания в обход правил (подготовка данных), вызывается и из-под пользователя.
create function pg_temp.force(name text, st public.assignment_status) returns void
language sql security definer as $$
  update public.assignments set status = st,
    reason = case when st in ('declined', 'cancelled') then coalesce(reason, 'Тест') else reason end
  where id = pg_temp.k(name)
$$;
grant execute on function pg_temp.force(text, public.assignment_status) to authenticated;

create function pg_temp.reqs(name text) returns text[] language sql security definer as $$
  select array(select r.text from public.assignment_requirements r
    where r.assignment_id = pg_temp.k(name) order by r.position, r.id)
$$;
grant execute on function pg_temp.reqs(text) to authenticated, anon;

-- ─── Просрочка → переназначение → снова просрочка → переназначение ───────────

select pg_temp.add('chain', 'p1', 2, 1, 'assigned');
set local role authenticated;
set local request.jwt.claim.sub = :'A1';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'accept')$q$, pg_temp.k('chain')),
  '23514', 'deadline_passed');
reset role;
select pg_temp.ok(public.expire_overdue_assignments() >= 1, 'просрочка отмечена');
select pg_temp.ok((select status = 'overdue' and overdue_from = 'assigned'
  from public.assignments where id = pg_temp.k('chain')), 'задание прошлого периода просрочено');

set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.ok((select status = 'overdue' and agent_name = 'Агент Первый'
  from public.board_tasks(pg_temp.k('p1')) where id = pg_temp.k('chain')), 'просроченное на доске');
-- Чужие не переназначают и не продлевают.
set local request.jwt.claim.sub = :'C2';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'assign', null, %L)$q$,
  pg_temp.k('chain'), :'A3'), '42501');
select pg_temp.fails(format($q$select public.change_assignment(%L, 'reopen')$q$, pg_temp.k('chain')), '42501');
set local request.jwt.claim.sub = :'COSH';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'assign', null, %L)$q$,
  pg_temp.k('chain'), :'A2'), '42501');
set local request.jwt.claim.sub = :'A1';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'assign', null, %L)$q$,
  pg_temp.k('chain'), :'A2'), '42501');
select pg_temp.fails(format($q$select public.change_assignment(%L, 'reopen')$q$, pg_temp.k('chain')), '42501');
reset role;
set local role anon;
select pg_temp.fails(format($q$select public.change_assignment(%L, 'assign', null, %L)$q$,
  pg_temp.k('chain'), :'A2'), '42501');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = :'C1';
-- Агента другого куратора не назначить.
select pg_temp.fails(format($q$select public.change_assignment(%L, 'assign', null, %L)$q$,
  pg_temp.k('chain'), :'A3'), '23514');
select pg_temp.ok(public.change_assignment(pg_temp.k('chain'), 'assign', null, :'A2') = 'assigned',
  'просроченное отдано второму агенту');
select pg_temp.ok((select late_until = now() + interval '48 hours' and overdue_from is null
    and reason is null and agent_id = :'A2'
  from public.assignments where id = pg_temp.k('chain')), 'второй агент получил ровно 48 часов');
set local request.jwt.claim.sub = :'A2';
select pg_temp.ok(public.change_assignment(pg_temp.k('chain'), 'accept') = 'accepted',
  'новый агент принимает после дедлайна периода');
select pg_temp.ok(public.change_assignment(pg_temp.k('chain'), 'start') = 'in_progress', 'и начинает');
reset role;
select pg_temp.visit('chain', now() - interval '1 hour');
-- Прошло 48 часов: снова просрочка, теперь из работы.
update public.assignments set late_until = now() - interval '1 minute' where id = pg_temp.k('chain');
select public.expire_overdue_assignments();
select pg_temp.ok((select status = 'overdue' and overdue_from = 'in_progress'
  from public.assignments where id = pg_temp.k('chain')), 'снова просрочено');

set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.ok((select score_points is null and photos is null
  from public.board_tasks(pg_temp.k('p1')) where id = pg_temp.k('chain')),
  'просроченный черновик: балл и фото скрыты');
select pg_temp.ok(public.change_assignment(pg_temp.k('chain'), 'assign', null, :'A1') = 'assigned',
  'повторная просрочка: отдано первому агенту');
select pg_temp.ok((select late_until = now() + interval '48 hours' and overdue_from is null
    and agent_id = :'A1'
  from public.assignments where id = pg_temp.k('chain')), 'и он снова получил 48 часов');
select pg_temp.ok(not exists (select 1 from public.reports where assignment_id = pg_temp.k('chain')),
  'черновик второго агента удалён');
set local request.jwt.claim.sub = :'A1';
select pg_temp.ok(public.change_assignment(pg_temp.k('chain'), 'accept') = 'accepted', 'первый принимает');
reset role;

-- ─── Отмена: чужие не отменяют, сданное не отменить, админ может ─────────────

select pg_temp.add('n1', 'cur', 1, null, 'planned');
select pg_temp.add('cx', 'p3', 1, 1, 'assigned');
set local role authenticated;
set local request.jwt.claim.sub = :'C2';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel', 'x')$q$, pg_temp.k('n1')), '42501');
set local request.jwt.claim.sub = :'COSH';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel', 'x')$q$, pg_temp.k('n1')), '42501');
set local request.jwt.claim.sub = :'A1';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel', 'x')$q$, pg_temp.k('cx')), '42501');
reset role;
set local role anon;
select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel', 'x')$q$, pg_temp.k('n1')), '42501');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'cancel', '   ')$q$, pg_temp.k('cx')),
  '23514', 'comment_required');
do $$
declare
  s text;
begin
  foreach s in array '{returned,curator_review,admin_review,approved,cancelled}'::text[] loop
    perform pg_temp.force('cx', s::public.assignment_status);
    perform pg_temp.fails(format('select public.change_assignment(%L, ''cancel'', ''x'')', pg_temp.k('cx')),
      '23514', 'invalid_transition');
  end loop;
end $$;
select pg_temp.force('cx', 'accepted');
set local request.jwt.claim.sub = :'ADMIN';
select pg_temp.ok(public.change_assignment(pg_temp.k('cx'), 'cancel', 'Сеть закрыла точку') = 'cancelled',
  'админ отменяет задание куратора');
select pg_temp.ok((select count(*) from public.board_tasks(pg_temp.k('p3'))
  where id = pg_temp.k('cx')) = 0, 'отменённое не видно и админу');
reset role;

-- ─── Требования: пробелы, пустые строки, права, граничные статусы ────────────

set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select public.set_requirements(pg_temp.k('n1'),
  array['  Оплата картой  ', '', '   ', null, 'Заказать десерт']);
select pg_temp.ok(pg_temp.reqs('n1') = '{"Оплата картой", "Заказать десерт"}',
  'пробелы обрезаны, пустые и null пропущены, порядок сохранён');
select pg_temp.ok((select requirements = '{"Оплата картой", "Заказать десерт"}'
  from public.board_tasks(pg_temp.k('cur')) where id = pg_temp.k('n1')), 'доска показывает те же требования');
select public.set_requirements(pg_temp.k('n1'), '{"   ", ""}');
select pg_temp.ok(pg_temp.reqs('n1') = '{}', 'одни пробелы — требований нет');
select public.set_requirements(pg_temp.k('n1'), '{"Оплата картой"}');
-- Чужие, агент и гость не меняют, прежние требования остаются.
set local request.jwt.claim.sub = :'C2';
select pg_temp.fails(format($q$select public.set_requirements(%L, '{"x"}')$q$, pg_temp.k('n1')), '42501');
set local request.jwt.claim.sub = :'COSH';
select pg_temp.fails(format($q$select public.set_requirements(%L, '{"x"}')$q$, pg_temp.k('n1')), '42501');
set local request.jwt.claim.sub = :'A1';
select pg_temp.fails(format($q$select public.set_requirements(%L, '{"x"}')$q$, pg_temp.k('chain')), '42501');
reset role;
set local role anon;
select pg_temp.fails(format($q$select public.set_requirements(%L, '{"x"}')$q$, pg_temp.k('n1')), '42501');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = :'ADMIN';
select public.set_requirements(pg_temp.k('n1'), '{"Оплата картой", "От админа"}');
select pg_temp.ok(pg_temp.reqs('n1') = '{"Оплата картой", "От админа"}', 'админ меняет требования в плане');
set local request.jwt.claim.sub = :'C1';
select public.change_assignment(pg_temp.k('n1'), 'assign', null, :'A1');
select public.set_requirements(pg_temp.k('n1'), '{"Оплата картой"}');
select pg_temp.ok(pg_temp.reqs('n1') = '{"Оплата картой"}', 'назначено: куратор ещё меняет');
do $$
declare
  s text;
begin
  foreach s in array
    '{accepted,in_progress,declined,overdue,curator_review,admin_review,approved,returned,cancelled}'::text[] loop
    perform pg_temp.force('n1', s::public.assignment_status);
    perform pg_temp.fails(format('select public.set_requirements(%L, ''{"x"}'')', pg_temp.k('n1')), '42501');
  end loop;
end $$;
select pg_temp.force('n1', 'accepted');
set local request.jwt.claim.sub = :'ADMIN';
select pg_temp.fails(format($q$select public.set_requirements(%L, '{"x"}')$q$, pg_temp.k('n1')), '42501');
select pg_temp.ok(pg_temp.reqs('n1') = '{"Оплата картой"}', 'после отказов требования прежние');
select pg_temp.force('n1', 'cancelled');
reset role;

-- ─── Карточки: прогресс черновика, балл только у сданного, чужие не видят ─────

select pg_temp.add('prog', 'p2', 1, 1, 'in_progress');
insert into public.reports (assignment_id, questionnaire_version_id, visit_started_at,
  score_points, score_max, receipt_amount)
select id, questionnaire_version_id, now() - interval '20 days', 7, 10, 1500
from public.assignments where id = pg_temp.k('prog');
insert into public.photos (report_id, storage_path)
select r.id, 'test/board-prog-1.jpg' from public.reports r where r.assignment_id = pg_temp.k('prog');
-- Ответ вариантом, «Неприменимо» и одно примечание без ответа.
insert into public.answers (report_id, question_id, option_id, not_applicable, note)
select r.id, q.id,
  case when q.n = 1 then (select o.id from public.question_options o where o.question_id = q.id limit 1) end,
  q.n = 2, case when q.n = 3 then 'Только примечание' end
from public.reports r join public.assignments a on a.id = r.assignment_id
join lateral (
  select q.id, row_number() over (order by (q.not_applicable = 'forbidden'), q.position) as n
  from public.questions q where q.version_id = a.questionnaire_version_id
    and exists (select 1 from public.question_options o where o.question_id = q.id)
) q on q.n <= 3
where a.id = pg_temp.k('prog');

set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.ok((select answered = 2 and score_points is null and score_max is null
    and receipt_amount is null and photos is null
  from public.board_tasks(pg_temp.k('p2')) where id = pg_temp.k('prog')),
  'в работе: «неприменимо» считается ответом, примечание — нет; балл скрыт');
do $$
declare
  s text;
begin
  foreach s in array '{returned,admin_review,approved}'::text[] loop
    perform pg_temp.force('prog', s::public.assignment_status);
    perform pg_temp.ok((select score_points = 7 and score_max = 10 and receipt_amount = 1500 and photos = 1
      from public.board_tasks(pg_temp.k('p2')) where id = pg_temp.k('prog')), 'сдано (' || s || '): балл виден');
  end loop;
  foreach s in array '{overdue,accepted}'::text[] loop
    perform pg_temp.force('prog', s::public.assignment_status);
    perform pg_temp.ok((select score_points is null and receipt_amount is null and photos is null
      from public.board_tasks(pg_temp.k('p2')) where id = pg_temp.k('prog')), 'не сдано (' || s || '): балл скрыт');
  end loop;
end $$;
select pg_temp.force('prog', 'in_progress');
set local request.jwt.claim.sub = :'C2';
select pg_temp.ok(not exists (select 1 from public.board_tasks(pg_temp.k('p2')) where id = pg_temp.k('prog')),
  'второй куратор города не видит чужую карточку');
select pg_temp.ok((select array_agg(address) from public.board_tasks(pg_temp.k('cur'))) = '{"ул. Вымышленная, 5"}',
  'второй куратор видит только своё');
set local request.jwt.claim.sub = :'COSH';
select pg_temp.ok(not exists (select 1 from public.board_tasks(pg_temp.k('p2'))), 'куратор Оша не видит Бишкек');
set local request.jwt.claim.sub = :'A1';
select pg_temp.fails(format($q$select * from public.board_tasks(%L)$q$, pg_temp.k('p2')), '42501');
set local request.jwt.claim.sub = :'ADMIN';
select pg_temp.ok(exists (select 1 from public.board_tasks(pg_temp.k('p2')) where id = pg_temp.k('prog')),
  'админ видит');
reset role;
set local role anon;
select pg_temp.fails(format($q$select * from public.board_tasks(%L)$q$, pg_temp.k('cur')), '42501');
select pg_temp.fails(format($q$select * from public.board_agents(%L)$q$, pg_temp.k('n1')), '42501');
reset role;

-- ─── Агенты: загрузка без отменённых, повторный визит ────────────────────────

select pg_temp.add('target', 'cur', 1, null, 'planned');
-- Первый: chain (принято, p1) и prog (в работе, p2) — 2 текущих; в локации 1 был в p2 и p3.
select pg_temp.add('old', 'p3', 1, 1, 'approved');
select pg_temp.visit('old', now() - interval '50 days');
-- Второй: только отменённое, отказ, просроченное и сданное (задание 2 seed) — не загружен.
select pg_temp.add('a2cancel', 'p3', 2, 2, 'cancelled');
select pg_temp.add('a2decl', 'p2', 2, 2, 'declined');
select pg_temp.add('a2over', 'p1', 1, 2, 'overdue');

set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.ok((select active_tasks = 2
    and last_visit_at = now() - interval '20 days'
  from public.board_agents(pg_temp.k('target')) where id = :'A1'),
  'первый: два текущих задания, последний визит — самый поздний');
select pg_temp.ok((select active_tasks = 0 and last_visit_at is null
  from public.board_agents(pg_temp.k('target')) where id = :'A2'),
  'второй: отменённое, отказ, просрочка и сданное не загружают; здесь не был');
-- Другая локация — не повтор.
select pg_temp.ok((select last_visit_at is null from public.board_agents(pg_temp.k('chain')) where id = :'A1')
  is not false, 'визит в другую локацию не считается');
-- Отмена задания снимает загрузку.
select public.change_assignment(pg_temp.k('chain'), 'cancel', 'Закрылись');
select pg_temp.ok((select active_tasks = 1 from public.board_agents(pg_temp.k('target')) where id = :'A1'),
  'отменённое задание агента не считается');
set local request.jwt.claim.sub = :'ADMIN';
select pg_temp.ok((select array_agg(id order by id) from public.board_agents(pg_temp.k('target')))
  = array[:'A1', :'A2']::uuid[], 'админ видит агентов куратора задания');
select pg_temp.ok((select array_agg(id) from public.board_agents(pg_temp.task(3))) = array[:'A3']::uuid[],
  'для задания второго куратора — его агенты');
set local request.jwt.claim.sub = :'C2';
select pg_temp.fails(format($q$select * from public.board_agents(%L)$q$, pg_temp.k('target')), 'P0002');
set local request.jwt.claim.sub = :'COSH';
select pg_temp.fails(format($q$select * from public.board_agents(%L)$q$, pg_temp.k('target')), 'P0002');
set local request.jwt.claim.sub = :'C1';
select pg_temp.fails(format($q$select * from public.board_agents(%L)$q$, gen_random_uuid()), 'P0002');
reset role;

-- ─── Периоды доски: окно и отменённые ────────────────────────────────────────

select pg_temp.add('c2cancel', 'p1', 3, 3, 'cancelled');
set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.ok((select array_agg(id) from public.board_periods())
  = array[pg_temp.k('cur'), pg_temp.k('p1'), pg_temp.k('p2')],
  'куратор: текущий и прошлые с заданиями, новые сверху; давние за окном');
set local request.jwt.claim.sub = :'C2';
select pg_temp.ok((select array_agg(id) from public.board_periods()) = array[pg_temp.k('cur')],
  'период только с отменённым заданием не показывается');
set local request.jwt.claim.sub = :'ADMIN';
select pg_temp.ok((select array_agg(id) from public.board_periods())
  = array[pg_temp.k('cur'), pg_temp.k('p1'), pg_temp.k('p2')], 'админ: все периоды с заданиями в окне');
reset role;
set local role anon;
select pg_temp.fails($q$select * from public.board_tasks(gen_random_uuid())$q$, '42501');
reset role;

-- Давний период остаётся на доске, пока в нём есть просроченное (его ещё переназначают).
insert into bk select 'p4', (public.ensure_period(p.starts_on - 1)).id from public.periods p where p.id = pg_temp.k('p3');
select pg_temp.add('ancient', 'p4', 2, 1, 'assigned');
select public.expire_overdue_assignments();
set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.ok(pg_temp.k('p4') = any (array(select id from public.board_periods())),
  'давний период с просрочкой на доске');
select pg_temp.ok((select overdue = 1 from public.board_periods() where id = pg_temp.k('p4')),
  'число просроченных в периоде');
select pg_temp.ok((select overdue = 0 from public.board_periods() where id = pg_temp.k('cur')),
  'в текущем просроченных нет');
-- Переназначили — период не пропадает: задание ещё не закрыто.
select public.change_assignment(pg_temp.k('ancient'), 'assign', null, :'A1');
select pg_temp.ok(pg_temp.k('p4') = any (array(select id from public.board_periods())),
  'давний период виден и после переназначения просроченного');
set local request.jwt.claim.sub = :'C2';
select pg_temp.ok(not (pg_temp.k('p4') = any (array(select id from public.board_periods()))),
  'чужая давняя просрочка не видна');
set local request.jwt.claim.sub = :'C1';
select public.change_assignment(pg_temp.k('ancient'), 'cancel', 'Закрылись');
select pg_temp.ok(not (pg_temp.k('p4') = any (array(select id from public.board_periods()))),
  'после отмены давний период ушёл с доски');
reset role;

-- ─── Расхождения с решениями #69 (проверяются вместе, чтобы увидеть все) ─────

create temp table soft (label text) on commit drop;
grant insert on soft to authenticated;
create function pg_temp.soft(condition boolean, label text) returns void language sql as $$
  insert into soft select label where not coalesce(condition, false)
$$;
grant execute on function pg_temp.soft(boolean, text) to authenticated;

-- #69 п. 2: после просрочки новый агент получает 48 часов. Куратор передумал и, пока
-- агент не принял, отдал задание третьему — тот тоже должен успеть принять.
select pg_temp.add('swap', 'p2', 2, 1, 'assigned');
select pg_temp.add('dec', 'p3', 2, 1, 'assigned');
select public.expire_overdue_assignments();
set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select public.change_assignment(pg_temp.k('swap'), 'assign', null, :'A2');
select public.change_assignment(pg_temp.k('swap'), 'assign', null, :'A1');
set local request.jwt.claim.sub = :'A1';
do $$
begin
  perform public.change_assignment(pg_temp.k('swap'), 'accept');
exception when others then
  perform pg_temp.soft(false, 'смена агента после переназначения просрочки: новый агент не может принять ('
    || sqlerrm || ')');
end $$;
-- SPEC 5.5 и #69 п. 2: агент, получивший просроченное, отказался — куратор переназначает,
-- следующий агент должен успеть принять.
set local request.jwt.claim.sub = :'C1';
select public.change_assignment(pg_temp.k('dec'), 'assign', null, :'A2');
set local request.jwt.claim.sub = :'A2';
select public.change_assignment(pg_temp.k('dec'), 'decline', 'Заболел');
set local request.jwt.claim.sub = :'C1';
select public.change_assignment(pg_temp.k('dec'), 'assign', null, :'A1');
set local request.jwt.claim.sub = :'A1';
do $$
begin
  perform public.change_assignment(pg_temp.k('dec'), 'accept');
exception when others then
  perform pg_temp.soft(false, 'отказ после переназначения просрочки: следующий агент не может принять ('
    || sqlerrm || ')');
end $$;
reset role;

-- #69 п. 5: «был здесь» — агент раньше начинал отчёт по локации. Начал и просрочил.
select pg_temp.visit('a2over', now() - interval '10 days');
set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.soft((select last_visit_at is not null from public.board_agents(pg_temp.k('target'))
  where id = :'A2'), 'начатый и просроченный визит не считается «был здесь»');
reset role;

-- Отключённый агент в выборе не показывается и не назначается (в конце: отключение снимает
-- агента с его заданий).
reset role;
-- Отключить можно, только когда у агента нет сданного на проверке и начатого отчёта.
update public.assignments set status = 'approved' where id = pg_temp.task(2);
update public.assignments set status = 'cancelled', reason = 'Тест' where id in (pg_temp.k('a2over'), pg_temp.k('a2decl'));
update public.profiles set status = 'deactivated' where id = :'A2';
set local role authenticated;
set local request.jwt.claim.sub = :'C1';
select pg_temp.ok((select array_agg(id) from public.board_agents(pg_temp.k('target'))) = array[:'A1']::uuid[],
  'отключённого нет в списке');
select pg_temp.fails(format($q$select public.change_assignment(%L, 'assign', null, %L)$q$,
  pg_temp.k('target'), :'A2'), '23514');
reset role;
update public.profiles set status = 'active' where id = :'A2';

select pg_temp.ok(not exists (select 1 from soft),
  'расхождения: ' || (select string_agg(label, '; ') from soft));

rollback;

\echo board tests: ok
