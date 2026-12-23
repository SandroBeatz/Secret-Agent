-- Финальная проверка админом (#25): принять с выплатой, вернуть куратору, очередь.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/admin_review.test.sql (на базе с seed.sql, всё откатывается)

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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to authenticated;
select set_config('app.submit_checked', 'on', true);

create temp table t on commit drop as
select a.id as t1 from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
-- Чек больше лимита: компенсация — лимит.
insert into public.reports (assignment_id, review, receipt_amount) values ((select t1 from t), 'Хорошо', 999999);
select public.change_assignment((select t1 from t), 'submit');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_approve');
select pg_temp.ok((select curator_approved_at is not null and not admin_returned from public.review_queue()
  where id = (select t1 from t)), 'одобрен куратором, не возвращён админом');
-- Куратор не принимает за админа.
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'admin_approve')$q$, '42501');

-- Админ возвращает куратору: комментарий обязателен.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'admin_return')$q$, '23514');
select public.change_assignment((select t1 from t), 'admin_return', 'Проверьте чек');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select admin_returned and status = 'curator_review' and return_comment = 'Проверьте чек'
  from public.review_queue() where id = (select t1 from t)), 'куратор видит возврат админа');
select public.change_assignment((select t1 from t), 'curator_approve');
select pg_temp.ok((select not admin_returned from public.review_queue() where id = (select t1 from t)),
  'после повторного одобрения метка снята');

-- Админ принимает: выплата создана одна, сумма — меньшее из чека и лимита.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'admin_approve', null, null,
  'a0000000-0000-0000-0000-0000000000aa') = 'approved', 'принят');
select public.change_assignment((select t1 from t), 'admin_approve', null, null, 'a0000000-0000-0000-0000-0000000000aa');
select pg_temp.ok((select count(*) = 1 from public.payouts where assignment_id = (select t1 from t)), 'одна выплата');
select pg_temp.ok((select p.amount = a.check_limit and p.status = 'pending'
    and p.agent_id = '30000000-0000-0000-0000-000000000001'
  from public.payouts p join public.assignments a on a.id = p.assignment_id
  where p.assignment_id = (select t1 from t)), 'сумма — лимит, ждёт отправки');
select pg_temp.ok((select count(*) = 1 from public.review_queue() where id = (select t1 from t) and status = 'approved'),
  'админ видит принятый');
-- Выплату не создать и не изменить напрямую.
select pg_temp.fails($q$update public.payouts set amount = 1$q$, '42501');

-- Куратор принятые в очереди не видит, агент видит свою выплату.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id = (select t1 from t)),
  'у куратора принятого нет');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.payouts), 'агент видит выплату');
reset role;

rollback;

\echo admin review tests: ok
