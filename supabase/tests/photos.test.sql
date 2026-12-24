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


-- ─── tester: фото визита — права на лимите, статусы, кто видит ───────────────
-- Отчёт r: 15 фото, агент 30…01, «в работе». SPEC 6.4: фото визита — до 15, лимит
-- проверяет и база; до отправки агент может удалить своё фото. Права — RLS.

create function pg_temp.affected(statement text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;
create function pg_temp.visible(statement text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute statement into n;
  return n;
exception when insufficient_privilege then
  return 0;
end $$;
grant execute on function pg_temp.affected(text), pg_temp.visible(text) to authenticated, anon;
grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to anon;
grant select on t, r to anon;

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'tester.ca.bishkek@example.com'),
  ('60000000-0000-0000-0000-000000000002', 'tester.ca.osh@example.com');
insert into public.profiles (id, role, full_name, email, city_id) values
  ('60000000-0000-0000-0000-000000000001', 'city_admin', 'Админ Бишкека', 'tester.ca.bishkek@example.com',
   'c0000000-0000-0000-0000-000000000001'),
  ('60000000-0000-0000-0000-000000000002', 'city_admin', 'Админ Оша', 'tester.ca.osh@example.com',
   'c0000000-0000-0000-0000-000000000002');

-- Чужие на лимите получают «нет прав», а не «не больше 15»: иначе ответ выдаёт, что отчёт
-- есть и в нём 15 фото (как в city_admin_leaks: сработавший триггер — тоже утечка).
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null,
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000002/x.jpg'$q$, '42501');
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null,
    (select t1 from t)::text || '/60000000-0000-0000-0000-000000000002/x.jpg'$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null,
    (select t1 from t)::text || '/20000000-0000-0000-0000-000000000001/x.jpg'$q$, '42501');
reset role;
set local role anon;
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null, (select t1 from t)::text || '/x/x.jpg'$q$, '42501');
reset role;

-- Лимит держит база, даже без RLS (сервисный ключ, SQL-редактор).
set local request.jwt.claim.sub = '';
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null, (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/svc.jpg'$q$,
  '23514');
select pg_temp.ok((select count(*) = 15 from public.photos where report_id = (select id from r)),
  'на лимите после чужих попыток по-прежнему 15');

-- Лимит — на отчёт: у задания другого агента свои 15.
create temp table t3 on commit drop as
select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003';
grant select on t3 to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select public.change_assignment((select id from t3), 'start');
insert into public.reports (assignment_id) values ((select id from t3));
insert into public.photos (report_id, question_id, storage_path)
select (select id from public.reports where assignment_id = (select id from t3)), null,
  (select id from t3)::text || '/30000000-0000-0000-0000-000000000003/v' || n || '.jpg'
from generate_series(1, 15) n;
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 15,
  'третий агент видит только свои 15 фото');
reset role;
-- И у того же агента второе задание (другая локация, прошлый период): его отчёт не упирается в 15 первого.
create temp table t2 on commit drop as select gen_random_uuid() as id;
grant select on t2 to authenticated;
set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, agent_id, curator_id, status,
  questionnaire_version_id, check_limit)
select (select id from t2), (public.ensure_period('2021-04-05')).id, '10c00000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000001', a.curator_id, 'in_progress', a.questionnaire_version_id,
  a.check_limit
from public.assignments a where a.id = (select t1 from t);
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
insert into public.reports (assignment_id) values ((select id from t2));
insert into public.photos (report_id, question_id, storage_path)
select (select id from public.reports where assignment_id = (select id from t2)), null,
  (select id from t2)::text || '/30000000-0000-0000-0000-000000000001/second.jpg';
reset role;
select pg_temp.ok((select count(*) = 1 from public.photos p join public.reports x on x.id = p.report_id
  where x.assignment_id = (select id from t2)), 'второй отчёт того же агента принял фото');

-- Сдан куратору: агент фото визита не добавляет и не удаляет.
select set_config('app.submit_checked', 'on', true);
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'submit');
delete from public.photos where storage_path like '%/visit-17.jpg';
reset role;
select pg_temp.ok((select count(*) = 15 from public.photos where report_id = (select id from r)),
  'на проверке у куратора агент не удалил фото визита');
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.affected($q$delete from public.photos where report_id = (select id from r)$q$) = 0,
  'на проверке у куратора удалить нельзя');

-- Кто видит фото визита сданного отчёта (SPEC 2, 6.2): куратор задания, админ его города,
-- админ сети и сам агент; второй куратор Бишкека, куратор и админ Оша, другой агент — нет.
create temp table who (sub uuid, n integer, label text) on commit drop;
grant select on who to authenticated;
reset role;
insert into who values
  ('30000000-0000-0000-0000-000000000001', 15, 'агент отчёта'),
  ('20000000-0000-0000-0000-000000000001', 15, 'куратор задания'),
  ('60000000-0000-0000-0000-000000000001', 15, 'админ Бишкека'),
  ('10000000-0000-0000-0000-000000000001', 15, 'админ сети'),
  ('20000000-0000-0000-0000-000000000002', 0, 'второй куратор Бишкека'),
  ('20000000-0000-0000-0000-000000000003', 0, 'куратор Оша'),
  ('60000000-0000-0000-0000-000000000002', 0, 'админ Оша'),
  ('30000000-0000-0000-0000-000000000002', 0, 'другой агент');
do $$
declare
  w record;
  seen integer;
begin
  for w in select * from who loop
    perform set_config('request.jwt.claim.sub', w.sub::text, true);
    set local role authenticated;
    seen := pg_temp.visible($q$select count(*)::int from public.photos
      where report_id = (select id from r)$q$);
    reset role;
    if seen <> w.n then
      raise exception 'Не выполнено: % видит % фото отчёта (14 визита и одно к вопросу), ожидалось %', w.label, seen, w.n;
    end if;
  end loop;
end $$;
set local role anon;
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 0,
  'без входа фото визита не видно');
reset role;

-- Возвращён: снова можно удалить и добавить, лимит тот же.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_return', 'Добавьте фото туалета');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null,
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/back-1.jpg'$q$, '23514');
select pg_temp.ok(pg_temp.affected($q$delete from public.photos where storage_path like '%/visit-17.jpg'$q$) = 1,
  'на доработке агент удаляет фото визита');
insert into public.photos (report_id, question_id, storage_path)
select (select id from r), null,
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/back-2.jpg';

-- У админа и принят: снова только чтение.
select public.change_assignment((select t1 from t), 'submit');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_approve');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null,
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/admin-review.jpg'$q$, '42501');
select pg_temp.ok(pg_temp.affected($q$delete from public.photos where report_id = (select id from r)$q$) = 0,
  'у админа агент фото не удаляет');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'admin_approve', null, null,
  'a0000000-0000-0000-0000-0000000000ab');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null,
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/approved.jpg'$q$, '42501');
select pg_temp.ok(pg_temp.affected($q$delete from public.photos where report_id = (select id from r)$q$) = 0,
  'в принятом отчёте агент фото не удаляет');
reset role;
select pg_temp.ok((select count(*) = 15 from public.photos where report_id = (select id from r)),
  'после всех переходов 15 фото');

rollback;

\echo photos tests: ok
