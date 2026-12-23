-- Заполнение опросника агентом (#20): начало визита, отчёт, ответы — через права агента.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/visit.test.sql (на базе с seed.sql, всё откатывается)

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

-- Задание 1 seed: агент 30…01, «назначено».
create temp table t on commit drop as
select id as t1, questionnaire_version_id as v from public.assignments
where location_id = '10c00000-0000-0000-0000-000000000001';
create temp table q on commit drop as
select q.id, (select o.id from public.question_options o where o.question_id = q.id order by o.position limit 1) as o1
from public.questions q where q.version_id = (select v from t) order by q.position limit 2;
grant select on t, q to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';

-- До принятия отчёт не создать.
select pg_temp.fails($q$insert into public.reports (assignment_id)
  values ((select t1 from t))$q$, '42501');

select public.change_assignment((select t1 from t), 'accept');
select pg_temp.ok(public.change_assignment((select t1 from t), 'start') = 'in_progress', 'визит начат');
insert into public.reports (assignment_id, waiter_name, visit_started_at, guests)
values ((select t1 from t), 'Айбек', now() - interval '1 hour', 2)
on conflict (assignment_id) do update set waiter_name = excluded.waiter_name;
-- Повтор начала визита (upsert) правит, а не создаёт второй отчёт.
insert into public.reports (assignment_id, waiter_name, guests)
values ((select t1 from t), 'Айбек Т.', 3)
on conflict (assignment_id) do update set waiter_name = excluded.waiter_name, guests = excluded.guests;
select pg_temp.ok((select count(*) = 1 and min(waiter_name) = 'Айбек Т.' from public.reports
  where assignment_id = (select t1 from t)), 'один отчёт, данные обновлены');
select pg_temp.fails($q$update public.reports set visit_ended_at = visit_started_at - interval '1 minute'
  where assignment_id = (select t1 from t)$q$, '23514');

-- Ответы: вставка, правка, «Неприменимо» вместе с вариантом запрещено.
create temp table r on commit drop as select id from public.reports where assignment_id = (select t1 from t);
insert into public.answers (report_id, question_id, option_id)
select (select id from r), id, o1 from q limit 1
on conflict (report_id, question_id) do update set option_id = excluded.option_id;
insert into public.answers (report_id, question_id, option_id, note)
select (select id from r), id, o1, 'Долго ждали' from q limit 1
on conflict (report_id, question_id) do update set note = excluded.note;
select pg_temp.ok((select count(*) = 1 and min(note) = 'Долго ждали' from public.answers
  where report_id = (select id from r)), 'ответ сохранён и поправлен');
select pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id, not_applicable)
  select (select id from r), id, o1, true from q offset 1 limit 1$q$, '23514');
delete from public.answers where report_id = (select id from r);
select pg_temp.ok(not exists (select 1 from public.answers where report_id = (select id from r)),
  'пустой ответ удаляется');

-- Другой агент не пишет в чужой отчёт.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id)
  select (select id from r), id, o1 from q limit 1$q$, '42501');
select pg_temp.ok(not exists (select 1 from public.reports where assignment_id = (select t1 from t)),
  'чужой отчёт не виден');

rollback;

\echo visit tests: ok
