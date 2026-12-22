-- Жизненный цикл задания и журнал (#16). На базе с seed.sql, всё откатывается.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/lifecycle.test.sql
--
-- Из seed.sql: админ 10…01; куратор Бишкек 20…01 (агенты 30…01, 30…02), куратор Бишкек
-- второй 20…02 (агент 30…03), куратор Ош 20…03 (агент 30…04). Задания текущего периода:
-- лок. 1 — агент 01 assigned; лок. 2 — planned; лок. 3 — агент 03 accepted; лок. 4 — агент 04 assigned.

begin;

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

-- Отмена — только админ и с причиной.
select pg_temp.as_user('20000000-0000-0000-0000-000000000001');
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
rollback;

\echo lifecycle tests: ok
