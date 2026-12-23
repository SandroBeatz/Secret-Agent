-- Задания агента (#19): список, карточка, права.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/agent_tasks.test.sql (на базе с seed.sql, всё откатывается)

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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to anon, authenticated;

-- Задания seed: 1 — агент 30…01 «назначено», 3 — агент 30…03 «принято».
create temp table t on commit drop as
select
  (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001') as t1,
  (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000002') as t2,
  (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003') as t3;
grant select on t to authenticated, anon;

insert into public.assignment_requirements (assignment_id, text, position)
values ((select t1 from t), 'Оплатить картой', 1), ((select t1 from t), 'Горячее + десерт', 0);

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';

select pg_temp.ok((select count(*) from public.agent_tasks()) = 1, 'агент видит только своё задание');
select pg_temp.ok((select status = 'assigned' and requirements = '{"Горячее + десерт", "Оплатить картой"}'
    and questions > 0 and answered = 0 and curator_name is not null and deadline is not null
  from public.agent_tasks()), 'карточка: статус, требования по порядку, вопросы, куратор, срок');
select pg_temp.ok((select count(*) from public.agent_tasks((select t1 from t))) = 1, 'одно задание по id');
select pg_temp.ok((select count(*) from public.agent_tasks((select t3 from t))) = 0, 'чужое задание по id — пусто');

-- Принятие и отказ.
select pg_temp.ok(public.change_assignment((select t1 from t), 'accept') = 'accepted', 'агент принял');
select pg_temp.ok((select status = 'accepted' from public.agent_tasks()), 'принятое в списке');
select pg_temp.ok(public.change_assignment((select t1 from t), 'decline', 'Заболел: температура') = 'declined',
  'агент отказался с причиной');
select pg_temp.ok((select count(*) from public.agent_tasks()) = 0, 'после отказа задания нет в списке');
reset role;
select pg_temp.ok((select reason = 'Заболел: температура' from public.assignments where id = (select t1 from t)),
  'причина отказа сохранена для куратора');

-- Просроченное и продление: срок агента — продление.
update public.assignments set status = 'overdue', agent_id = '30000000-0000-0000-0000-000000000001',
  overdue_from = 'assigned', reason = null where id = (select t1 from t);
update public.assignments set late_until = now() + interval '48 hours' where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'overdue' and deadline > now() + interval '47 hours' from public.agent_tasks()),
  'просроченное видно, срок — продление');
reset role;

-- Принятое админом и отменённое не показываются.
update public.assignments set status = 'approved', late_until = null where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.agent_tasks()) = 0, 'принятое админом ушло из списка');
reset role;

-- Права: куратор и аноним не вызывают.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select * from public.agent_tasks()$q$, '42501');
reset role;
set local role anon;
select pg_temp.fails($q$select * from public.agent_tasks()$q$, '42501');
reset role;

-- ─── Дополнительные проверки (tester) ───────────────────────────────────────

-- Каждый статус: какие видны агенту. Видны assigned, accepted, in_progress, returned,
-- curator_review, admin_review, overdue (#72, п. 4); planned/declined/approved/cancelled — нет.
create temp table st (status public.assignment_status, visible boolean) on commit drop;
grant select on st to authenticated;
insert into st values
  ('assigned', true), ('accepted', true), ('in_progress', true), ('returned', true),
  ('curator_review', true), ('admin_review', true), ('overdue', true),
  ('planned', false), ('declined', false), ('approved', false), ('cancelled', false);

do $$
declare
  s record;
  seen integer;
begin
  for s in select * from st loop
    update public.assignments set status = s.status,
      reason = case when s.status in ('declined', 'cancelled') then 'Причина' end,
      overdue_from = case when s.status = 'overdue' then 'accepted'::public.assignment_status end
    where id = (select t1 from t);
    perform set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000001', true);
    set local role authenticated;
    select count(*) into seen from public.agent_tasks((select t1 from t));
    reset role;
    if seen <> (case when s.visible then 1 else 0 end) then
      raise exception 'Не выполнено: статус % — видимость %, а строк %', s.status, s.visible, seen;
    end if;
  end loop;
end $$;

-- Задание без агента (план): ни один агент его не видит.
update public.assignments set status = 'planned', agent_id = null, reason = null, overdue_from = null
where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.agent_tasks()) = 0, 'задание без агента не видно');
select pg_temp.ok((select count(*) from public.agent_tasks((select t2 from t))) = 0,
  'плановое задание без агента по id — пусто');
reset role;

-- Другой агент того же куратора и агент другого куратора не видят чужое.
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000001'
where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from public.agent_tasks()) = 0, 'другой агент того же куратора: пусто');
select pg_temp.ok((select count(*) from public.agent_tasks((select t1 from t))) = 0,
  'другой агент: чужое задание по id пусто');
select pg_temp.fails(format($q$select public.change_assignment(%L, 'accept')$q$, (select t1 from t)), '42501');
select pg_temp.fails(format($q$select public.change_assignment(%L, 'decline', 'Чужое')$q$, (select t1 from t)),
  '42501');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select array_agg(id) = array[(select t3 from t)] from public.agent_tasks()),
  'агент другого куратора видит только своё');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) from public.agent_tasks((select t1 from t))) = 0,
  'агент другого города: чужое задание пусто');
reset role;

-- Кураторы (свой, второй того же города, другого города) и админ не вызывают agent_tasks.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select * from public.agent_tasks()$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.fails($q$select * from public.agent_tasks()$q$, '42501');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select * from public.agent_tasks()$q$, '42501');
-- Куратор задания не может принять за агента.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'accept')$q$, (select t1 from t)), '42501');
-- Несуществующий пользователь.
set local request.jwt.claim.sub = '99999999-0000-0000-0000-000000000000';
select pg_temp.fails($q$select * from public.agent_tasks()$q$, '42501');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
reset role;
-- anon не имеет права даже на вызов (grant отозван).
select pg_temp.ok(not has_function_privilege('anon', 'public.agent_tasks(uuid)', 'execute'),
  'anon: execute отозван');

-- Лимит чека: переопределение у локации (2 500) и свой лимит бренда (Скайберри 1 500).
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000002'
where id = (select t2 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select check_limit = 2500 from public.agent_tasks((select t2 from t))),
  'лимит чека локации 2 500');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select check_limit = 1500 and curator_name = 'Куратор Бишкек Второй'
  from public.agent_tasks((select t3 from t))), 'лимит бренда 1 500, имя своего куратора');
reset role;

-- Прогресс: считаются только ответы с вариантом или «Неприменимо»; черновик с одним
-- примечанием — не ответ. Ответы чужого отчёта не попадают.
update public.assignments set status = 'in_progress' where id = (select t1 from t);
insert into public.reports (assignment_id) values ((select t1 from t)), ((select t3 from t));
insert into public.answers (report_id, question_id, option_id, not_applicable, note)
select r.id, x.q, x.o, x.na, x.note
from public.reports r,
  (values
    ('a3000000-0000-0000-0000-000000000001'::uuid, 'a4000000-0000-0000-0000-000000000013'::uuid, false, null),
    ('a3000000-0000-0000-0000-000000000003'::uuid, null, true, null),
    ('a3000000-0000-0000-0000-000000000005'::uuid, null, false, 'Только примечание'),
    ('a3000000-0000-0000-0000-000000000006'::uuid, null, false, null)
  ) as x (q, o, na, note)
where r.assignment_id = (select t1 from t);
insert into public.answers (report_id, question_id, option_id)
select r.id, 'a3000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000021'
from public.reports r where r.assignment_id = (select t3 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select answered = 2 and questions = 8 from public.agent_tasks((select t1 from t))),
  'прогресс 2 из 8: пустые ответы и примечания не считаются');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select answered = 1 from public.agent_tasks((select t3 from t))),
  'прогресс другого агента — только его ответы');
reset role;
delete from public.reports where assignment_id in ((select t1 from t), (select t3 from t));

-- Возвращённое: комментарий куратора виден агенту.
update public.assignments set status = 'returned', return_comment = 'Нет фото чека' where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select return_comment = 'Нет фото чека' from public.agent_tasks()), 'комментарий доработки');
reset role;
update public.assignments set return_comment = null, status = 'assigned' where id = (select t1 from t);

-- Принятие на границе дедлайна. now() в транзакции не меняется: срок = now() ещё не прошёл.
update public.periods set deadline = now() where id = (select period_id from public.assignments where id = (select t1 from t));
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select deadline = now() from public.agent_tasks()), 'срок агента — дедлайн периода');
select pg_temp.ok(public.change_assignment((select t1 from t), 'accept') = 'accepted', 'принятие ровно в срок');
reset role;
update public.assignments set status = 'assigned' where id = (select t1 from t);
update public.periods set deadline = now() - interval '1 second'
where id = (select period_id from public.assignments where id = (select t1 from t));
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'accept')$q$, (select t1 from t)), '23514');
select pg_temp.ok((select status = 'assigned' from public.agent_tasks()), 'после дедлайна не принято');
-- Отказаться после дедлайна можно: куратор переназначит.
reset role;

-- Просрочено → «Разрешить сдать» куратором: агенту 48 часов, срок в списке — продление, и он принимает.
update public.assignments set status = 'overdue', overdue_from = 'assigned' where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'accept')$q$, (select t1 from t)), '23514');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'reopen') = 'assigned', 'куратор разрешил сдать');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'assigned' and deadline = now() + interval '48 hours' from public.agent_tasks()),
  'срок после продления — now + 48 часов, а не дедлайн периода');
select pg_temp.ok(public.change_assignment((select t1 from t), 'accept') = 'accepted', 'принятие в продлённый срок');
reset role;

-- Просроченное переназначено другому агенту: прежний его больше не видит, новый видит с 48 часами.
update public.assignments set status = 'overdue', overdue_from = 'accepted', late_until = null
where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'assign', null,
  '30000000-0000-0000-0000-000000000002') = 'assigned', 'переназначено');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.agent_tasks((select t1 from t))) = 0, 'прежний агент не видит');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select deadline = now() + interval '48 hours' from public.agent_tasks((select t1 from t))),
  'новый агент видит с продлением');
reset role;

-- Отказ: без комментария нельзя; повтор с тем же request id (ответ потерялся) не ошибка и
-- не пишет второй переход; новый id после отказа — недопустимый переход.
update public.periods set deadline = now() + interval '1 day'
where id = (select period_id from public.assignments where id = (select t1 from t));
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails(format($q$select public.change_assignment(%L, 'decline', '  ')$q$, (select t1 from t)), '23514');
select pg_temp.ok(public.change_assignment((select t1 from t), 'decline', 'Меня там знают в лицо: был в ноябре',
  null, 'dddddddd-0000-0000-0000-000000000001') = 'declined', 'отказ');
select pg_temp.ok(public.change_assignment((select t1 from t), 'decline', 'Меня там знают в лицо: был в ноябре',
  null, 'dddddddd-0000-0000-0000-000000000001') = 'declined', 'повтор отказа тем же request id');
select pg_temp.fails(format($q$select public.change_assignment(%L, 'decline', 'ещё раз', null,
  'dddddddd-0000-0000-0000-000000000002')$q$, (select t1 from t)), '23514');
reset role;
select pg_temp.ok((select count(*) = 1 from public.audit_log
  where entity_id = (select t1 from t) and request_id = 'dddddddd-0000-0000-0000-000000000001'
    and action = 'status_changed'), 'в истории один отказ');
select pg_temp.ok((select reason = 'Меня там знают в лицо: был в ноябре' from public.assignments
  where id = (select t1 from t)), 'текст «Причина: комментарий» у куратора');

-- Опросник своей версии читается через RLS; черновик чужой версии — нет; писать нельзя.
insert into public.questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-0000000000d1', 'a0000000-0000-0000-0000-000000000001', 99);
insert into public.sections (id, version_id, title, position)
values ('a2000000-0000-0000-0000-0000000000d1', 'a1000000-0000-0000-0000-0000000000d1', 'Черновик', 1);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 3 from public.sections
  where version_id = (select questionnaire_version_id from public.agent_tasks((select t3 from t)))),
  'агент читает разделы своей версии');
select pg_temp.ok((select count(*) = 8 from public.questions
  where version_id = (select questionnaire_version_id from public.agent_tasks((select t3 from t)))),
  'агент читает вопросы своей версии, включая условные');
select pg_temp.ok((select count(*) = 21 from public.question_options o join public.questions q on q.id = o.question_id
  where q.version_id = (select questionnaire_version_id from public.agent_tasks((select t3 from t)))),
  'агент читает варианты своей версии');
select pg_temp.ok((select count(*) = 0 from public.sections where version_id = 'a1000000-0000-0000-0000-0000000000d1'),
  'черновик версии агенту не виден');
select pg_temp.fails($q$insert into public.sections (version_id, title, position)
  values ('a1000000-0000-0000-0000-0000000000d1', 'Взлом', 9)$q$, '42501');
update public.questions set text = 'Взлом' where id = 'a3000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.ok((select text <> 'Взлом' from public.questions where id = 'a3000000-0000-0000-0000-000000000001'),
  'агент не меняет вопросы');
reset role;
set local role anon;
select pg_temp.fails($q$select count(*) from public.sections$q$, '42501');
reset role;

-- Отключённый агент не видит задания (его назначенные вернулись в план).
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.fails($q$select * from public.agent_tasks()$q$, '42501');
select pg_temp.fails(format($q$select public.change_assignment(%L, 'decline', 'x')$q$, (select t3 from t)), '42501');
reset role;

-- На доработке и на проверке срок не действует: агенту его не показываем.
reset role;
update public.assignments set status = 'returned', agent_id = '30000000-0000-0000-0000-000000000001',
  reason = null, late_until = null where id = (select t1 from t);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select deadline is null from public.agent_tasks((select t1 from t))),
  'на доработке срока нет');
reset role;

rollback;

\echo agent_tasks tests: ok
