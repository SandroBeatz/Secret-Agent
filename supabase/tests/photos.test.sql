-- Фото визита (#22): своя папка, без дублей, вопрос (если есть) своей версии, не больше 15,
-- только пока можно править.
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

-- Фото визита: без вопроса. Не больше 15 на отчёт, вместе со старыми фото к вопросу.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
insert into public.photos (report_id, question_id, storage_path)
select (select id from r), null,
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/visit-' || n || '.jpg'
from generate_series(1, 14) n;
select pg_temp.ok((select count(*) = 15 from public.photos where report_id = (select id from r)),
  '15 фото: 14 без вопроса и одно с вопросом');
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null,
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/visit-16.jpg'$q$, '23514');
-- Повтор отправки уже записанного фото на лимите проходит без дубля.
insert into public.photos (id, report_id, question_id, storage_path)
select f.id, f.report_id, f.question_id, f.storage_path from public.photos f
where f.report_id = (select id from r) and f.storage_path like '%/visit-1.jpg'
on conflict (id) do nothing;
select pg_temp.ok((select count(*) = 15 from public.photos where report_id = (select id from r)),
  'повтор на лимите — без дубля');
-- Удалили одно — можно снять другое.
delete from public.photos where storage_path like '%/visit-1.jpg';
insert into public.photos (report_id, question_id, storage_path)
select (select id from r), null,
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/visit-17.jpg';
reset role;
select pg_temp.ok((select count(*) = 15 from public.photos where report_id = (select id from r)),
  'после удаления снова 15');

-- Правило «Желательно» стало «При низком балле».
select pg_temp.ok((select array_agg(e.enumlabel::text order by e.enumsortorder)
  from pg_enum e join pg_type ty on ty.oid = e.enumtypid where ty.typname = 'photo_rule')
  = array['none', 'low_score', 'required'], 'правила фото: none, low_score, required');

rollback;

\echo photos tests: ok
