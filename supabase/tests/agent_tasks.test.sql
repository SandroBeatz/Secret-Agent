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

rollback;

\echo agent_tasks tests: ok
