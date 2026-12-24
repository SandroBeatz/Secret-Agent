-- Логотип бренда (docs/SPEC.md, раздел 9): файл в хранилище brand-logos, путь в brands.logo_path.
-- Меняет только админ сети; видят те, кто ведёт справочник или отчёты заведениям, и управляющий
-- заведения этого бренда. venue_report_logo отдаёт логотип только тому, кто видит отчёт.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/brand_logos.test.sql (на базе с seed.sql, всё откатывается)

begin;
-- Настоящий Supabase запрещает DELETE в storage.objects мимо Storage API (storage.protect_delete);
-- API включает этот флаг сам. Здесь его включаем, чтобы проверять политики удаления.
set local storage.allow_delete_query = 'true';

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.fails(sql text, code text, label text) returns void
language plpgsql as $$
begin
  execute sql;
  raise exception 'Не выполнено: % (ошибки не было)', label;
exception when others then
  if sqlstate <> code then
    raise exception 'Не выполнено: % (код %: %)', label, sqlstate, sqlerrm;
  end if;
end $$;

create function pg_temp.rows(sql text) returns int
language plpgsql as $$
declare
  n int;
begin
  execute sql;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text, text),
  pg_temp.rows(text) to authenticated, anon;

-- ─── Хранилище и столбец ────────────────────────────────────────────────────

select pg_temp.ok((select not public and file_size_limit = 1048576
    and allowed_mime_types = array['image/png', 'image/jpeg']
  from storage.buckets where id = 'brand-logos'),
  'хранилище закрытое, до 1 МБ, только PNG и JPEG (их встраивает PDF)');
select pg_temp.ok((select logo_path is null from public.brands
  where id = 'b0000000-0000-0000-0000-000000000002'), 'у бренда без логотипа — null');
select pg_temp.fails($q$update public.brands set logo_path = 'b0000000-0000-0000-0000-000000000001/x.png'
  where id = 'b0000000-0000-0000-0000-000000000002'$q$, '23514', 'путь логотипа — только в папке своего бренда');
select pg_temp.fails($q$update public.brands set logo_path = 'x.png'
  where id = 'b0000000-0000-0000-0000-000000000002'$q$, '23514', 'путь без папки бренда не принимается');

-- ─── Данные ─────────────────────────────────────────────────────────────────

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'city.bishkek@example.com'),
  ('50000000-0000-0000-0000-000000000001', 'manager@example.com'),
  ('50000000-0000-0000-0000-000000000002', 'other-manager@example.com');
insert into public.profiles (id, role, full_name, email, city_id) values
  ('60000000-0000-0000-0000-000000000001', 'city_admin', 'Админ Бишкека', 'city.bishkek@example.com',
   'c0000000-0000-0000-0000-000000000001');
insert into public.profiles (id, role, full_name, email) values
  ('50000000-0000-0000-0000-000000000001', 'manager', 'Управляющий Навата', 'manager@example.com'),
  ('50000000-0000-0000-0000-000000000002', 'manager', 'Управляющий Капито', 'other-manager@example.com');
-- Локация 1 — Нават в Бишкеке, локация 2 — Капито в Бишкеке, локация 4 — Нават в Оше.
insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000002');

update public.brands set logo_path = 'b0000000-0000-0000-0000-000000000001/navat.png'
where id = 'b0000000-0000-0000-0000-000000000001';
insert into storage.objects (bucket_id, name) values
  ('brand-logos', 'b0000000-0000-0000-0000-000000000001/navat.png'),
  ('brand-logos', 'b0000000-0000-0000-0000-000000000002/kapito.png');

set local session_replication_role = replica;
insert into public.venue_reports (id, location_id, month, status, snapshot, sent_at, manager_email, reviewed) values
  -- Нават, Бишкек: отправлен и черновик.
  ('e7000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001', '2021-04-01',
   'sent', '{"percent": 80, "visits": [], "notes": []}', '2021-05-02 10:00+06', 'a@example.com', true),
  ('e7000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000001', '2021-05-01',
   'draft', null, null, null, false),
  -- Капито, Бишкек: отправлен, логотипа нет.
  ('e7000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000002', '2021-04-01',
   'sent', '{"percent": 50, "visits": [], "notes": []}', '2021-05-02 10:00+06', 'b@example.com', true),
  -- Нават, Ош.
  ('e7000000-0000-0000-0000-000000000004', '10c00000-0000-0000-0000-000000000004', '2021-04-01',
   'sent', '{"percent": 70, "visits": [], "notes": []}', '2021-05-02 10:00+06', 'c@example.com', true);
set local session_replication_role = origin;

create temp table vr on commit drop as select * from (values
  ('e7000000-0000-0000-0000-000000000001'::uuid, 'navat_sent'),
  ('e7000000-0000-0000-0000-000000000002'::uuid, 'navat_draft'),
  ('e7000000-0000-0000-0000-000000000003'::uuid, 'kapito'),
  ('e7000000-0000-0000-0000-000000000004'::uuid, 'navat_osh')) v (id, k);
grant select on vr to authenticated, anon;

create function pg_temp.logo(k text) returns text
language sql as $$ select public.venue_report_logo((select id from vr where vr.k = logo.k)) $$;
grant execute on function pg_temp.logo(text) to authenticated, anon;

create function pg_temp.files() returns text[]
language sql as $$
  select coalesce(array_agg(name order by name), '{}') from storage.objects where bucket_id = 'brand-logos'
$$;
grant execute on function pg_temp.files() to authenticated, anon;

-- ─── Админ сети: всё ────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

select pg_temp.ok(pg_temp.files() = array['b0000000-0000-0000-0000-000000000001/navat.png',
  'b0000000-0000-0000-0000-000000000002/kapito.png'], 'админ видит все логотипы');
select pg_temp.ok(pg_temp.rows($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-000000000003/sky.png')$q$) = 1, 'админ загружает логотип');
select pg_temp.ok(pg_temp.rows($q$update public.brands
  set logo_path = 'b0000000-0000-0000-0000-000000000003/sky.png'
  where id = 'b0000000-0000-0000-0000-000000000003'$q$) = 1, 'админ ставит логотип бренду');
select pg_temp.ok(pg_temp.logo('navat_sent') = 'b0000000-0000-0000-0000-000000000001/navat.png'
  and pg_temp.logo('navat_draft') = 'b0000000-0000-0000-0000-000000000001/navat.png'
  and pg_temp.logo('navat_osh') = 'b0000000-0000-0000-0000-000000000001/navat.png',
  'админ получает логотип бренда любого отчёта');
select pg_temp.ok(pg_temp.logo('kapito') is null, 'у Капито логотипа нет — null');
select pg_temp.ok(public.venue_report_logo(gen_random_uuid()) is null, 'нет отчёта — null');
reset role;

-- Удалять и переименовывать файлы (через API хранилища) — то же право, что править бренд.
select pg_temp.ok((select array_agg(cmd::text order by cmd) from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'brand_logos_%')
  = array['DELETE', 'INSERT', 'SELECT', 'UPDATE'], 'у логотипов четыре политики');
select pg_temp.ok((select bool_and(coalesce(qual, '') || coalesce(with_check, '')
    like '%has_permission(''catalog.manage''%my_scope_city() IS NULL%')
  from pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname in ('brand_logos_insert', 'brand_logos_update', 'brand_logos_delete')),
  'загрузка, замена и удаление — только у ведущего справочник без границы города');

-- ─── Админ города: видит, но не меняет ──────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';

select pg_temp.ok(cardinality(pg_temp.files()) = 3, 'админ города видит логотипы (бренды общие)');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-000000000002/mine.png')$q$, '42501',
  'админ города логотип не загружает');
select pg_temp.ok(pg_temp.rows($q$update public.brands set logo_path = null$q$) = 0,
  'админ города логотип бренда не меняет');
select pg_temp.ok(pg_temp.logo('navat_sent') = 'b0000000-0000-0000-0000-000000000001/navat.png',
  'логотип отчёта своего города');
select pg_temp.ok(pg_temp.logo('navat_osh') is null, 'логотип отчёта чужого города — null');
reset role;

-- ─── Управляющий: логотип бренда своего заведения ───────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';

select pg_temp.ok(pg_temp.files() = array['b0000000-0000-0000-0000-000000000001/navat.png'],
  'управляющий Навата видит только логотип Навата');
select pg_temp.ok(pg_temp.logo('navat_sent') = 'b0000000-0000-0000-0000-000000000001/navat.png',
  'в отправленном отчёте своего заведения — логотип');
select pg_temp.ok(pg_temp.logo('navat_draft') is null, 'черновик ему не виден — null');
select pg_temp.ok(pg_temp.logo('navat_osh') is null and pg_temp.logo('kapito') is null,
  'чужие отчёты, даже того же бренда, — null');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-000000000001/x.png')$q$, '42501',
  'управляющий логотип не загружает');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.files() = array['b0000000-0000-0000-0000-000000000002/kapito.png'],
  'управляющий Капито видит только логотип Капито');
select pg_temp.ok(pg_temp.logo('kapito') is null, 'у Капито логотипа в бренде нет — null');
reset role;

-- Отключённый управляющий не видит ничего.
update public.profiles set status = 'deactivated' where id = '50000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';
select pg_temp.ok(cardinality(pg_temp.files()) = 0 and pg_temp.logo('navat_sent') is null,
  'отключённому управляющему логотипы не видны');
reset role;

-- ─── Куратор и агент: логотип им не нужен ───────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(cardinality(pg_temp.files()) = 0, 'куратор логотипов не видит');
select pg_temp.ok(pg_temp.logo('navat_sent') is null, 'куратору venue_report_logo — null');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-000000000001/x.png')$q$, '42501',
  'куратор логотип не загружает');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(cardinality(pg_temp.files()) = 0, 'агент логотипов не видит');
select pg_temp.ok(pg_temp.logo('navat_sent') is null, 'агенту venue_report_logo — null');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-000000000001/x.png')$q$, '42501',
  'агент логотип не загружает');
reset role;

-- Без входа функции не вызываются.
set local role anon;
select pg_temp.fails($q$select public.venue_report_logo('e7000000-0000-0000-0000-000000000001')$q$,
  '42501', 'anon не вызывает venue_report_logo');
select pg_temp.fails($q$select public.brand_logo_readable('b0000000-0000-0000-0000-000000000001/navat.png')$q$,
  '42501', 'anon не вызывает brand_logo_readable');
reset role;

-- ─── Запись файлов строками, а не текстом политик ───────────────────────────
-- Каждой роли, кроме админа сети, замена (update) и удаление (delete) файла не дают ни строки,
-- а загрузка — отказ. Админу сети — да. Перед проверкой включаем управляющего обратно.
update public.profiles set status = 'active' where id = '50000000-0000-0000-0000-000000000001';

-- Админ города Оша: чужой город для отчётов Бишкека, бренды те же.
insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000002', 'city.osh@example.com'),
  ('50000000-0000-0000-0000-000000000003', 'osh-manager@example.com');
insert into public.profiles (id, role, full_name, email, city_id) values
  ('60000000-0000-0000-0000-000000000002', 'city_admin', 'Админ Оша', 'city.osh@example.com',
   'c0000000-0000-0000-0000-000000000002');
insert into public.profiles (id, role, full_name, email) values
  ('50000000-0000-0000-0000-000000000003', 'manager', 'Управляющий Навата в Оше', 'osh-manager@example.com');
insert into public.manager_locations values
  ('50000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000004');

create temp table outsiders on commit drop as select * from (values
  ('60000000-0000-0000-0000-000000000001'::uuid, 'админ Бишкека'),
  ('60000000-0000-0000-0000-000000000002'::uuid, 'админ Оша'),
  ('50000000-0000-0000-0000-000000000001'::uuid, 'управляющий Навата'),
  ('50000000-0000-0000-0000-000000000003'::uuid, 'управляющий Навата в Оше'),
  ('20000000-0000-0000-0000-000000000001'::uuid, 'куратор Бишкека'),
  ('20000000-0000-0000-0000-000000000002'::uuid, 'второй куратор Бишкека'),
  ('20000000-0000-0000-0000-000000000003'::uuid, 'куратор Оша'),
  ('30000000-0000-0000-0000-000000000001'::uuid, 'агент')) v (id, who);

do $$
declare
  u record;
begin
  for u in select * from outsiders loop
    perform set_config('request.jwt.claim.sub', u.id::text, true);
    set local role authenticated;
    perform pg_temp.ok(pg_temp.rows($q$update storage.objects set name = name
      where bucket_id = 'brand-logos'$q$) = 0, u.who || ': файл логотипа не заменяет');
    perform pg_temp.ok(pg_temp.rows($q$delete from storage.objects
      where bucket_id = 'brand-logos'$q$) = 0, u.who || ': файл логотипа не удаляет');
    perform pg_temp.fails($q$insert into storage.objects (bucket_id, name)
      values ('brand-logos', 'b0000000-0000-0000-0000-000000000001/evil.png')$q$, '42501',
      u.who || ': логотип не загружает');
    perform pg_temp.ok(pg_temp.rows($q$update public.brands set logo_path = null$q$) = 0,
      u.who || ': логотип бренда в справочнике не меняет');
    reset role;
  end loop;
end $$;
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'brand-logos') = 3
  and (select logo_path from public.brands where id = 'b0000000-0000-0000-0000-000000000001')
      = 'b0000000-0000-0000-0000-000000000001/navat.png',
  'после попыток посторонних файлы и пути на месте');

-- Админ Оша: логотипы видит (бренды общие), а логотип отчёта Бишкека — нет, Оша — да.
set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
select pg_temp.ok(cardinality(pg_temp.files()) = 3, 'админ Оша видит логотипы брендов');
select pg_temp.ok(pg_temp.logo('navat_sent') is null and pg_temp.logo('kapito') is null,
  'админ Оша: логотип отчёта Бишкека — null');
select pg_temp.ok(pg_temp.logo('navat_osh') = 'b0000000-0000-0000-0000-000000000001/navat.png',
  'админ Оша: логотип отчёта своего города');
reset role;

-- Управляющий Навата в Оше: файл бренда Навата видит, но логотип — только по своему отчёту.
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.files() = array['b0000000-0000-0000-0000-000000000001/navat.png'],
  'управляющий Навата в Оше видит логотип своего бренда и только его');
select pg_temp.ok(pg_temp.logo('navat_osh') = 'b0000000-0000-0000-0000-000000000001/navat.png',
  'управляющий Оша: логотип своего отправленного отчёта');
select pg_temp.ok(pg_temp.logo('navat_sent') is null,
  'управляющий Оша: отчёт Бишкека того же бренда — null');
reset role;

-- Без входа: файлов не видно, загрузить нельзя.
set local role anon;
select pg_temp.ok(pg_temp.rows($q$select 1 from storage.objects where bucket_id = 'brand-logos'$q$) = 0,
  'без входа логотипов не видно');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-000000000001/anon.png')$q$, '42501',
  'без входа логотип не загружается');
select pg_temp.ok(pg_temp.rows($q$delete from storage.objects where bucket_id = 'brand-logos'$q$) = 0,
  'без входа логотип не удаляется');
reset role;

-- ─── Админ сети: замена и удаление; логотип текущий и в отправленном отчёте ──

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.rows($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-000000000001/navat-2.png')$q$) = 1,
  'админ загружает новый логотип Навата');
select pg_temp.ok(pg_temp.rows($q$update public.brands
  set logo_path = 'b0000000-0000-0000-0000-000000000001/navat-2.png'
  where id = 'b0000000-0000-0000-0000-000000000001'$q$) = 1, 'админ меняет путь логотипа');
select pg_temp.ok(pg_temp.rows($q$delete from storage.objects where bucket_id = 'brand-logos'
  and name = 'b0000000-0000-0000-0000-000000000001/navat.png'$q$) = 1, 'админ удаляет старый файл');
select pg_temp.ok(pg_temp.logo('navat_sent') = 'b0000000-0000-0000-0000-000000000001/navat-2.png',
  'в уже отправленном отчёте — новый логотип (оформление, а не снимок)');
select pg_temp.ok(pg_temp.rows($q$update storage.objects set name = name
  where bucket_id = 'brand-logos' and name like 'b0000000-0000-0000-0000-000000000003/%'$q$) = 1,
  'админ заменяет файл');
select pg_temp.ok(pg_temp.rows($q$update public.brands set logo_path = null
  where id = 'b0000000-0000-0000-0000-000000000001'$q$) = 1, 'админ убирает логотип у бренда');
select pg_temp.ok(pg_temp.logo('navat_sent') is null and pg_temp.logo('navat_osh') is null,
  'логотип убран — в отчётах null, название текстом');
reset role;

-- Управляющий видит только что загруженный файл своего бренда — по папке, а не по logo_path.
set local role authenticated;
set local request.jwt.claim.sub = '50000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.files() = array['b0000000-0000-0000-0000-000000000001/navat-2.png'],
  'управляющий Навата видит новый файл Навата, старого уже нет');
select pg_temp.ok(pg_temp.logo('navat_sent') is null, 'управляющему после удаления логотипа — null');
reset role;

-- Новый бренд с логотипом: файл в папке ещё не созданного бренда (id задаёт клиент), потом
-- строка; удаление бренда без локаций уходит, файл клиент удаляет отдельно.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.rows($q$insert into storage.objects (bucket_id, name)
  values ('brand-logos', 'b0000000-0000-0000-0000-0000000000aa/new.png')$q$) = 1,
  'файл нового бренда загружается до записи бренда');
select pg_temp.ok(pg_temp.rows($q$insert into public.brands (id, name, check_limit, logo_path)
  values ('b0000000-0000-0000-0000-0000000000aa', 'Новый бренд', 2000,
          'b0000000-0000-0000-0000-0000000000aa/new.png')$q$) = 1, 'новый бренд сразу с логотипом');
select pg_temp.ok(pg_temp.rows($q$delete from public.brands
  where id = 'b0000000-0000-0000-0000-0000000000aa'$q$) = 1, 'бренд с логотипом удаляется');
select pg_temp.ok(pg_temp.rows($q$delete from storage.objects where bucket_id = 'brand-logos'
  and name = 'b0000000-0000-0000-0000-0000000000aa/new.png'$q$) = 1, 'и его файл удаляется');
reset role;

rollback;
\echo 'brand_logos tests: ok'
