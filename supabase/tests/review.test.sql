-- Проверка отчёта куратором и доработка (#24): возврат со снимком, очередь, история.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/review.test.sql (на базе с seed.sql, всё откатывается)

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

-- Задание 1 seed: агент 30…01, куратор 20…01.
create temp table t on commit drop as
select a.id as t1, a.questionnaire_version_id as v from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001';
create temp table q on commit drop as
select q.id, (select o.id from public.question_options o where o.question_id = q.id order by o.position limit 1) as o1
from public.questions q where q.version_id = (select v from t) order by q.position limit 2;
create temp table req on commit drop as select gen_random_uuid() as r1;
grant select on t, q, req to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, review) values ((select t1 from t), 'Хорошо');
insert into public.answers (report_id, question_id, option_id)
select r.id, q.id, q.o1 from public.reports r, q where r.assignment_id = (select t1 from t);
select public.change_assignment((select t1 from t), 'submit');

-- Агент не видит очередь проверки и не возвращает.
select pg_temp.fails($q$select * from public.review_queue()$q$, '42501');
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Нет')$q$, '42501');

-- Куратор видит отчёт в очереди.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 and min(returns) = 0 from public.review_queue()
  where id = (select t1 from t) and status = 'curator_review'), 'отчёт в очереди куратора');
-- Без комментария не вернуть.
select pg_temp.fails($q$select public.return_report((select t1 from t), '  ')$q$, '23514');
-- Возврат с отмеченными вопросами; чужой вопрос отбрасывается.
select pg_temp.ok(public.return_report((select t1 from t), 'Уточните время',
  array[(select id from q limit 1), gen_random_uuid()], (select r1 from req)) = 'returned', 'возвращён');
-- Повтор того же запроса — без второго возврата.
select public.return_report((select t1 from t), 'Уточните время', '{}', (select r1 from req));
select pg_temp.ok((select count(*) = 1 from public.report_returns), 'один возврат');
select pg_temp.ok((select cardinality(question_ids) = 1 and jsonb_typeof(answers) = 'object'
  and (select count(*) from jsonb_object_keys(answers)) = 2 from public.report_returns),
  'отмечен один вопрос, снимок двух ответов');
select pg_temp.ok((select count(*) = 1 and min(returns) = 1 and min(status::text) = 'returned'
  from public.review_queue() where id = (select t1 from t)), 'в очереди — возвращён');
select pg_temp.ok((select count(*) >= 4 from public.assignment_history((select t1 from t))), 'история видна');

-- Агент видит возврат и правит ответ.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.report_returns), 'агент видит возврат');
select pg_temp.ok((select count(*) >= 4 from public.assignment_history((select t1 from t))), 'агент видит историю');
update public.answers set note = 'Исправил' where question_id = (select id from q limit 1);

-- Другой агент и куратор другого города ничего не видят.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.report_returns), 'чужой агент не видит возврат');
select pg_temp.fails($q$select * from public.assignment_history((select t1 from t))$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id = (select t1 from t)),
  'второй куратор не видит отчёт в очереди');
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Нет')$q$, '42501');

-- Напрямую возврат не создать.
select pg_temp.fails($q$insert into public.report_returns (report_id, comment)
  select id, 'x' from public.reports$q$, '42501');

-- Админ видит очередь всех кураторов.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.review_queue() where id = (select t1 from t)),
  'админ видит отчёт');
reset role;

rollback;

\echo review tests: ok
