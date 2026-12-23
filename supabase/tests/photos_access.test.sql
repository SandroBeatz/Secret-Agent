-- Фото (#22): кто видит и кто меняет строки photos и файлы в хранилище — по ролям и статусам.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/photos_access.test.sql (на базе с seed.sql, всё откатывается)
--
-- Задание 1 seed: локация 1 (Бишкек, куратор «Бишкек Первый»), агент 30…01.
-- Второй агент 30…02 и второй куратор Бишкека 20…02 к нему отношения не имеют,
-- куратор Оша 20…03 — из другого города.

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

-- Сколько строк затронул запрос (для delete/update, которые RLS молча отфильтровывает).
-- Прямой delete из storage.objects в настоящем Supabase запрещён триггером protect_delete,
-- поэтому для файлов проверяем условие политики удаления.
create function pg_temp.affected(statement text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;

-- Сколько строк видно; «нет прав на таблицу» тоже значит «не видно».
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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text),
  pg_temp.affected(text), pg_temp.visible(text) to authenticated, anon;

create temp table t on commit drop as
select id as t1, questionnaire_version_id as v from public.assignments
where location_id = '10c00000-0000-0000-0000-000000000001';
create temp table q on commit drop as
select q.id from public.questions q where q.version_id = (select v from t) order by q.position limit 1;
grant select on t, q to authenticated, anon;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');

-- Отчёт создаёт начало визита; здесь — напрямую, чтобы знать его id.
reset role;
create temp table r on commit drop as select gen_random_uuid() as id;
insert into public.reports (id, assignment_id) select id, (select t1 from t) from r;
create temp table p on commit drop as
select gen_random_uuid() as id, gen_random_uuid() as other;
grant select on r, p to authenticated, anon;
-- Файл прежнего агента в том же задании (задание переназначали): его не видит никто из агентов.
insert into storage.objects (bucket_id, name)
select 'reports', (select t1 from t)::text || '/30000000-0000-0000-0000-000000000003/old.jpg';

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'start');

-- ─── Агент задания, отчёт в работе ───────────────────────────────────────────

insert into storage.objects (bucket_id, name)
select 'reports', (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/' || (select id from p)::text || '.jpg';
insert into public.photos (id, report_id, question_id, storage_path)
select (select id from p), (select id from r), (select id from q),
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/' || (select id from p)::text || '.jpg';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 1, 'агент видит своё фото');
select pg_temp.ok(pg_temp.visible($q$select count(*)::int from storage.objects where bucket_id = 'reports'$q$) = 1,
  'агент видит свой файл и не видит файл прежнего агента');

-- Перезапись того же файла (повтор после обрыва) — разрешена.
select pg_temp.ok(pg_temp.affected($q$update storage.objects set updated_at = now()
  where name = (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/' || (select id from p)::text || '.jpg'$q$) = 1,
  'агент перезаписывает свой файл');
-- Перенести файл в чужую папку нельзя.
select pg_temp.fails($q$update storage.objects
  set name = (select t1 from t)::text || '/30000000-0000-0000-0000-000000000002/moved.jpg'
  where bucket_id = 'reports'$q$, '42501');
-- Чужая папка того же задания и папка чужого задания — нельзя.
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  select 'reports', (select t1 from t)::text || '/30000000-0000-0000-0000-000000000002/x.jpg'$q$, '42501');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  select 'reports', a.id::text || '/30000000-0000-0000-0000-000000000001/x.jpg'
  from (select '00000000-0000-0000-0000-0000000000ff'::uuid as id) a$q$, '42501');
-- Строку фото не правят: только удалить и снять заново.
select pg_temp.fails($q$update public.photos set question_id = null$q$, '42501');
-- Фото без вопроса (на будущее: чек и общие фото) — путь всё равно только свой.
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), null, 'not-a-uuid/30000000-0000-0000-0000-000000000001/x.jpg'$q$, '42501');

-- ─── Другой агент того же куратора ───────────────────────────────────────────

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 0, 'другой агент не видит фото');
select pg_temp.ok(pg_temp.visible($q$select count(*)::int from storage.objects where bucket_id = 'reports'$q$) = 0,
  'другой агент не видит файл');
-- Даже в «своей» папке чужого задания — нельзя ни файл, ни строку.
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  select 'reports', (select t1 from t)::text || '/30000000-0000-0000-0000-000000000002/x.jpg'$q$, '42501');
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), (select id from q),
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000002/x.jpg'$q$, '42501');
-- Повтор с чужим id (тот же id фото) не перезаписывает чужую строку и не падает в чужой отчёт.
select pg_temp.fails($q$insert into public.photos (id, report_id, question_id, storage_path)
  select (select id from p), (select id from r), (select id from q),
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000002/x.jpg'
  on conflict (id) do nothing$q$, '42501');
select pg_temp.ok(pg_temp.affected('delete from public.photos') = 0, 'другой агент не удалил строку');
select pg_temp.ok(not exists (select 1 from storage.objects where bucket_id = 'reports'
    and public.agent_can_edit(public.storage_assignment(name)) and public.own_report_file(name)),
  'другой агент не удалил файл');

-- ─── Кураторы, пока отчёт в работе ───────────────────────────────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 0,
  'куратор задания не видит фото, пока отчёт не сдан');

-- ─── Гость без входа ─────────────────────────────────────────────────────────

reset role;
set local role anon;
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 0, 'без входа фото не видно');
select pg_temp.ok(pg_temp.visible($q$select count(*)::int from storage.objects where bucket_id = 'reports'$q$) = 0,
  'без входа файлы не видно');
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), (select id from q),
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/anon.jpg'$q$, '42501');
reset role;
select pg_temp.ok((select count(*) = 1 from public.photos), 'после чужих попыток фото одно');
select pg_temp.ok((select count(*) = 2 from storage.objects where bucket_id = 'reports'), 'и файлы на месте');

-- ─── Отчёт сдан ──────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'submit');
reset role;
select pg_temp.ok((select status = 'curator_review' from public.assignments where id = (select t1 from t)),
  'отчёт на проверке у куратора');
set local role authenticated;

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 1, 'агент видит сданное фото');
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), (select id from q),
    (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/late.jpg'$q$, '42501');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  select 'reports', (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/late.jpg'$q$, '42501');
select pg_temp.ok(pg_temp.affected('delete from public.photos') = 0, 'после сдачи агент не удаляет фото');
select pg_temp.ok(not exists (select 1 from storage.objects where bucket_id = 'reports'
    and public.agent_can_edit(public.storage_assignment(name)) and public.own_report_file(name)),
  'после сдачи агент не удаляет файл');
select pg_temp.ok(pg_temp.affected($q$update storage.objects set updated_at = now() where bucket_id = 'reports'$q$) = 0,
  'после сдачи агент не перезаписывает файл');

-- Куратор задания видит, но не меняет.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 1, 'куратор задания видит фото');
select pg_temp.ok(pg_temp.visible($q$select count(*)::int from storage.objects where bucket_id = 'reports'$q$) = 2,
  'куратор задания видит все файлы отчёта');
select pg_temp.ok(pg_temp.affected('delete from public.photos') = 0, 'куратор не удаляет фото');
select pg_temp.ok(not exists (select 1 from storage.objects where bucket_id = 'reports'
    and public.agent_can_edit(public.storage_assignment(name)) and public.own_report_file(name)),
  'куратор не удаляет файл');
select pg_temp.fails($q$insert into public.photos (report_id, question_id, storage_path)
  select (select id from r), (select id from q),
    (select t1 from t)::text || '/20000000-0000-0000-0000-000000000001/c.jpg'$q$, '42501');

-- Второй куратор того же города и куратор другого города — не видят.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 0, 'второй куратор Бишкека не видит фото');
select pg_temp.ok(pg_temp.visible($q$select count(*)::int from storage.objects where bucket_id = 'reports'$q$) = 0,
  'второй куратор Бишкека не видит файл');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 0, 'куратор Оша не видит фото');
select pg_temp.ok(pg_temp.visible($q$select count(*)::int from storage.objects where bucket_id = 'reports'$q$) = 0,
  'куратор Оша не видит файл');

-- Админ видит всё.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 1, 'админ видит фото');
select pg_temp.ok(pg_temp.visible($q$select count(*)::int from storage.objects where bucket_id = 'reports'$q$) = 2,
  'админ видит все файлы');

-- ─── Возврат на доработку: агент снова добавляет и удаляет ───────────────────

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_return', 'Переснимите блюдо');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
insert into public.photos (id, report_id, question_id, storage_path)
select (select other from p), (select id from r), (select id from q),
  (select t1 from t)::text || '/30000000-0000-0000-0000-000000000001/' || (select other from p)::text || '.jpg';
select pg_temp.ok(pg_temp.affected('delete from public.photos where id = (select id from p)') = 1,
  'на доработке агент удаляет фото');
select pg_temp.ok(pg_temp.visible('select count(*)::int from public.photos') = 1, 'на доработке осталось новое фото');

reset role;

-- ─── Хранилище ───────────────────────────────────────────────────────────────

select pg_temp.ok((select allowed_mime_types @> array['image/jpeg']
                     and not allowed_mime_types && array['image/heic', 'image/gif', 'application/pdf', 'image/svg+xml']
                   from storage.buckets where id = 'reports'),
  'хранилище принимает JPEG и не принимает HEIC, GIF, PDF, SVG');
select pg_temp.ok((select not public from storage.buckets where id = 'reports'), 'хранилище закрытое');

rollback;

\echo photos access tests: ok
