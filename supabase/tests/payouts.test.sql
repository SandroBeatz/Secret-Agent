-- Реестр выплат и история агента (#26): отметки, права, суммы.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/payouts.test.sql (на базе с seed.sql, всё откатывается)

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
select a.id as t1, a.period_id as period from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, review, receipt_amount, visit_started_at)
values ((select t1 from t), 'Хорошо', 2600, now());
select public.change_assignment((select t1 from t), 'submit');
-- На проверке: в истории есть, балла и выплаты нет.
select pg_temp.ok((select count(*) = 1 and min(payout_id::text) is null and min(score_points) is null
  from public.agent_history()), 'в истории сданный визит без выплаты');
select pg_temp.fails($q$select * from public.payouts_register((select period from t))$q$, '42501');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_approve');
select pg_temp.fails($q$select * from public.payouts_register((select period from t))$q$, '42501');
select pg_temp.fails($q$select public.mark_payouts(array(select id from public.payouts), 'send')$q$, '42501');

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'admin_approve');
create temp table pay on commit drop as select id from public.payouts where assignment_id = (select t1 from t);
grant select on pay to authenticated;
select pg_temp.ok((select count(*) = 1 and min(amount) = 2000 and min(receipt_amount) = 2600
    and min(status::text) = 'pending' and min(agent_name) is not null
  from public.payouts_register((select period from t))), 'в реестре: лимит к выплате, чек 2600');

-- Агент не подтверждает то, что ещё не отправлено.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'receive') = 0, 'получить до отправки нельзя');
select pg_temp.fails($q$select public.mark_payouts(array(select id from pay), 'send')$q$, '42501');

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.mark_payouts(array(select id from pay), 'pay')$q$, '23514');
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'send') = 1, 'отправлено');
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'send') = 0, 'повтор не меняет');
select pg_temp.ok((select status = 'sent' and sent_at is not null from public.payouts where id = (select id from pay)), 'дата отправки');
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'unsend') = 1, 'отметку отменили');
select pg_temp.ok((select status = 'pending' and sent_at is null from public.payouts where id = (select id from pay)), 'снова к выплате');
select public.mark_payouts(array(select id from pay), 'send');

-- Чужой агент не подтверждает, свой — да.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'receive') = 0, 'чужой агент не подтверждает');
select pg_temp.ok((select count(*) = 0 from public.agent_history() where id = (select t1 from t)), 'чужая история пуста');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'receive') = 1, 'агент подтвердил');
select pg_temp.ok((select payout_status = 'received' and received_at is not null and status = 'approved'
  from public.agent_history() where id = (select t1 from t)), 'в истории получено');

-- Полученное админ уже не отменяет.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'unsend') = 0, 'полученное не отменить');
select pg_temp.fails($q$select * from public.agent_history()$q$, '42501');
reset role;

rollback;

\echo payouts tests: ok
