-- Фото к вопросам (#22): своя папка, без дублей, вопрос своей версии, только пока можно править.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/photos.test.sql (на базе с seed.sql, всё откатывается)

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

select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id) values ((select t1 from t));

reset role;
create temp table r on commit drop as select id from public.reports where assignment_id = (select t1 from t);
create temp table p on commit drop as select gen_random_uuid() as id;
-- Вопрос другой версии (черновик того же опросника).
create temp table other_q on commit drop as select gen_random_uuid() as id;
with v as (
  insert into public.questionnaire_versions (questionnaire_id, number)
  select questionnaire_id, 99 from public.questionnaire_versions where id = (select v from t)
  returning id
), s as (
  insert into public.sections (version_id, title, position) select id, 'Другой', 1 from v returning id, version_id
)
insert into public.questions (id, version_id, section_id, category_id, text, position)
select (select id from other_q), s.version_id, s.id,
  (select category_id from public.questions where version_id = (select v from t) limit 1), 'Другой', 1
from s;
grant select on r, p, other_q to authenticated;
select pg_temp.ok((select file_size_limit = 5242880 from storage.buckets where id = 'reports'),
  'хранилище принимает файлы до 5 МБ');
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';

-- Своя папка: <задание>/<агент>/<файл>.
insert into public.photos (id, report_id, question_id, storage_path)
select (select id from p), (select id from r), (select id from q limit 1),
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/' || (select id from p)::text || '.jpg';
-- Повтор после обрыва — без дубля.
insert into public.photos (id, report_id, question_id, storage_path)
select (select id from p), (select id from r), (select id from q limit 1),
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/' || (select id from p)::text || '.jpg'
on conflict (id) do nothing;
select pg_temp.ok((select count(*) = 1 from public.photos where report_id = (select id from r)),
  'одно фото после повтора');

-- Чужая папка агента и чужое задание — нельзя.
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), (select id from q limit 1),
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000002/x.jpg'$q$, '42501');
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), (select id from q limit 1),
    gen_random_uuid()::text || '/30000000-0000-0000-0000-000000000001/x.jpg'$q$, '42501');
-- Вопрос из другой версии опросника — нельзя.
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), (select id from other_q),
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/y.jpg'$q$, '23514');

-- Удалить своё фото можно, пока отчёт не сдан.
delete from public.photos where id = (select id from p);
select pg_temp.ok(not exists (select 1 from public.photos where id = (select id from p)), 'фото удалено');

-- Другой агент не видит и не удаляет.
insert into public.photos (report_id, question_id, storage_path)
select (select id from r), (select id from q limit 1),
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/z.jpg';
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
delete from public.photos where report_id = (select id from r);
reset role;
select pg_temp.ok((select count(*) = 1 from public.photos where report_id = (select id from r)),
  'чужой агент не удалил');

rollback;

\echo photos tests: ok
