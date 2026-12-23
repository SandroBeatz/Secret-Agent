-- Жизненный цикл задания и журнал (#16). На базе с seed.sql, всё откатывается.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/lifecycle.test.sql
--
-- Из seed.sql: админ 10…01; куратор Бишкек 20…01 (агенты 30…01, 30…02), куратор Бишкек
-- второй 20…02 (агент 30…03), куратор Ош 20…03 (агент 30…04). Задания текущего периода:
-- лок. 1 — агент 01 assigned; лок. 2 — planned; лок. 3 — агент 03 accepted; лок. 4 — агент 04 assigned.

begin;

-- Сдача отчёта идёт через сервер (#23); здесь проверяем сами переходы, поэтому
-- отмечаем, что проверка сервера пройдена.
select set_config('app.submit_checked', 'on', true);

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

-- Вызов падает с кодом state (и hint, если задан).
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
      raise exception 'Ожидалось % %, получено % % («%»): %', state, code, sqlstate, got_hint, sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидалась ошибка %, но вызов прошёл: %', state, statement;
end $$;

create function pg_temp.task(n int) returns uuid language sql as $$
  select id from public.assignments
  where location_id = ('10c00000-0000-0000-0000-00000000000' || n)::uuid and status <> 'cancelled'
$$;

create function pg_temp.status(n int) returns text language sql security definer as $$
  select status::text from public.assignments
  where location_id = ('10c00000-0000-0000-0000-00000000000' || n)::uuid
  order by created_at desc limit 1
$$;

create function pg_temp.as_user(id text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', id, true);
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text, text),
  pg_temp.task(int), pg_temp.status(int), pg_temp.as_user(text) to authenticated, service_role, anon;

create temp table t as select
  pg_temp.task(1) as t1, pg_temp.task(2) as t2, pg_temp.task(3) as t3, pg_temp.task(4) as t4;
grant select on t to authenticated, service_role;

-- Отчёт по заданию 3 (агент его заполняет, #23).
insert into public.reports (assignment_id, questionnaire_version_id)
select t3, questionnaire_version_id from t join public.assignments a on a.id = t3;

-- ─── Матрица: каждое действие × каждая роль × каждый статус ──────────────────
-- Задание 1 (куратор 20…01, агент 30…01) ставится в нужный статус, от имени роли
-- выполняется действие, и всё откатывается. С отчётом, с комментарием, дедлайн впереди.
-- Ожидание — по таблице переходов (SPEC, разделы 5 и 6; роли — из задачи #16):
-- чужая роль получает 42501, своя роль из неподходящего статуса — invalid_transition.

create function pg_temp.attempt(task uuid, st text, actor uuid, act text) returns text
language plpgsql as $$
declare
  outcome text;
  h text;
begin
  begin
    update public.assignments set
      status = st::public.assignment_status,
      agent_id = case when st = 'planned' then null else '30000000-0000-0000-0000-000000000001'::uuid end,
      reason = case when st in ('declined', 'cancelled') then 'причина' end
    where id = task;
    insert into public.reports (assignment_id, questionnaire_version_id)
    select id, questionnaire_version_id from public.assignments where id = task;
    perform set_config('request.jwt.claim.sub', actor::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      outcome := public.change_assignment(task, act, 'причина', '30000000-0000-0000-0000-000000000002')::text;
    exception when others then
      get stacked diagnostics h = pg_exception_hint;
      outcome := sqlstate || coalesce(' ' || nullif(h, ''), '');
    end;
    raise exception using errcode = 'TZ001', message = outcome;
  exception when sqlstate 'TZ001' then
    return sqlerrm;
  end;
end $$;

create temp table matrix_rules (act text, from_statuses text[], roles text[], target text);
insert into matrix_rules values
  -- Просроченное тоже переназначают (#18).
  ('assign', '{planned,assigned,accepted,declined,overdue}', '{admin,curator}', 'assigned'),
  ('unassign', '{assigned,accepted,declined}', '{admin,curator}', 'planned'),
  ('accept', '{assigned}', '{agent}', 'accepted'),
  ('decline', '{assigned,accepted}', '{agent}', 'declined'),
  ('start', '{accepted}', '{agent}', 'in_progress'),
  ('submit', '{in_progress,returned}', '{agent}', 'curator_review'),
  ('curator_approve', '{curator_review}', '{admin,curator}', 'admin_review'),
  ('curator_return', '{curator_review}', '{admin,curator}', 'returned'),
  ('admin_approve', '{admin_review}', '{admin}', 'approved'),
  ('admin_return', '{admin_review}', '{admin}', 'curator_review'),
  -- Отчёт уже начат — агент продолжает работу.
  ('reopen', '{overdue}', '{admin,curator}', 'in_progress'),
  -- Сданный отчёт (на проверке, на доработке) не отменяется: куратор должен его видеть.
  -- Отменяет и куратор задания (#18).
  ('cancel', '{planned,assigned,accepted,in_progress,declined,overdue}', '{admin,curator}', 'cancelled');

create temp table matrix_actors (label text, id uuid);
insert into matrix_actors values
  ('admin', '10000000-0000-0000-0000-000000000001'),
  ('curator', '20000000-0000-0000-0000-000000000001'),
  ('curator_same_city', '20000000-0000-0000-0000-000000000002'),
  ('curator_other_city', '20000000-0000-0000-0000-000000000003'),
  ('agent', '30000000-0000-0000-0000-000000000001'),
  ('agent_same_curator', '30000000-0000-0000-0000-000000000002'),
  ('agent_other_curator', '30000000-0000-0000-0000-000000000003'),
  ('agent_other_city', '30000000-0000-0000-0000-000000000004');

create temp table matrix as
select s.st, a.label, r.act,
  case
    -- У задания в плане агента нет: «свой агент» — никто.
    when not (a.label = any (r.roles)) or (a.label = 'agent' and s.st = 'planned') then '42501'
    when not (s.st = any (r.from_statuses)) then '23514 invalid_transition'
    else r.target
  end as expected,
  pg_temp.attempt((select t1 from t), s.st, a.id, r.act) as got
from (select unnest(enum_range(null::public.assignment_status))::text as st) s
cross join matrix_actors a
cross join matrix_rules r;

select pg_temp.ok((select count(*) from matrix) = 11 * 8 * 12, 'матрица перебрала все сочетания');
-- Расхождения матрицы проверяются в конце файла, чтобы не заслонять остальные проверки.
select pg_temp.ok((select count(*) from matrix where expected = got and expected !~ '^[0-9]') = 42,
  'все 42 разрешённых сочетания статус × действие × роль прошли');
select pg_temp.ok(pg_temp.status(1) = 'assigned', 'матрица ничего не оставила после себя');
select pg_temp.ok(not exists (select 1 from public.reports where assignment_id = (select t1 from t)),
  'и отчёта по заданию 1 нет');

set local role authenticated;

-- ─── Полный путь: назначение → принятие → работа → проверка → принят ────────────

select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'assign')$q$, '23514', 'agent_required');
select pg_temp.ok(public.change_assignment((select t2 from t), 'assign', null,
  '30000000-0000-0000-0000-000000000002') = 'assigned', 'куратор назначил агента');
select pg_temp.ok(public.change_assignment((select t2 from t), 'unassign') = 'planned', 'и снял назначение');
select pg_temp.ok((select agent_id is null from public.assignments where id = (select t2 from t)), 'агент снят');

-- Агент 03 (куратор 20…02) уже принял задание 3: начинает и сдаёт.
select pg_temp.as_user('30000000-0000-0000-0000-000000000003');
select pg_temp.fails($q$select public.change_assignment((select t3 from t), 'submit')$q$, '23514', 'invalid_transition');
select pg_temp.ok(public.change_assignment((select t3 from t), 'start') = 'in_progress', 'агент начал визит');
select pg_temp.ok(public.change_assignment((select t3 from t), 'submit') = 'curator_review', 'агент сдал отчёт');
select pg_temp.ok((select submitted_at is not null from public.reports where assignment_id = (select t3 from t)),
  'время сдачи записано');

-- Чужой куратор не проверяет.
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t3 from t), 'curator_approve')$q$, '42501');

-- Свой куратор возвращает с комментарием, агент дорабатывает и сдаёт снова.
select pg_temp.as_user('20000000-0000-0000-0000-000000000002');
select pg_temp.fails($q$select public.change_assignment((select t3 from t), 'curator_return', '  ')$q$, '23514', 'comment_required');
select pg_temp.ok(public.change_assignment((select t3 from t), 'curator_return', 'Нет фото чека') = 'returned',
  'куратор вернул агенту');
select pg_temp.as_user('30000000-0000-0000-0000-000000000003');
select pg_temp.ok(public.change_assignment((select t3 from t), 'submit') = 'curator_review', 'агент сдал доработку');
select pg_temp.as_user('20000000-0000-0000-0000-000000000002');
select pg_temp.ok(public.change_assignment((select t3 from t), 'curator_approve') = 'admin_review', 'куратор принял');
select pg_temp.fails($q$select public.change_assignment((select t3 from t), 'admin_approve')$q$, '42501');

-- Админ возвращает куратору, куратор снова передаёт, админ принимает.
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t3 from t), 'admin_return')$q$, '23514', 'comment_required');
select pg_temp.ok(public.change_assignment((select t3 from t), 'admin_return', 'Уточните балл за подачу') = 'curator_review',
  'админ вернул куратору');
select pg_temp.as_user('20000000-0000-0000-0000-000000000002');
select pg_temp.ok(public.change_assignment((select t3 from t), 'curator_approve') = 'admin_review', 'куратор передал снова');
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
select pg_temp.ok(public.change_assignment((select t3 from t), 'admin_approve') = 'approved', 'админ принял');
select pg_temp.fails($q$select public.change_assignment((select t3 from t), 'cancel', 'поздно')$q$, '23514', 'invalid_transition');
select pg_temp.fails($q$select public.change_assignment((select t3 from t), 'curator_return', 'x')$q$, '23514', 'invalid_transition');

-- ─── Отказ агента и переназначение ────────────────────────────────────────────

select pg_temp.as_user('30000000-0000-0000-0000-000000000002');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'accept')$q$, '42501');
select pg_temp.as_user('30000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'start')$q$, '23514', 'invalid_transition');
select pg_temp.ok(public.change_assignment((select t1 from t), 'accept') = 'accepted', 'агент принял');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'decline')$q$, '23514', 'comment_required');
select pg_temp.ok(public.change_assignment((select t1 from t), 'decline', 'Заболел') = 'declined', 'агент отказался');
select pg_temp.ok((select reason from public.assignments where id = (select t1 from t)) = 'Заболел', 'причина отказа сохранена');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'accept')$q$, '23514', 'invalid_transition');
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'assign', null, '30000000-0000-0000-0000-000000000003')$q$, '23514');
select pg_temp.ok(public.change_assignment((select t1 from t), 'assign', null,
  '30000000-0000-0000-0000-000000000002') = 'assigned', 'куратор переназначил на другого агента');
select pg_temp.ok((select reason is null from public.assignments where id = (select t1 from t)), 'причина отказа очищена');

-- Агент другого куратора и куратор другого города не трогают задание.
select pg_temp.as_user('20000000-0000-0000-0000-000000000003');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'unassign')$q$, '42501');
select pg_temp.as_user('30000000-0000-0000-0000-000000000004');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'accept')$q$, '42501');

-- Отмена — админ или куратор задания (#18), с причиной. Куратор другого города — нет.
select pg_temp.as_user('20000000-0000-0000-0000-000000000003');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'cancel', 'Закрылись')$q$, '42501');
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'cancel')$q$, '23514', 'comment_required');
select pg_temp.ok(public.change_assignment((select t1 from t), 'cancel', 'Заведение на ремонте') = 'cancelled', 'админ отменил');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'assign', null, '30000000-0000-0000-0000-000000000001')$q$, '23514', 'invalid_transition');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'fly')$q$, '22023');

-- ─── Повтор запроса при плохой связи ──────────────────────────────────────────

select pg_temp.as_user('30000000-0000-0000-0000-000000000004');
select public.change_assignment((select t4 from t), 'accept', null, null, 'aaaaaaaa-0000-0000-0000-000000000001');
select pg_temp.ok(public.change_assignment((select t4 from t), 'accept', null, null,
  'aaaaaaaa-0000-0000-0000-000000000001') = 'accepted', 'повтор того же запроса — без ошибки');
reset role;
select pg_temp.ok((select count(*) from public.audit_log where entity_id = (select t4 from t)
  and action = 'status_changed') = 1, 'повтор не создал вторую запись в журнале');
set local role authenticated;

-- ─── Просрочка и сдача с опозданием ───────────────────────────────────────────

reset role;
update public.periods set deadline = now() - interval '1 minute'
where id = (select period_id from public.assignments where id = (select t4 from t));
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000004');
select pg_temp.fails($q$select public.change_assignment((select t4 from t), 'start')$q$, '23514', 'deadline_passed');
reset role;
select pg_temp.fails($q$set local role authenticated; select public.expire_overdue_assignments()$q$, '42501');
reset role;
set local role service_role;
select pg_temp.ok(public.expire_overdue_assignments() >= 1, 'просрочка проставлена');
reset role;
select pg_temp.ok(pg_temp.status(4) = 'overdue', 'задание 4 просрочено');
select pg_temp.ok(pg_temp.status(3) = 'approved', 'принятое не просрочивается');
select pg_temp.ok((select comment from public.audit_log where entity_id = (select t4 from t)
  and to_value = 'overdue') = 'Срок сдачи прошёл', 'в журнале причина просрочки');

set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000004');
select pg_temp.fails($q$select public.change_assignment((select t4 from t), 'reopen')$q$, '42501');
select pg_temp.as_user('20000000-0000-0000-0000-000000000003');
select pg_temp.ok(public.change_assignment((select t4 from t), 'reopen', 'Дал два дня') = 'accepted',
  'куратор разрешил сдать с опозданием (отчёта ещё нет — снова «принято»)');
select pg_temp.as_user('30000000-0000-0000-0000-000000000004');
select pg_temp.ok(public.change_assignment((select t4 from t), 'start') = 'in_progress', 'после разрешения можно начать');
reset role;
set local role service_role;
select public.expire_overdue_assignments();
reset role;
select pg_temp.ok(pg_temp.status(4) = 'in_progress', 'разрешённое опоздание не просрочивается снова');

-- ─── Журнал ───────────────────────────────────────────────────────────────────

select pg_temp.ok((select count(*) from public.audit_log where entity_id = (select t3 from t)
  and action = 'status_changed') = 8, 'все 8 переходов задания 3 в журнале');
select pg_temp.ok((select actor_id from public.audit_log where entity_id = (select t3 from t)
  and to_value = 'returned') = '20000000-0000-0000-0000-000000000002', 'в журнале кто вернул');
select pg_temp.ok((select comment from public.audit_log where entity_id = (select t3 from t)
  and to_value = 'returned') = 'Нет фото чека', 'и с каким комментарием');
select pg_temp.ok((select count(*) from public.audit_log where entity_id = (select t1 from t)
  and action = 'agent_changed') = 1, 'смена агента в журнале');
select pg_temp.fails($q$update public.audit_log set comment = 'x'$q$, '23514');

-- Баллы и выплата тоже пишутся в журнал.
update public.reports set score_points = 80, score_max = 100 where assignment_id = (select t3 from t);
select pg_temp.ok((select to_value from public.audit_log where action = 'score_changed'
  and entity_id = (select id from public.reports where assignment_id = (select t3 from t))) = '80/100',
  'смена баллов в журнале');

-- Журнал читает админ, куратор — нет; писать в него напрямую нельзя.
set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.ok((select count(*) from public.audit_log) = 0, 'куратор журнал не видит');
select pg_temp.fails($q$insert into public.audit_log (entity, entity_id, action) values ('x', gen_random_uuid(), 'x')$q$, '42501');
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
select pg_temp.ok((select count(*) from public.audit_log) > 0, 'админ видит журнал');
-- Прямой update статуса у клиента закрыт.
select pg_temp.fails($q$update public.assignments set status = 'approved'$q$, '42501');

reset role;
set local role anon;
select pg_temp.fails($q$select public.change_assignment(gen_random_uuid(), 'accept')$q$, '42501');

reset role;

-- ─── Повтор запроса: назначение, другой агент, двойное нажатие ───────────────

reset role;
update public.periods set deadline = now() + interval '7 days'
where id = (select period_id from public.assignments where id = (select t2 from t));
-- Новое задание на локацию 1 (старое отменено): в журнале — «создано» и кто создал.
set local role authenticated;
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
insert into public.assignments (period_id, location_id)
select period_id, location_id from public.assignments where id = (select t1 from t);
reset role;
alter table t add column t5 uuid;
update t set t5 = (select id from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000001' and status = 'planned');
select pg_temp.ok((select actor_id = '10000000-0000-0000-0000-000000000001' and to_value = 'planned'
  from public.audit_log where entity_id = (select t5 from t) and action = 'created'),
  'создание задания в журнале с автором');

set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.ok(public.change_assignment((select t2 from t), 'assign', null,
  '30000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001') = 'assigned', 'назначение с id запроса');
-- Повтор того же запроса с другим агентом (ответ потерялся, клиент шлёт то же самое).
select pg_temp.ok(public.change_assignment((select t2 from t), 'assign', null,
  '30000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001') = 'assigned', 'повтор назначения без ошибки');
-- Тот же id запроса на другом задании — это другой запрос, он выполняется.
select pg_temp.ok(public.change_assignment((select t5 from t), 'assign', null,
  '30000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001') = 'assigned',
  'тот же id запроса на другом задании выполняется');
reset role;
select pg_temp.ok((select count(*) from public.audit_log where entity_id = (select t2 from t)
  and request_id = 'bbbbbbbb-0000-0000-0000-000000000001') = 2,
  'повтор назначения: в журнале одна смена статуса и одна смена агента');
select pg_temp.ok((select count(*) from public.audit_log where entity_id = (select t5 from t)
  and action = 'agent_changed') = 1, 'назначение другого задания в журнале');

-- Двойное нажатие без id запроса: второй вызов отклоняется, запись одна.
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000002');
select pg_temp.ok(public.change_assignment((select t2 from t), 'accept') = 'accepted', 'агент принял');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'accept')$q$, '23514', 'invalid_transition');
-- Отказ с причиной, повтор с тем же id: причина та же, запись одна.
select pg_temp.ok(public.change_assignment((select t2 from t), 'decline', 'Не успеваю', null,
  'bbbbbbbb-0000-0000-0000-000000000002') = 'declined', 'отказ с id запроса');
select pg_temp.ok(public.change_assignment((select t2 from t), 'decline', 'Не успеваю', null,
  'bbbbbbbb-0000-0000-0000-000000000002') = 'declined', 'повтор отказа без ошибки');
reset role;
select pg_temp.ok((select count(*) from public.audit_log where entity_id = (select t2 from t)
  and to_value = 'accepted') = 1, 'двойное нажатие: «принято» в журнале один раз');
select pg_temp.ok((select count(*) from public.audit_log where entity_id = (select t2 from t)
  and to_value = 'declined') = 1, 'повтор отказа: «отказ» в журнале один раз');
select pg_temp.ok((select comment from public.audit_log where entity_id = (select t2 from t)
  and to_value = 'declined') = 'Не успеваю', 'причина отказа в журнале');

-- Неудачный переход в журнал не попадает.
create temp table log_before as select count(*) as n from public.audit_log;
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000002');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'start')$q$, '23514', 'invalid_transition');
select pg_temp.as_user('20000000-0000-0000-0000-000000000003');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'unassign')$q$, '42501');
reset role;
select pg_temp.ok((select count(*) from public.audit_log) = (select n from log_before), 'отклонённые вызовы журнал не меняют');

-- ─── Права: отключённые, чужие, несуществующее задание ────────────────────────

set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000002');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'assign', null, '30000000-0000-0000-0000-000000000002')$q$, '42501');
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
-- Админ назначает только агента куратора задания.
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'assign', null, '30000000-0000-0000-0000-000000000004')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(gen_random_uuid(), 'cancel', 'x')$q$, 'P0002');
reset role;
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'assign', null, '30000000-0000-0000-0000-000000000002')$q$, '42501');
reset role;
update public.profiles set status = 'active' where id = '20000000-0000-0000-0000-000000000001';
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t5 from t), 'accept')$q$, '42501');
reset role;
-- Отключение агента вернуло его назначенное задание в план (#11).
select pg_temp.ok((select status = 'planned' and agent_id is null from public.assignments
  where id = (select t5 from t)), 'отключение агента вернуло задание в план');
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000001';
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000001'
where id = (select t5 from t);

-- ─── Просрочка по статусам и граница дедлайна ────────────────────────────────
-- Задание 5 ставится в статус, дедлайн периода сдвигается, запускается задача
-- просрочки; всё откатывается. SPEC, раздел 6: «дедлайн прошёл, отчёт не сдан».

create function pg_temp.after_expiry(st text, deadline timestamptz) returns text
language plpgsql as $$
declare
  task uuid := (select t5 from t);
  outcome text;
begin
  begin
    update public.assignments set
      status = st::public.assignment_status,
      agent_id = case when st = 'planned' then null else '30000000-0000-0000-0000-000000000001'::uuid end,
      reason = case when st in ('declined', 'cancelled') then 'причина' end
    where id = task;
    update public.periods p set deadline = after_expiry.deadline
    from public.assignments a where a.id = task and p.id = a.period_id;
    perform set_config('role', 'service_role', true);
    perform public.expire_overdue_assignments();
    perform set_config('role', 'postgres', true);
    outcome := (select status::text from public.assignments where id = task);
    raise exception using errcode = 'TZ001', message = outcome;
  exception when sqlstate 'TZ001' then
    return sqlerrm;
  end;
end $$;

select pg_temp.ok(
  (select string_agg(st || '→' || pg_temp.after_expiry(st, now() - interval '1 second'), ' ' order by st)
   from unnest(enum_range(null::public.assignment_status)) as st0, lateral (select st0::text as st) x)
  = (select string_agg(st || '→' || case when st in ('assigned', 'accepted', 'in_progress') then 'overdue' else st end,
       ' ' order by st)
     from unnest(enum_range(null::public.assignment_status)) as st0, lateral (select st0::text as st) x),
  'просрочиваются только назначенные, принятые и начатые; сданные, возвращённые, отказы и план — нет');
select pg_temp.ok(pg_temp.after_expiry('assigned', now()) = 'assigned', 'ровно в дедлайн ещё не просрочено');
select pg_temp.ok(pg_temp.after_expiry('assigned', now() - interval '1 millisecond') = 'overdue',
  'через миллисекунду после дедлайна — просрочено');
select pg_temp.ok(pg_temp.after_expiry('in_progress', now() + interval '1 hour') = 'in_progress',
  'до дедлайна не просрочено');

-- После дедлайна, но до запуска задачи просрочки агент не принимает, не начинает и не сдаёт;
-- отказаться может; доработку после возврата сдаёт.
update public.periods set deadline = now() - interval '1 minute'
where id = (select period_id from public.assignments where id = (select t5 from t));
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t5 from t), 'accept')$q$, '23514', 'deadline_passed');
reset role;
update public.assignments set status = 'in_progress' where id = (select t5 from t);
insert into public.reports (assignment_id, questionnaire_version_id)
select id, questionnaire_version_id from public.assignments where id = (select t5 from t);
set local role authenticated;
select pg_temp.fails($q$select public.change_assignment((select t5 from t), 'submit')$q$, '23514', 'deadline_passed');
reset role;
update public.assignments set status = 'returned' where id = (select t5 from t);
set local role authenticated;
select pg_temp.ok(public.change_assignment((select t5 from t), 'submit') = 'curator_review',
  'доработку после возврата можно сдать и после дедлайна');
reset role;
update public.assignments set status = 'accepted' where id = (select t5 from t);
set local role authenticated;
select pg_temp.ok(public.change_assignment((select t5 from t), 'decline', 'Не успел') = 'declined',
  'отказаться после дедлайна можно');

-- Переназначение после дедлайна (#18): новый агент получает свои 48 часов, а не чужое
-- разрешение и не уже прошедший дедлайн, иначе не сможет принять задание.
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.ok(public.change_assignment((select t5 from t), 'assign', null,
  '30000000-0000-0000-0000-000000000001') = 'assigned', 'назначили снова');
reset role;
select pg_temp.ok((select late_until between now() + interval '47 hours' and now() + interval '49 hours'
  from public.assignments where id = (select t5 from t)), 'новый агент после дедлайна получил 48 часов');
-- Эти 48 часов прошли.
update public.assignments set late_until = now() - interval '1 minute' where id = (select t5 from t);
-- Задача по расписанию идёт без пользователя.
select set_config('request.jwt.claim.sub', '', true);
set local role service_role;
select pg_temp.ok(public.expire_overdue_assignments() >= 1, 'задача просрочки отработала');
reset role;
select pg_temp.ok((select status from public.assignments where id = (select t5 from t)) = 'overdue', 'задание 5 просрочено');
select pg_temp.ok((select actor_id is null and from_value = 'assigned' and created_at is not null
  from public.audit_log where entity_id = (select t5 from t) and to_value = 'overdue'),
  'просрочку в журнале ставит система: без автора');
set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000002');
select pg_temp.fails($q$select public.change_assignment((select t5 from t), 'reopen')$q$, '42501');
select pg_temp.as_user('30000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t5 from t), 'accept')$q$, '23514', 'invalid_transition');
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
-- Агент так и не принял задание: «Разрешить сдать» возвращает «Назначено», а не «Принято».
select pg_temp.ok(public.change_assignment((select t5 from t), 'reopen', 'Разрешаю до пятницы') = 'assigned',
  'админ разрешил сдать с опозданием: задание вернулось в статус до просрочки');
select pg_temp.fails($q$select public.change_assignment((select t5 from t), 'reopen')$q$, '23514', 'invalid_transition');
reset role;
select pg_temp.ok((select late_until between now() + interval '47 hours' and now() + interval '49 hours'
  and overdue_from is null from public.assignments where id = (select t5 from t)),
  'новый срок — 48 часов, а не навсегда');
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000001');
select pg_temp.ok(public.change_assignment((select t5 from t), 'accept') = 'accepted', 'агент принял после дедлайна');
select pg_temp.ok(public.change_assignment((select t5 from t), 'start') = 'in_progress', 'и начал визит');
reset role;
insert into public.reports (assignment_id, questionnaire_version_id)
select id, questionnaire_version_id from public.assignments where id = (select t5 from t);
set local role authenticated;
select pg_temp.ok(public.change_assignment((select t5 from t), 'submit') = 'curator_review', 'и агент сдал после дедлайна');
reset role;
-- Новый срок тоже кончается: задание снова просрочивается.
update public.assignments set status = 'in_progress', late_until = now() - interval '1 minute'
where id = (select t5 from t);
select set_config('request.jwt.claim.sub', '', true);
set local role service_role;
select public.expire_overdue_assignments();
reset role;
select pg_temp.ok((select status = 'overdue' and overdue_from = 'in_progress' from public.assignments
  where id = (select t5 from t)), 'после нового срока задание снова просрочено, прежний статус запомнен');
set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select pg_temp.ok(public.change_assignment((select t5 from t), 'reopen') = 'in_progress',
  'отчёт начат — после разрешения задание «в работе»');
reset role;
select pg_temp.ok((select comment from public.audit_log where entity_id = (select t5 from t)
  and from_value = 'overdue' order by id limit 1) = 'Разрешаю до пятницы', 'разрешение на опоздание в журнале с комментарием');

-- Разрешение на опоздание не переходит к новому агенту: тот получает свои 48 часов (#18).
update public.assignments set status = 'accepted', late_until = now() + interval '1 day' where id = (select t5 from t);
set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select public.change_assignment((select t5 from t), 'assign', null, '30000000-0000-0000-0000-000000000002');
reset role;
select pg_temp.ok((select late_until > now() + interval '47 hours' from public.assignments
  where id = (select t5 from t)), 'новый агент — свой срок 48 часов, не прежний');
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000002');
select pg_temp.ok(public.change_assignment((select t5 from t), 'accept') = 'accepted', 'новый агент принял');
-- Отказался — следующий агент тоже может принять (раньше получал прошедший дедлайн).
select public.change_assignment((select t5 from t), 'decline', 'Не могу');
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select public.change_assignment((select t5 from t), 'assign', null, '30000000-0000-0000-0000-000000000001');
select pg_temp.as_user('30000000-0000-0000-0000-000000000001');
select pg_temp.ok(public.change_assignment((select t5 from t), 'accept') = 'accepted',
  'после отказа следующий агент принимает после дедлайна');
reset role;

-- ─── Журнал выплат ────────────────────────────────────────────────────────────

-- Сумма выплаты считается из чека и лимита (раздел 7): чек 1 200 при лимите 1 500.
update public.reports set receipt_amount = 1200 where assignment_id = (select t3 from t);
insert into public.payouts (assignment_id, agent_id, amount)
values ((select t3 from t), '30000000-0000-0000-0000-000000000003', 0);
update public.payouts set status = 'sent', sent_at = now() where assignment_id = (select t3 from t);
-- Чек исправили — сумма пересчитывается.
update public.reports set receipt_amount = 1000 where assignment_id = (select t3 from t);
update public.payouts set amount = 0 where assignment_id = (select t3 from t);
select pg_temp.ok((select string_agg(action || ':' || coalesce(from_value, '') || '→' || to_value, ' ' order by id)
  from public.audit_log where entity = 'payout'
    and entity_id = (select id from public.payouts where assignment_id = (select t3 from t)))
  = 'created:→1200 status_changed:pending→sent amount_changed:1200→1000',
  'выплата: создание, смена статуса и суммы в журнале');

-- Журнал не видят агент и второй куратор; удалить запись нельзя даже владельцу базы.
set local role authenticated;
select pg_temp.as_user('30000000-0000-0000-0000-000000000003');
select pg_temp.ok((select count(*) from public.audit_log) = 0, 'агент журнал не видит');
select pg_temp.as_user('20000000-0000-0000-0000-000000000002');
select pg_temp.ok((select count(*) from public.audit_log) = 0, 'второй куратор журнал не видит');
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$insert into public.audit_log (entity, entity_id, action) values ('x', gen_random_uuid(), 'x')$q$, '42501');
reset role;
select pg_temp.fails($q$delete from public.audit_log$q$, '23514');

-- ─── Найденные ошибки (проверяются в конце, чтобы не заслонять остальное) ─────

create temp table failures (label text);
grant insert on failures to authenticated;

-- Переназначение после того, как прежний агент начал отчёт: новый агент не должен
-- видеть чужой отчёт (SPEC, раздел 11: «агент физически не может запросить чужой отчёт»).
update public.assignments set status = 'planned', agent_id = null, reason = null where id = (select t2 from t);
update public.periods set deadline = now() + interval '7 days'
where id = (select period_id from public.assignments where id = (select t2 from t));
set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select public.change_assignment((select t2 from t), 'assign', null, '30000000-0000-0000-0000-000000000001');
select pg_temp.as_user('30000000-0000-0000-0000-000000000001');
select public.change_assignment((select t2 from t), 'accept');
insert into public.reports (assignment_id, review) values ((select t2 from t), 'Отзыв первого агента');
select public.change_assignment((select t2 from t), 'decline', 'Заболел');
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select public.change_assignment((select t2 from t), 'assign', null, '30000000-0000-0000-0000-000000000002');
select pg_temp.as_user('30000000-0000-0000-0000-000000000002');
insert into failures select 'новый агент после переназначения видит отчёт прежнего агента'
where exists (select 1 from public.reports where assignment_id = (select t2 from t));
reset role;

-- Черновик удалён и для владельца базы: ответы и фото прежнего агента не висят в задании.
select pg_temp.ok(not exists (select 1 from public.reports where assignment_id = (select t2 from t)),
  'черновик прежнего агента удалён при отказе');

-- Комментарий возврата хранится в задании: его видит агент (а журнал — нет).
update public.assignments set status = 'curator_review' where id = (select t2 from t);
insert into public.reports (assignment_id, questionnaire_version_id)
select id, questionnaire_version_id from public.assignments where id = (select t2 from t);
set local role authenticated;
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
select public.change_assignment((select t2 from t), 'curator_return', 'Нет фото чека', null,
  'aaaaaaaa-0000-0000-0000-000000000016');
select pg_temp.as_user('30000000-0000-0000-0000-000000000002');
select pg_temp.ok((select return_comment from public.assignments where id = (select t2 from t)) = 'Нет фото чека',
  'агент видит, почему отчёт вернули');
-- Сданный отчёт админ не отменяет: куратор должен его видеть.
select pg_temp.as_user('10000000-0000-0000-0000-000000000001');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'cancel', 'Ошибка плана')$q$,
  '23514', 'invalid_transition');
-- Чужой id запроса не даёт ни статуса, ни права: проверка повтора — только для автора.
select pg_temp.as_user('30000000-0000-0000-0000-000000000004');
select pg_temp.fails($q$select public.change_assignment((select t2 from t), 'submit', null, null,
  'aaaaaaaa-0000-0000-0000-000000000016')$q$, '42501');
reset role;

-- Матрица переходов.
insert into failures
select format('матрица %s/%s/%s: ждали %s, получили %s', st, label, act, expected, got)
from matrix where expected is distinct from got;

do $$
declare
  bad text;
begin
  select string_agg(label, E'\n') into bad from failures;
  if bad is not null then
    raise exception E'Найдены ошибки:\n%', bad;
  end if;
end $$;

rollback;

\echo lifecycle tests: ok
