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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to authenticated;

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

rollback;

\echo catalog tests: ok
