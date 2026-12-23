-- Справочники (#10): что делает база, когда админ правит их с экрана.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/catalog.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

-- Запрос падает с ошибкой с кодом sqlstate.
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

-- Сколько строк затронул запрос: RLS отфильтровывает чужую запись молча, без ошибки.
create function pg_temp.rows(statement text) returns int
language plpgsql as $$
declare
  n int;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text), pg_temp.rows(text)
to anon, authenticated;

-- Админ.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- Экран читает всё одним заходом, включая число вопросов в категории и людей по городам.
select pg_temp.ok((select count(*) from public.categories c, lateral (select count(*) n from public.questions q where q.category_id = c.id) x where x.n > 0) > 0,
  'админ видит число вопросов в категориях');
select pg_temp.ok((select count(*) from public.profiles where role in ('curator', 'agent')) = 7,
  'админ видит кураторов и агентов всех городов');

-- Записи, на которые ссылаются, не удаляются (код 23503 — экран объясняет почему).
select pg_temp.fails($q$delete from public.locations where id = '10c00000-0000-0000-0000-000000000001'$q$, '23503');
select pg_temp.fails($q$delete from public.brands where id = 'b0000000-0000-0000-0000-000000000001'$q$, '23503');
select pg_temp.fails($q$delete from public.cities where id = 'c0000000-0000-0000-0000-000000000001'$q$, '23503');
select pg_temp.fails($q$delete from public.categories where id = 'ca000000-0000-0000-0000-000000000001'$q$, '23503');

-- Категорию с вопросами можно скрыть.
update public.categories set is_active = false where id = 'ca000000-0000-0000-0000-000000000001';
select pg_temp.ok(not (select is_active from public.categories where id = 'ca000000-0000-0000-0000-000000000001'),
  'категория скрыта');

-- Повторы: город и бренд по названию, категория по коду (23505).
select pg_temp.fails($q$insert into public.cities (name) values ('Ош')$q$, '23505');
select pg_temp.fails($q$insert into public.brands (name) values ('Нават')$q$, '23505');
select pg_temp.fails($q$insert into public.categories (code, name) values ('СО', 'Ещё одна')$q$, '23505');

-- Новый город, бренд и локация: куратора в новом городе нет — локация без куратора.
insert into public.cities (id, name) values ('c0000000-0000-0000-0000-0000000000a1', 'Каракол');
insert into public.brands (id, name, check_limit, visit_requirements)
values ('b0000000-0000-0000-0000-0000000000a1', 'Новый бренд', 1200, '{"Прийти вдвоём"}');
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000a1', 'c0000000-0000-0000-0000-0000000000a1',
        'b0000000-0000-0000-0000-0000000000a1', 'Торговая, 1');
select pg_temp.ok((select curator_id is null from public.locations where id = '10c00000-0000-0000-0000-0000000000a1'),
  'в городе без кураторов локация без куратора');

-- В Оше куратор один: он подставляется сам.
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000a2', 'c0000000-0000-0000-0000-000000000002',
        'b0000000-0000-0000-0000-0000000000a1', 'Ленина, 33');
select pg_temp.ok((select curator_id from public.locations where id = '10c00000-0000-0000-0000-0000000000a2')
  = '20000000-0000-0000-0000-000000000003', 'единственный куратор города подставлен сам');

-- В Бишкеке кураторов двое: никто не подставляется.
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000a3', 'c0000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-0000000000a1', 'Манаса, 40');
select pg_temp.ok((select curator_id is null from public.locations where id = '10c00000-0000-0000-0000-0000000000a3'),
  'из двух кураторов база не выбирает');

-- Куратор другого города не годится (23514).
select pg_temp.fails($q$update public.locations set curator_id = '20000000-0000-0000-0000-000000000003'
  where id = '10c00000-0000-0000-0000-0000000000a3'$q$, '23514');

-- Отрицательный лимит не принимается, пустой — как у бренда.
select pg_temp.fails($q$update public.locations set check_limit = -1 where id = '10c00000-0000-0000-0000-0000000000a3'$q$, '23514');
update public.locations set check_limit = null, status = 'paused' where id = '10c00000-0000-0000-0000-0000000000a3';

-- Свежую локацию и город без ссылок удалить можно.
delete from public.locations where id in ('10c00000-0000-0000-0000-0000000000a1', '10c00000-0000-0000-0000-0000000000a2', '10c00000-0000-0000-0000-0000000000a3');
delete from public.brands where id = 'b0000000-0000-0000-0000-0000000000a1';
delete from public.cities where id = 'c0000000-0000-0000-0000-0000000000a1';
select pg_temp.ok(not exists (select 1 from public.cities where name = 'Каракол'), 'город удалён');

-- Куратор справочники не меняет: RLS тихо отфильтровывает запись.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
update public.brands set check_limit = 1 where id = 'b0000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.ok((select check_limit from public.brands where id = 'b0000000-0000-0000-0000-000000000001') = 2000,
  'куратор не меняет лимит бренда');

-- ─── Кто может править справочники (права проверяет база, а не кнопка) ─────────
-- Люди из seed.sql: куратор Бишкек первый 20…01, второй куратор того же города 20…02,
-- куратор Оша 20…03, агент 30…01 (задание в локации 1).

-- Записи без ссылок: если RLS пропустит запись, удаление пройдёт, а не упрётся в 23503.
insert into public.cities (id, name) values ('c0000000-0000-0000-0000-0000000000b1', 'Талас');
insert into public.locations (id, city_id, brand_id, address, curator_id)
values ('10c00000-0000-0000-0000-0000000000b1', 'c0000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001', 'Свободная, 2', '20000000-0000-0000-0000-000000000001');

-- Попытки чтения и записи от имени текущего пользователя. Вставка — отказ 42501,
-- правка и удаление — ноль строк (свои локации куратор видит, но править не может).
create function pg_temp.cannot_write(who text) returns void
language plpgsql as $$
begin
  perform pg_temp.fails($q$insert into public.cities (name) values ('Чужой город')$q$, '42501');
  perform pg_temp.fails($q$insert into public.brands (name) values ('Чужой бренд')$q$, '42501');
  perform pg_temp.fails($q$insert into public.categories (code, name) values ('ЧК', 'Чужая')$q$, '42501');
  perform pg_temp.fails($q$insert into public.locations (city_id, brand_id, address, curator_id)
    values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
            'Чужая, 1', '20000000-0000-0000-0000-000000000001')$q$, '42501');

  perform pg_temp.ok(pg_temp.rows($q$update public.cities set name = name || '!'$q$) = 0,
    who || ': не переименовывает города');
  perform pg_temp.ok(pg_temp.rows($q$update public.brands set check_limit = 1, visit_requirements = '{}'$q$) = 0,
    who || ': не меняет лимит и требования бренда');
  perform pg_temp.ok(pg_temp.rows($q$update public.categories set is_active = not is_active$q$) = 0,
    who || ': не скрывает категории');
  perform pg_temp.ok(pg_temp.rows($q$update public.locations set check_limit = 1, status = 'paused',
    curator_id = '20000000-0000-0000-0000-000000000001'$q$) = 0,
    who || ': не меняет локации, даже свои');

  perform pg_temp.ok(pg_temp.rows($q$delete from public.cities where id = 'c0000000-0000-0000-0000-0000000000b1'$q$) = 0,
    who || ': не удаляет город');
  perform pg_temp.ok(pg_temp.rows($q$delete from public.locations where id = '10c00000-0000-0000-0000-0000000000b1'$q$) = 0,
    who || ': не удаляет локацию');
  perform pg_temp.ok(pg_temp.rows($q$delete from public.categories where id = 'ca000000-0000-0000-0000-000000000004'$q$) = 0,
    who || ': не удаляет категорию без вопросов');
end $$;
grant execute on function pg_temp.cannot_write(text) to authenticated;

-- Ничего из попыток ниже не должно дойти до базы: проверяем от имени владельца.
create function pg_temp.catalog_untouched(who text) returns void
language plpgsql as $$
begin
  perform pg_temp.ok((select count(*) from public.cities where name like 'Чуж%' or name like '%!') = 0
    and exists (select 1 from public.cities where id = 'c0000000-0000-0000-0000-0000000000b1'),
    who || ': города не изменились');
  perform pg_temp.ok((select count(*) from public.brands where check_limit = 1 or name = 'Чужой бренд') = 0
    and (select visit_requirements from public.brands where id = 'b0000000-0000-0000-0000-000000000001')
        = '{"Заказать горячее, десерт и напиток"}',
    who || ': бренды не изменились');
  perform pg_temp.ok((select count(*) from public.categories where code = 'ЧК') = 0
    and (select is_active from public.categories where id = 'ca000000-0000-0000-0000-000000000002')
    and exists (select 1 from public.categories where id = 'ca000000-0000-0000-0000-000000000004'),
    who || ': категории не изменились');
  perform pg_temp.ok((select count(*) from public.locations where check_limit = 1 or status = 'paused'
      or address = 'Чужая, 1') = 0
    and exists (select 1 from public.locations where id = '10c00000-0000-0000-0000-0000000000b1')
    and (select curator_id from public.locations where id = '10c00000-0000-0000-0000-000000000003')
        = '20000000-0000-0000-0000-000000000002',
    who || ': локации не изменились');
end $$;

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.cannot_write('куратор Бишкека');
-- Общие справочники куратор читает целиком, локации — только свои.
select pg_temp.ok((select count(*) from public.cities) = 3 and (select count(*) from public.brands) = 3
  and (select count(*) from public.categories) = 4, 'куратор читает города, бренды и категории сети');
select pg_temp.ok((select array_agg(id order by id) from public.locations)
  = array['10c00000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000002',
          '10c00000-0000-0000-0000-0000000000b1']::uuid[],
  'куратор видит только закреплённые за ним локации');
reset role;
select pg_temp.catalog_untouched('куратор Бишкека');

-- Второй куратор того же города не видит и не правит локации первого.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.cannot_write('второй куратор Бишкека');
select pg_temp.ok((select array_agg(id) from public.locations)
  = array['10c00000-0000-0000-0000-000000000003']::uuid[], 'второй куратор видит только свою локацию');
reset role;
select pg_temp.catalog_untouched('второй куратор Бишкека');

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.cannot_write('куратор Оша');
select pg_temp.ok(not exists (select 1 from public.locations
  where city_id = 'c0000000-0000-0000-0000-000000000001'), 'куратор Оша не видит локации Бишкека');
reset role;
select pg_temp.catalog_untouched('куратор Оша');

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.cannot_write('агент');
select pg_temp.ok((select array_agg(id) from public.locations)
  = array['10c00000-0000-0000-0000-000000000001']::uuid[], 'агент видит только локацию своего задания');
reset role;
select pg_temp.catalog_untouched('агент');

-- Гость без входа: ни читать, ни писать.
set local role anon;
select pg_temp.fails($q$select * from public.locations$q$, '42501');
select pg_temp.fails($q$select * from public.brands$q$, '42501');
select pg_temp.fails($q$insert into public.cities (name) values ('Чужой город')$q$, '42501');
select pg_temp.fails($q$update public.brands set check_limit = 1$q$, '42501');
select pg_temp.fails($q$delete from public.categories where id = 'ca000000-0000-0000-0000-000000000004'$q$, '42501');
reset role;
select pg_temp.catalog_untouched('гость');

-- Отключённый админ теряет право catalog.manage.
update public.profiles set status = 'deactivated' where id = '10000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.cannot_write('отключённый админ');
reset role;
select pg_temp.catalog_untouched('отключённый админ');
update public.profiles set status = 'active' where id = '10000000-0000-0000-0000-000000000001';

-- ─── Ответственный куратор локации (SPEC, раздел 2) ──────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- Куратором может быть только куратор того же города.
select pg_temp.fails($q$insert into public.locations (city_id, brand_id, address, curator_id)
  values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'Киевская, 3',
          '20000000-0000-0000-0000-000000000003')$q$, '23514');
select pg_temp.fails($q$insert into public.locations (city_id, brand_id, address, curator_id)
  values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'Киевская, 3',
          '30000000-0000-0000-0000-000000000001')$q$, '23514');

-- Из двух кураторов админ выбирает сам, база выбор не меняет.
insert into public.locations (id, city_id, brand_id, address, curator_id)
values ('10c00000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002', 'Киевская, 3', '20000000-0000-0000-0000-000000000002');
select pg_temp.ok((select curator_id from public.locations where id = '10c00000-0000-0000-0000-0000000000c1')
  = '20000000-0000-0000-0000-000000000002', 'выбранный админом куратор сохранён');

-- Локация переезжает в другой город: прежний куратор не годится, без куратора — подставится
-- единственный куратор нового города.
select pg_temp.fails($q$update public.locations set city_id = 'c0000000-0000-0000-0000-000000000002'
  where id = '10c00000-0000-0000-0000-0000000000c1'$q$, '23514');
update public.locations set city_id = 'c0000000-0000-0000-0000-000000000002', curator_id = null
where id = '10c00000-0000-0000-0000-0000000000c1';
select pg_temp.ok((select curator_id from public.locations where id = '10c00000-0000-0000-0000-0000000000c1')
  = '20000000-0000-0000-0000-000000000003', 'после переезда в Ош куратор Оша подставлен сам');

-- В городе с одним куратором «без куратора» не остаётся и при правке.
update public.locations set curator_id = null where id = '10c00000-0000-0000-0000-000000000004';
select pg_temp.ok((select curator_id from public.locations where id = '10c00000-0000-0000-0000-000000000004')
  = '20000000-0000-0000-0000-000000000003', 'сброс куратора в Оше возвращает единственного куратора');
reset role;

-- Второй куратор Бишкека отключён: активный куратор в городе один.
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.locations (city_id, brand_id, address, curator_id)
  values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003', 'Токтогула, 9',
          '20000000-0000-0000-0000-000000000002')$q$, '23514');
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000c2', 'c0000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000003', 'Токтогула, 9');
select pg_temp.ok((select curator_id from public.locations where id = '10c00000-0000-0000-0000-0000000000c2')
  = '20000000-0000-0000-0000-000000000001', 'отключённый куратор не в счёт: подставлен оставшийся');
-- Экран сохраняет локацию целиком, вместе с прежним (уже отключённым) куратором: правка проходит.
update public.locations
set city_id = 'c0000000-0000-0000-0000-000000000001', curator_id = '20000000-0000-0000-0000-000000000002',
    status = 'paused', check_limit = null
where id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok((select status = 'paused' and curator_id = '20000000-0000-0000-0000-000000000002'
  from public.locations where id = '10c00000-0000-0000-0000-000000000003'),
  'локацию отключённого куратора можно поставить на паузу, не меняя куратора');
-- Новым ответственным отключённого назначить нельзя.
select pg_temp.fails($q$update public.locations set curator_id = '20000000-0000-0000-0000-000000000002'
  where id = '10c00000-0000-0000-0000-000000000001'$q$, '23514');
reset role;

-- Куратор Оша отключён: в Оше кураторов нет, новая локация остаётся без куратора.
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000003';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000c3', 'c0000000-0000-0000-0000-000000000002',
        'b0000000-0000-0000-0000-000000000002', 'Курманжан Датки, 4');
select pg_temp.ok((select curator_id is null from public.locations where id = '10c00000-0000-0000-0000-0000000000c3'),
  'в городе без активных кураторов локация без куратора');

-- ─── Статусы локации и категории ─────────────────────────────────────────────

update public.locations set status = 'paused' where id = '10c00000-0000-0000-0000-000000000001';
update public.locations set status = 'active' where id = '10c00000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'active' from public.locations where id = '10c00000-0000-0000-0000-000000000001'),
  'локация: активна → пауза → снова активна');
select pg_temp.fails($q$update public.locations set status = 'closed' where id = '10c00000-0000-0000-0000-000000000001'$q$, '22P02');
select pg_temp.fails($q$update public.locations set status = null where id = '10c00000-0000-0000-0000-000000000001'$q$, '23502');
update public.categories set is_active = true where id = 'ca000000-0000-0000-0000-000000000001';
select pg_temp.ok((select is_active from public.categories where id = 'ca000000-0000-0000-0000-000000000001'),
  'скрытую категорию можно вернуть');
select pg_temp.fails($q$update public.categories set is_active = null where id = 'ca000000-0000-0000-0000-000000000001'$q$, '23502');

-- ─── Лимит чека (SPEC, раздел 7) ─────────────────────────────────────────────

-- У бренда лимит обязателен и не отрицателен.
select pg_temp.fails($q$update public.brands set check_limit = null where id = 'b0000000-0000-0000-0000-000000000001'$q$, '23502');
select pg_temp.fails($q$update public.brands set check_limit = -1 where id = 'b0000000-0000-0000-0000-000000000001'$q$, '23514');
reset role;

-- Задание берёт лимит локации, а пустой — с бренда (seed: локация 1 Нават 2000 → пусто,
-- локация 2 — свой 2500, локация 3 Скайберри 1500 → пусто).
select pg_temp.ok((select check_limit from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001') = 2000,
  'пустой лимит локации — лимит бренда 2000');
select pg_temp.ok((select check_limit from public.assignments where location_id = '10c00000-0000-0000-0000-000000000002') = 2500,
  'свой лимит локации важнее бренда');
select pg_temp.ok((select check_limit from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003') = 1500,
  'лимит другого бренда');
-- Лимит 0 у локации — это ноль, а не «как у бренда».
update public.locations set check_limit = 0 where id = '10c00000-0000-0000-0000-0000000000b1';
insert into public.assignments (period_id, location_id)
select period_id, '10c00000-0000-0000-0000-0000000000b1' from public.assignments
where location_id = '10c00000-0000-0000-0000-000000000001';
select pg_temp.ok((select check_limit from public.assignments where location_id = '10c00000-0000-0000-0000-0000000000b1') = 0,
  'лимит 0 у локации не заменяется лимитом бренда');

-- ─── Что нельзя удалить ──────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
-- Локация, где есть только задание из плана (без агента), тоже в заданиях.
select pg_temp.fails($q$delete from public.locations where id = '10c00000-0000-0000-0000-000000000002'$q$, '23503');
-- Локация на паузе с заданием — тоже нет.
select pg_temp.fails($q$delete from public.locations where id = '10c00000-0000-0000-0000-000000000003'$q$, '23503');
-- Бренд, у которого есть локация без заданий, и город, где есть только локация.
insert into public.brands (id, name) values ('b0000000-0000-0000-0000-0000000000b1', 'Бренд без заданий');
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000b2', 'c0000000-0000-0000-0000-0000000000b1',
        'b0000000-0000-0000-0000-0000000000b1', 'Ленина, 1');
select pg_temp.fails($q$delete from public.brands where id = 'b0000000-0000-0000-0000-0000000000b1'$q$, '23503');
select pg_temp.fails($q$delete from public.cities where id = 'c0000000-0000-0000-0000-0000000000b1'$q$, '23503');
-- Без ссылок удаляется: локация без заданий, затем бренд и город; категория без вопросов.
select pg_temp.ok(pg_temp.rows($q$delete from public.locations where id = '10c00000-0000-0000-0000-0000000000b2'$q$) = 1,
  'локация без заданий удалена');
select pg_temp.ok(pg_temp.rows($q$delete from public.brands where id = 'b0000000-0000-0000-0000-0000000000b1'$q$) = 1,
  'бренд без локаций удалён');
select pg_temp.ok(pg_temp.rows($q$delete from public.cities where id = 'c0000000-0000-0000-0000-0000000000b1'$q$) = 1,
  'город без локаций и людей удалён');
select pg_temp.ok(pg_temp.rows($q$delete from public.categories where id = 'ca000000-0000-0000-0000-000000000004'$q$) = 1,
  'категория без вопросов удалена');
reset role;

-- Повтор локации (тот же город, бренд и адрес без учёта регистра) — 23505.
select pg_temp.fails($q$insert into public.locations (city_id, brand_id, address)
  values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', '  УЛ. ТЕСТОВАЯ, 1 ')$q$, '23505');
-- Тот же адрес у другого бренда — можно.
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000f7', 'c0000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000002', 'ул. Тестовая, 1');
-- У локации с заданиями город и бренд не меняются, у новой — меняются.
select pg_temp.fails($q$update public.locations set city_id = 'c0000000-0000-0000-0000-000000000002', curator_id = null
  where id = '10c00000-0000-0000-0000-000000000001'$q$, '23514');
select pg_temp.fails($q$update public.locations set brand_id = 'b0000000-0000-0000-0000-000000000003'
  where id = '10c00000-0000-0000-0000-000000000001'$q$, '23514');
update public.locations set brand_id = 'b0000000-0000-0000-0000-000000000003'
where id = '10c00000-0000-0000-0000-0000000000f7';
update public.locations set address = 'ул. Тестовая, 1а' where id = '10c00000-0000-0000-0000-000000000001';
select pg_temp.ok((select address from public.locations where id = '10c00000-0000-0000-0000-000000000001') = 'ул. Тестовая, 1а',
  'адрес локации с заданиями менять можно');

rollback;

\echo catalog tests: ok
