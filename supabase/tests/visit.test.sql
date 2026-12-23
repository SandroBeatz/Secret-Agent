-- Заполнение опросника агентом (#20): начало визита, отчёт, ответы — через права агента.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/visit.test.sql (на базе с seed.sql, всё откатывается)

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

-- ─── Проверка тестировщика: права на отчёт и ответы по статусам и ролям ──────
reset role;
-- Вопрос из другой версии того же опросника (черновик v2).
create temp table other on commit drop as select gen_random_uuid() as v, gen_random_uuid() as s, gen_random_uuid() as q;
insert into public.questionnaire_versions (id, questionnaire_id, number)
select v, 'a0000000-0000-0000-0000-000000000001', 99 from other;
insert into public.sections (id, version_id, title, position) select s, v, 'Чужой раздел', 1 from other;
insert into public.questions (id, version_id, section_id, category_id, text, hints, not_applicable, photo, position)
select q, v, s, 'ca000000-0000-0000-0000-000000000001', 'Чужой вопрос', '{}', 'forbidden', 'none', 1 from other;
grant select on other, r to authenticated;
-- Отдельная функция подсчёта строк под правами postgres: правда о базе, а не то, что видно роли.
create function pg_temp.answers_of(report uuid) returns bigint
language sql security definer as $$ select count(*) from public.answers where report_id = report $$;
create function pg_temp.note_of(report uuid) returns text
language sql security definer as $$ select string_agg(coalesce(note, '∅'), ',') from public.answers where report_id = report $$;
create function pg_temp.waiter_of(report uuid) returns text
language sql security definer as $$ select waiter_name from public.reports where id = report $$;
create function pg_temp.set_status(task uuid, st text) returns void
language sql security definer as $$ update public.assignments set status = st::public.assignment_status, reason = 'тест' where id = task $$;
grant execute on function pg_temp.answers_of(uuid), pg_temp.note_of(uuid), pg_temp.waiter_of(uuid),
  pg_temp.set_status(uuid, text) to authenticated, anon;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
-- Свой отчёт в работе: ответ пишется.
insert into public.answers (report_id, question_id, option_id, note)
select (select id from r), id, o1, 'свой' from q limit 1;
select pg_temp.ok(pg_temp.answers_of((select id from r)) = 1, 'агент пишет ответ в своём отчёте в работе');
-- Вопрос из другой версии отклоняется, и вставкой, и подменой вопроса.
select pg_temp.fails($q$insert into public.answers (report_id, question_id, note)
  values ((select id from r), (select q from other), 'x')$q$, '23514');
select pg_temp.fails($q$update public.answers set question_id = (select q from other)
  where report_id = (select id from r)$q$, '23514');
-- Вариант чужого вопроса не принимается.
select pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id)
  values ((select id from r), (select id from q offset 1 limit 1), (select o1 from q limit 1))$q$, '23503');

-- Второй агент того же куратора: не читает, не правит, не удаляет, не пишет в отчёт.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
update public.answers set note = 'чужой' where report_id = (select id from r);
delete from public.answers where report_id = (select id from r);
update public.reports set waiter_name = 'чужой' where id = (select id from r);
select pg_temp.ok(pg_temp.note_of((select id from r)) = 'свой', 'чужой агент не правит и не удаляет ответ');
select pg_temp.ok(pg_temp.waiter_of((select id from r)) = 'Айбек Т.', 'чужой агент не правит отчёт');
select pg_temp.ok(not exists (select 1 from public.answers where report_id = (select id from r)), 'чужой агент не видит ответы');
select pg_temp.fails($q$insert into public.reports (assignment_id) values ((select t1 from t))
  on conflict (assignment_id) do update set waiter_name = 'чужой'$q$, '42501');
select pg_temp.ok(pg_temp.waiter_of((select id from r)) = 'Айбек Т.', 'upsert чужого агента не прошёл');

-- Агент из другого города.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id)
  select (select id from r), id, o1 from q offset 1 limit 1$q$, '42501');

-- Кураторы: свой, второй того же города, другого города; админ — никто не пишет ответы агента.
do $$
declare who text;
begin
  foreach who in array array['20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002',
                             '20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001'] loop
    perform set_config('request.jwt.claim.sub', who, true);
    perform pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id)
      select (select id from r), id, o1 from q offset 1 limit 1$q$, '42501');
    update public.answers set note = 'куратор' where report_id = (select id from r);
    delete from public.answers where report_id = (select id from r);
    update public.reports set waiter_name = 'куратор' where id = (select id from r);
    perform pg_temp.ok(pg_temp.note_of((select id from r)) = 'свой', 'не агент не правит ответ: ' || who);
    perform pg_temp.ok(pg_temp.waiter_of((select id from r)) = 'Айбек Т.', 'не агент не правит отчёт: ' || who);
  end loop;
end $$;
-- Куратор не видит черновик, пока отчёт не сдан.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(not exists (select 1 from public.reports where id = (select id from r)), 'куратор не видит черновик');

-- Гость без входа.
reset role;
grant execute on function pg_temp.fails(text, text) to anon;
grant select on r, q to anon;
set local role anon;
select pg_temp.fails($q$insert into public.answers (report_id, question_id, note)
  values ((select id from r), (select id from q limit 1), 'гость')$q$, '42501');
select pg_temp.fails($q$update public.reports set waiter_name = 'гость'$q$, '42501');
reset role;

-- Сдача на проверку: агенту больше писать нельзя.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'submit') = 'curator_review', 'отчёт сдан');
select pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id)
  select (select id from r), id, o1 from q offset 1 limit 1$q$, '42501');
update public.answers set note = 'после сдачи' where report_id = (select id from r);
delete from public.answers where report_id = (select id from r);
update public.reports set waiter_name = 'после сдачи' where id = (select id from r);
select pg_temp.ok(pg_temp.note_of((select id from r)) = 'свой', 'после сдачи ответ не меняется');
select pg_temp.ok(pg_temp.waiter_of((select id from r)) = 'Айбек Т.', 'после сдачи отчёт не меняется');
select pg_temp.fails($q$insert into public.reports (assignment_id, waiter_name) values ((select t1 from t), 'x')
  on conflict (assignment_id) do update set waiter_name = excluded.waiter_name$q$, '42501');
select pg_temp.ok(exists (select 1 from public.answers where report_id = (select id from r)), 'агент видит сданные ответы');

-- Куратор видит сданный отчёт, но не правит ответы.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(exists (select 1 from public.answers where report_id = (select id from r)), 'куратор видит сданные ответы');
update public.answers set note = 'куратор' where report_id = (select id from r);
select pg_temp.ok(pg_temp.note_of((select id from r)) = 'свой', 'куратор не правит сданный ответ');
-- Куратор возвращает — агент снова пишет.
select pg_temp.ok(public.change_assignment((select t1 from t), 'curator_return', 'Нет примечания') = 'returned', 'возврат');
update public.answers set note = 'куратор' where report_id = (select id from r);
select pg_temp.ok(pg_temp.note_of((select id from r)) = 'свой', 'куратор не правит возвращённый ответ');

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
update public.answers set note = 'исправлено' where report_id = (select id from r);
select pg_temp.ok(pg_temp.note_of((select id from r)) = 'исправлено', 'на доработке агент правит ответ');
update public.reports set waiter_name = 'Айбек' where id = (select id from r);
select pg_temp.ok(pg_temp.waiter_of((select id from r)) = 'Айбек', 'на доработке агент правит отчёт');

-- Остальные статусы: правка запрещена.
do $$
declare st text;
begin
  foreach st in array array['admin_review', 'approved', 'overdue', 'cancelled', 'curator_review'] loop
    perform pg_temp.set_status((select t1 from t), st);
    perform pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id)
      select (select id from r), id, o1 from q offset 1 limit 1$q$, '42501');
    update public.answers set note = st where report_id = (select id from r);
    delete from public.answers where report_id = (select id from r);
    perform pg_temp.ok(pg_temp.note_of((select id from r)) = 'исправлено', 'нет правки в статусе ' || st);
  end loop;
end $$;
reset role;

-- Принятое задание (агент 3): начало визита с тем же request повторяется без ошибки.
create temp table t3 on commit drop as
select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003';
grant select on t3 to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok(public.change_assignment((select id from t3), 'start', null, null,
  'abcdef00-0000-0000-0000-000000000001') = 'in_progress', 'визит начат');
-- Ответ на запуск потерялся, отчёт не создан — повтор того же запроса не падает.
select pg_temp.ok(public.change_assignment((select id from t3), 'start', null, null,
  'abcdef00-0000-0000-0000-000000000001') = 'in_progress', 'повтор начала визита по тому же request');
-- Новый request на уже начатом визите — ошибка перехода.
select pg_temp.fails($q$select public.change_assignment((select id from t3), 'start')$q$, '23514');
insert into public.reports (assignment_id, guests) values ((select id from t3), 2)
on conflict (assignment_id) do update set guests = excluded.guests;
select pg_temp.ok((select count(*) = 1 from public.reports where assignment_id = (select id from t3)), 'отчёт агента 3');
-- Агент 1 не пишет в отчёт агента 3 (другой куратор), даже зная его id.
reset role;
create temp table r3 on commit drop as
select r.id from public.reports r join t3 on t3.id = r.assignment_id;
grant select on r3 to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.answers (report_id, question_id, note)
  values ((select id from r3), (select id from q limit 1), 'x')$q$, '42501');
reset role;
select pg_temp.ok(pg_temp.answers_of((select id from r3)) = 0, 'в чужой отчёт ничего не записано');

rollback;

\echo visit tests: ok
