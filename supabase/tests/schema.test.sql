-- Проверки правил схемы (#6). Запускаются на базе с seed.sql, всё откатывается.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/schema.test.sql

begin;

-- Утверждение: выражение бросает ошибку с нужным текстом.
create function pg_temp.throws(statement text, message text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlerrm not like '%' || message || '%' then
      raise exception 'Ожидалась ошибка «%», получена «%»: %', message, sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидалась ошибка «%», но запрос прошёл: %', message, statement;
end $$;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

-- Идентификаторы из seed.sql.
create temp table ids as select
  'c0000000-0000-0000-0000-000000000001'::uuid as bishkek,
  'c0000000-0000-0000-0000-000000000002'::uuid as osh,
  '20000000-0000-0000-0000-000000000001'::uuid as cur_b1,
  '20000000-0000-0000-0000-000000000002'::uuid as cur_b2,
  '20000000-0000-0000-0000-000000000003'::uuid as cur_osh,
  '30000000-0000-0000-0000-000000000001'::uuid as agent_b1,
  '30000000-0000-0000-0000-000000000003'::uuid as agent_b2,
  '30000000-0000-0000-0000-000000000004'::uuid as agent_osh,
  '10c00000-0000-0000-0000-000000000001'::uuid as loc_navat_b,
  '10c00000-0000-0000-0000-000000000002'::uuid as loc_capito_b,
  'b0000000-0000-0000-0000-000000000001'::uuid as brand_navat,
  'a1000000-0000-0000-0000-000000000001'::uuid as version1,
  'a3000000-0000-0000-0000-000000000001'::uuid as q_clean,
  'a3000000-0000-0000-0000-000000000002'::uuid as q_greet,
  'a4000000-0000-0000-0000-000000000013'::uuid as opt_clean3,
  'a4000000-0000-0000-0000-000000000021'::uuid as opt_greet3;

-- ─── Пользователи ────────────────────────────────────────────────────────────

select pg_temp.ok(
  (select city_id from profiles where id = (select agent_osh from ids)) = (select osh from ids),
  'город агента берётся от куратора');

select pg_temp.throws(
  format($q$insert into profiles (id, role, full_name, phone, curator_id)
           values (gen_random_uuid(), 'agent', 'X', '+996000000099', %L)$q$,
         (select agent_b1 from ids)),
  'Куратор агента должен иметь роль куратора');

select pg_temp.throws(
  $q$insert into profiles (id, role, full_name, email) values (gen_random_uuid(), 'curator', 'X', 'x@example.test')$q$,
  'profiles_city_by_role');

-- Админ города (#42), как и куратор, привязан к городу.
select pg_temp.throws(
  $q$insert into profiles (id, role, full_name, email) values (gen_random_uuid(), 'city_admin', 'X', 'x@example.test')$q$,
  'profiles_city_by_role');

select pg_temp.throws(
  $q$update profiles set phone = '0700 123' where role = 'agent'$q$,
  'profiles_phone_check');

-- Куратор переехал — агенты за ним.
select pg_temp.throws(
  format('update profiles set city_id = %L where id = %L', (select osh from ids), (select cur_b2 from ids)),
  'передайте локации');
savepoint curator_moves;
update locations set curator_id = (select cur_b1 from ids) where curator_id = (select cur_b2 from ids);
update profiles set city_id = (select osh from ids) where id = (select cur_b2 from ids);
select pg_temp.ok(
  (select city_id from profiles where id = (select agent_b2 from ids)) = (select osh from ids),
  'агенты переезжают вместе с куратором');
rollback to savepoint curator_moves;

-- ─── Локации и куратор ───────────────────────────────────────────────────────

select pg_temp.ok(
  (select curator_id from locations where id = '10c00000-0000-0000-0000-000000000004')
    = '20000000-0000-0000-0000-000000000003',
  'единственный куратор города подставляется сам');

-- В Бишкеке два куратора — сам не подставляется.
insert into locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000ff', 'c0000000-0000-0000-0000-000000000001',
        'b0000000-0000-0000-0000-000000000001', 'ул. Новая, 1');
select pg_temp.ok(
  (select curator_id is null from locations where id = '10c00000-0000-0000-0000-0000000000ff'),
  'при двух кураторах в городе ответственный не выбирается сам');

-- Без ответственного куратора задание не создать.
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id)
     select id, '10c00000-0000-0000-0000-0000000000ff' from periods limit 1$q$,
  'нет ответственного куратора');

select pg_temp.throws(
  $q$update locations set curator_id = '20000000-0000-0000-0000-000000000003'
     where id = '10c00000-0000-0000-0000-000000000001'$q$,
  'куратором того же города');

select pg_temp.throws(
  $q$update locations set curator_id = '30000000-0000-0000-0000-000000000001'
     where id = '10c00000-0000-0000-0000-000000000001'$q$,
  'куратором того же города');

-- Куратор другого города при создании локации.
select pg_temp.throws(
  $q$insert into locations (city_id, brand_id, address, curator_id)
     values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002',
             'ул. Чужая, 2', '20000000-0000-0000-0000-000000000003')$q$,
  'куратором того же города');

-- Локацию нельзя перенести в другой город вместе с куратором старого города.
select pg_temp.throws(
  $q$update locations set city_id = 'c0000000-0000-0000-0000-000000000002'
     where id = '10c00000-0000-0000-0000-000000000001'$q$,
  'куратором того же города');

-- Отключённый куратор не считается: при одном активном локация достаётся ему,
-- в городе без кураторов ответственный пуст.
savepoint only_active_curator;
insert into cities (id, name) values ('c0000000-0000-0000-0000-0000000000a1', 'Тестовый город');
insert into auth.users (id) values
  ('20000000-0000-0000-0000-0000000000a1'), ('20000000-0000-0000-0000-0000000000a2');
insert into locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000a0', 'c0000000-0000-0000-0000-0000000000a1',
        'b0000000-0000-0000-0000-000000000001', 'ул. Пустая, 1');
select pg_temp.ok(
  (select curator_id is null from locations where id = '10c00000-0000-0000-0000-0000000000a0'),
  'в городе без кураторов ответственный не подставляется');
insert into profiles (id, role, full_name, email, city_id, status) values
  ('20000000-0000-0000-0000-0000000000a1', 'curator', 'Куратор Отключённый', 'off@example.test',
   'c0000000-0000-0000-0000-0000000000a1', 'deactivated'),
  ('20000000-0000-0000-0000-0000000000a2', 'curator', 'Куратор Активный', 'on@example.test',
   'c0000000-0000-0000-0000-0000000000a1', 'active');
insert into locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000a1', 'c0000000-0000-0000-0000-0000000000a1',
        'b0000000-0000-0000-0000-000000000001', 'ул. Пустая, 2');
select pg_temp.ok(
  (select curator_id from locations where id = '10c00000-0000-0000-0000-0000000000a1')
    = '20000000-0000-0000-0000-0000000000a2',
  'отключённый куратор не мешает подставить единственного активного');
rollback to savepoint only_active_curator;

-- Локацию с заданиями удалить нельзя.
select pg_temp.throws(
  $q$delete from locations where id = '10c00000-0000-0000-0000-000000000001'$q$,
  'foreign key');

-- ─── Задания ─────────────────────────────────────────────────────────────────

-- Один визит в локацию за период.
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id, agent_id, status)
     select period_id, location_id, '30000000-0000-0000-0000-000000000002', 'assigned'
     from assignments where location_id = '10c00000-0000-0000-0000-000000000001'$q$,
  'assignments_one_per_period');

-- Отменённое задание не мешает назначить заново.
update assignments set status = 'cancelled', reason = 'Агент заболел'
where location_id = '10c00000-0000-0000-0000-000000000001';
insert into assignments (period_id, location_id, agent_id, status)
select period_id, location_id, '30000000-0000-0000-0000-000000000002', 'assigned'
from assignments where location_id = '10c00000-0000-0000-0000-000000000001';
select pg_temp.ok(
  (select count(*) from assignments where location_id = '10c00000-0000-0000-0000-000000000001') = 2,
  'после отмены локацию можно назначить заново');

-- Отменённое задание нельзя вернуть, если локация уже назначена заново.
select pg_temp.throws(
  $q$update assignments set status = 'planned'
     where location_id = '10c00000-0000-0000-0000-000000000001' and status = 'cancelled'$q$,
  'assignments_one_per_period');

-- Отказ агента тоже освобождает локацию.
savepoint declined_frees;
update assignments set status = 'declined', reason = 'Не успеваю'
where location_id = '10c00000-0000-0000-0000-000000000003';
insert into assignments (period_id, location_id, agent_id, status)
select period_id, location_id, '30000000-0000-0000-0000-000000000003', 'assigned'
from assignments where location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok(
  (select count(*) from assignments where location_id = '10c00000-0000-0000-0000-000000000003') = 2,
  'после отказа локацию можно назначить заново');
rollback to savepoint declined_frees;

-- В другом периоде та же локация назначается, в том же — второй раз нет.
savepoint next_period;
insert into assignments (period_id, location_id)
values ((select id from ensure_period('2027-05-01')), '10c00000-0000-0000-0000-000000000002');
select pg_temp.ok(
  (select count(*) from assignments where location_id = '10c00000-0000-0000-0000-000000000002') = 2,
  'в следующем периоде локацию можно назначить');
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id)
     values ((select id from periods where starts_on = '2027-05-01'), '10c00000-0000-0000-0000-000000000002')$q$,
  'assignments_one_per_period');
rollback to savepoint next_period;

-- Отказ требует причины.
select pg_temp.throws(
  $q$update assignments set status = 'declined'
     where location_id = '10c00000-0000-0000-0000-000000000003'$q$,
  'assignments_reason');

-- Назначенное задание без агента невозможно.
select pg_temp.throws(
  $q$update assignments set status = 'assigned'
     where location_id = '10c00000-0000-0000-0000-000000000002'$q$,
  'assignments_agent_by_status');

-- Агент чужого куратора.
select pg_temp.throws(
  $q$update assignments set agent_id = '30000000-0000-0000-0000-000000000003', status = 'assigned'
     where location_id = '10c00000-0000-0000-0000-000000000002'$q$,
  'агентом куратора задания');
select pg_temp.throws(
  $q$update assignments set agent_id = '30000000-0000-0000-0000-000000000004', status = 'assigned'
     where location_id = '10c00000-0000-0000-0000-000000000002'$q$,
  'агентом куратора задания');

-- То же при создании задания.
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id, agent_id, status)
     values ((select id from ensure_period('2027-05-01')), '10c00000-0000-0000-0000-000000000002',
             '30000000-0000-0000-0000-000000000003', 'assigned')$q$,
  'агентом куратора задания');

-- Куратор задания, указанный явно, — только куратор города локации.
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id, curator_id)
     values ((select id from ensure_period('2027-05-01')), '10c00000-0000-0000-0000-000000000002',
             '20000000-0000-0000-0000-000000000003')$q$,
  'куратором города локации');
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id, curator_id)
     values ((select id from ensure_period('2027-05-01')), '10c00000-0000-0000-0000-000000000002',
             '30000000-0000-0000-0000-000000000001')$q$,
  'куратором города локации');

-- Админ может отдать задание периода второму куратору того же города (SPEC, раздел 2).
savepoint plan_curator;
update assignments set curator_id = '20000000-0000-0000-0000-000000000002'
where location_id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.ok(
  (select curator_id from assignments where location_id = '10c00000-0000-0000-0000-000000000002')
    = '20000000-0000-0000-0000-000000000002',
  'куратора в плане периода можно поменять на куратора того же города');
rollback to savepoint plan_curator;

-- Лимит снимается в момент создания задания: 0 на локации — это значение, а не «пусто»;
-- новый лимит бренда попадает в новые задания.
savepoint limit_snapshot;
update locations set check_limit = 0 where id = '10c00000-0000-0000-0000-000000000002';
update brands set check_limit = 1700 where id = 'b0000000-0000-0000-0000-000000000003';
insert into assignments (period_id, location_id)
select (select id from ensure_period('2027-05-01')), id from locations
where id in ('10c00000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000003');
select pg_temp.ok(
  (select check_limit from assignments a join periods p on p.id = a.period_id
   where p.starts_on = '2027-05-01' and a.location_id = '10c00000-0000-0000-0000-000000000002') = 0,
  'нулевой лимит локации не заменяется лимитом бренда');
select pg_temp.ok(
  (select check_limit from assignments a join periods p on p.id = a.period_id
   where p.starts_on = '2027-05-01' and a.location_id = '10c00000-0000-0000-0000-000000000003') = 1700,
  'новое задание берёт текущий лимит бренда');
update locations set check_limit = 3000 where id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.ok(
  (select check_limit from assignments a join periods p on p.id = a.period_id
   where p.starts_on = '2027-05-01' and a.location_id = '10c00000-0000-0000-0000-000000000002') = 0,
  'лимит в задании не меняется вслед за локацией');
rollback to savepoint limit_snapshot;

-- Опросник локации важнее опросника бренда.
savepoint location_questionnaire;
insert into questionnaires (id, name) values ('a0000000-0000-0000-0000-0000000000e1', 'Свой для локации');
insert into questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-0000000000e1', 'a0000000-0000-0000-0000-0000000000e1', 1);
-- Пустую версию опубликовать нельзя.
select pg_temp.throws(
  $q$update questionnaire_versions set status = 'published' where id = 'a1000000-0000-0000-0000-0000000000e1'$q$,
  'нет вопросов');
insert into sections (id, version_id, title, position)
values ('a2000000-0000-0000-0000-0000000000e1', 'a1000000-0000-0000-0000-0000000000e1', 'Вход', 1);
insert into questions (id, version_id, section_id, category_id, text, position)
values ('a3000000-0000-0000-0000-0000000000e1', 'a1000000-0000-0000-0000-0000000000e1',
        'a2000000-0000-0000-0000-0000000000e1', 'ca000000-0000-0000-0000-000000000001', 'Вопрос', 1);
-- Вопрос без вариантов опубликовать нельзя.
select pg_temp.throws(
  $q$update questionnaire_versions set status = 'published' where id = 'a1000000-0000-0000-0000-0000000000e1'$q$,
  'варианты оценки');
insert into question_options (question_id, points, position)
values ('a3000000-0000-0000-0000-0000000000e1', 3, 1);
update questionnaire_versions set status = 'published' where id = 'a1000000-0000-0000-0000-0000000000e1';
update locations set questionnaire_id = 'a0000000-0000-0000-0000-0000000000e1'
where id = '10c00000-0000-0000-0000-000000000002';
insert into assignments (period_id, location_id)
values ((select id from ensure_period('2027-05-01')), '10c00000-0000-0000-0000-000000000002');
select pg_temp.ok(
  (select questionnaire_version_id from assignments a join periods p on p.id = a.period_id
   where p.starts_on = '2027-05-01') = 'a1000000-0000-0000-0000-0000000000e1',
  'задание берёт опросник локации');
rollback to savepoint location_questionnaire;

-- Лимит чека: с локации, иначе с бренда, и не меняется, когда меняют бренд.
select pg_temp.ok(
  (select check_limit from assignments where location_id = '10c00000-0000-0000-0000-000000000002') = 2500,
  'лимит берётся с локации');
select pg_temp.ok(
  (select check_limit from assignments where location_id = '10c00000-0000-0000-0000-000000000003') = 1500,
  'лимит берётся с бренда, если на локации пусто');
update brands set check_limit = 9999;
select pg_temp.ok(
  (select check_limit from assignments where location_id = '10c00000-0000-0000-0000-000000000003') = 1500,
  'лимит в задании не меняется вслед за брендом');

-- Куратор задания — ответственный за локацию на момент плана, потом не меняется сам.
update locations set curator_id = '20000000-0000-0000-0000-000000000002'
where id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.ok(
  (select curator_id from assignments where location_id = '10c00000-0000-0000-0000-000000000002'
     and status = 'planned') = '20000000-0000-0000-0000-000000000001',
  'куратор в задании записан на этот период');

-- Без опубликованного опросника задание не создать.
insert into questionnaires (id, name) values ('a0000000-0000-0000-0000-0000000000ff', 'Пустой');
update locations set questionnaire_id = 'a0000000-0000-0000-0000-0000000000ff'
where id = '10c00000-0000-0000-0000-0000000000ff';
update locations set curator_id = '20000000-0000-0000-0000-000000000001'
where id = '10c00000-0000-0000-0000-0000000000ff';
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id)
     select id, '10c00000-0000-0000-0000-0000000000ff' from periods limit 1$q$,
  'нет опубликованного опросника');

-- ─── Периоды ─────────────────────────────────────────────────────────────────

select pg_temp.ok((select ends_on from ensure_period('2027-02-20')) = '2027-02-28', 'февраль, вторая половина');
select pg_temp.ok((select ends_on from ensure_period('2028-02-16')) = '2028-02-29', 'високосный февраль');
select pg_temp.ok((select starts_on from ensure_period('2027-03-15')) = '2027-03-01', '15-е — первая половина');
select pg_temp.ok((select starts_on from ensure_period('2027-03-16')) = '2027-03-16', '16-е — вторая половина');
select pg_temp.ok(
  (select deadline from ensure_period('2027-03-01')) = '2027-03-15 18:00:00+00',
  'дедлайн — полночь после последнего дня по Бишкеку');
select pg_temp.ok((select count(*) from periods where starts_on = '2027-03-01') = 1, 'период не дублируется');
select pg_temp.throws(
  $q$insert into periods (starts_on, ends_on, deadline) values ('2027-04-02', '2027-04-16', now())$q$,
  'periods_half_month');

select pg_temp.ok((select (starts_on, ends_on) = ('2027-01-16'::date, '2027-01-31'::date) from ensure_period('2027-01-31')), '31-е — вторая половина до 31-го');
select pg_temp.ok((select ends_on from ensure_period('2027-04-30')) = '2027-04-30', 'месяц из 30 дней');
select pg_temp.ok((select (starts_on, ends_on) = ('2027-02-01'::date, '2027-02-15'::date) from ensure_period('2027-02-15')), 'февраль, первая половина');
select pg_temp.ok((select starts_on from ensure_period('2028-02-29')) = '2028-02-16', '29 февраля високосного года');
select pg_temp.ok((select starts_on from ensure_period('2027-03-01')) = '2027-03-01', '1-е — первая половина');
select pg_temp.ok(
  (select deadline from ensure_period('2027-12-31')) = '2028-01-01 00:00:00+06',
  'дедлайн конца года — полночь 1 января по Бишкеку');
savepoint other_timezone;
set local timezone = 'America/Los_Angeles';
select pg_temp.ok(
  (select deadline from ensure_period('2027-06-20')) = '2027-07-01 00:00:00+06',
  'дедлайн по Бишкеку не зависит от пояса сессии');
rollback to savepoint other_timezone;
select pg_temp.throws(
  $q$insert into periods (starts_on, ends_on, deadline) values ('2032-02-16', '2032-02-28', now())$q$,
  'periods_half_month');
select pg_temp.throws(
  $q$insert into periods (starts_on, ends_on, deadline) values ('2027-06-01', '2027-06-16', now())$q$,
  'periods_half_month');
select pg_temp.throws(
  $q$insert into periods (starts_on, ends_on, deadline) values ('2027-06-16', '2027-07-01', now())$q$,
  'periods_half_month');

-- ─── Опросники ───────────────────────────────────────────────────────────────

select pg_temp.throws(
  $q$update questions set text = 'Другое' where id = 'a3000000-0000-0000-0000-000000000001'$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$update question_options set points = 10 where id = 'a4000000-0000-0000-0000-000000000013'$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$delete from sections where id = 'a2000000-0000-0000-0000-000000000001'$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$insert into sections (version_id, title, position)
     values ('a1000000-0000-0000-0000-000000000001', 'Ещё', 9)$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$update questionnaire_versions set status = 'draft', published_at = null
     where id = 'a1000000-0000-0000-0000-000000000001'$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$delete from questionnaire_versions where id = 'a1000000-0000-0000-0000-000000000001'$q$,
  'нельзя удалить');
select pg_temp.throws(
  $q$insert into question_options (question_id, points, position)
     values ('a3000000-0000-0000-0000-000000000001', 9, 9)$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$delete from question_options where id = 'a4000000-0000-0000-0000-000000000013'$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$update questionnaire_versions set number = 7 where id = 'a1000000-0000-0000-0000-000000000001'$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$delete from questionnaires where id = 'a0000000-0000-0000-0000-000000000001'$q$,
  'foreign key');

-- Черновик второй версии можно править, а вариант нельзя перенести в опубликованную.
insert into questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 2);
insert into sections (id, version_id, title, position)
values ('a2000000-0000-0000-0000-0000000000f1', 'a1000000-0000-0000-0000-000000000002', 'Вход', 1);
insert into questions (id, version_id, section_id, category_id, text, position)
values ('a3000000-0000-0000-0000-0000000000f1', 'a1000000-0000-0000-0000-000000000002',
        'a2000000-0000-0000-0000-0000000000f1', 'ca000000-0000-0000-0000-000000000001', 'Вопрос', 1);
insert into question_options (id, question_id, points, position)
values ('a4000000-0000-0000-0000-0000000000f1', 'a3000000-0000-0000-0000-0000000000f1', 3, 1);
update question_options set points = 5 where id = 'a4000000-0000-0000-0000-0000000000f1';
select pg_temp.throws(
  $q$update question_options set question_id = 'a3000000-0000-0000-0000-000000000001'
     where id = 'a4000000-0000-0000-0000-0000000000f1'$q$,
  'нельзя изменить');
-- Вопрос черновика нельзя перенести в опубликованную версию.
select pg_temp.throws(
  $q$update questions set version_id = 'a1000000-0000-0000-0000-000000000001',
                          section_id = 'a2000000-0000-0000-0000-000000000001'
     where id = 'a3000000-0000-0000-0000-0000000000f1'$q$,
  'нельзя изменить');
select pg_temp.throws(
  $q$insert into questionnaire_versions (questionnaire_id, number)
     values ('a0000000-0000-0000-0000-000000000001', 3)$q$,
  'questionnaire_versions_one_draft');

-- Вопрос не может лежать в разделе другой версии.
select pg_temp.throws(
  $q$insert into questions (version_id, section_id, category_id, text, position)
     values ('a1000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001',
             'ca000000-0000-0000-0000-000000000001', 'X', 2)$q$,
  'foreign key');

-- Условие ссылается только на вопрос той же версии.
select pg_temp.throws(
  $q$insert into questions (version_id, section_id, category_id, text, position, show_if_question_id, show_if_option_ids)
     values ('a1000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-0000000000f1',
             'ca000000-0000-0000-0000-000000000001', 'X', 2,
             'a3000000-0000-0000-0000-000000000007', '{}')$q$,
  'foreign key');

-- Категорию с вопросами удалить нельзя.
select pg_temp.throws(
  $q$delete from categories where code = 'СО'$q$,
  'foreign key');

-- ─── Отчёты и ответы ─────────────────────────────────────────────────────────

-- Новая версия опубликована — старое задание и его отчёт остаются на версии 1.
update questionnaire_versions set status = 'published' where id = 'a1000000-0000-0000-0000-000000000002';
insert into reports (id, assignment_id, questionnaire_version_id)
select 'ee000000-0000-0000-0000-000000000001', id, 'a1000000-0000-0000-0000-000000000002'
from assignments where location_id = '10c00000-0000-0000-0000-000000000003';
select pg_temp.ok(
  (select questionnaire_version_id from reports where id = 'ee000000-0000-0000-0000-000000000001')
    = 'a1000000-0000-0000-0000-000000000001',
  'отчёт берёт версию задания');
select pg_temp.throws(
  $q$update reports set questionnaire_version_id = 'a1000000-0000-0000-0000-000000000002'
     where id = 'ee000000-0000-0000-0000-000000000001'$q$,
  'нельзя перенести');

insert into answers (report_id, question_id, option_id)
values ('ee000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001',
        'a4000000-0000-0000-0000-000000000013');

-- Вариант другого вопроса.
select pg_temp.throws(
  $q$insert into answers (report_id, question_id, option_id)
     values ('ee000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
             'a4000000-0000-0000-0000-000000000013')$q$,
  'foreign key');
-- Вопрос из другой версии.
select pg_temp.throws(
  $q$insert into answers (report_id, question_id, option_id)
     values ('ee000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-0000000000f1',
             'a4000000-0000-0000-0000-0000000000f1')$q$,
  'не из версии опросника');
-- Вариант и «Неприменимо» вместе.
select pg_temp.throws(
  $q$insert into answers (report_id, question_id, option_id, not_applicable)
     values ('ee000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
             'a4000000-0000-0000-0000-000000000021', true)$q$,
  'answers_option_or_na');

-- ─── Выплаты и журнал ────────────────────────────────────────────────────────

-- Без суммы чека в отчёте выплату не создать.
select pg_temp.throws(
  $q$insert into payouts (assignment_id, agent_id, amount)
     select id, agent_id, 100 from assignments
     where location_id = '10c00000-0000-0000-0000-000000000003'$q$,
  'по отчёту с суммой чека');

-- Сумма — min(чек, лимит), агент — из задания, что бы ни пришло в запросе. Лимит здесь 1500.
create function pg_temp.payout_for(receipt integer) returns integer
language plpgsql as $$
declare
  result integer;
begin
  update reports set receipt_amount = receipt where id = 'ee000000-0000-0000-0000-000000000001';
  delete from payouts;
  insert into payouts (assignment_id, agent_id, amount)
  select id, '30000000-0000-0000-0000-000000000004', 999999 from assignments
  where location_id = '10c00000-0000-0000-0000-000000000003'
  returning amount into result;
  return result;
end $$;
select pg_temp.ok(pg_temp.payout_for(0) = 0, 'чек 0');
select pg_temp.ok(pg_temp.payout_for(1499) = 1499, 'чек ниже лимита');
select pg_temp.ok(pg_temp.payout_for(1500) = 1500, 'чек равен лимиту');
select pg_temp.ok(pg_temp.payout_for(1501) = 1500, 'чек выше лимита');
select pg_temp.ok(
  (select agent_id from payouts) = '30000000-0000-0000-0000-000000000003',
  'агент выплаты — агент задания');
update payouts set amount = 100000;
select pg_temp.ok((select amount from payouts) = 1500, 'сумму выплаты не переписать');
select pg_temp.throws($q$update payouts set status = 'sent'$q$, 'payouts_dates');

insert into audit_log (entity, entity_id, action) values ('assignment', gen_random_uuid(), 'status_changed');
select pg_temp.throws($q$update audit_log set comment = 'x'$q$, 'нельзя изменить');
select pg_temp.throws($q$delete from audit_log$q$, 'нельзя изменить');

-- ─── Найдено при проверке схемы ─────────────────────────────────────────────

-- Куратор задания, сменённый в плане периода, тоже должен быть куратором города локации.
select pg_temp.throws(
  $q$update assignments set curator_id = '20000000-0000-0000-0000-000000000003'
     where location_id = '10c00000-0000-0000-0000-000000000002' and status = 'planned'$q$,
  'куратором города локации');
select pg_temp.throws(
  $q$update assignments set curator_id = '30000000-0000-0000-0000-000000000001'
     where location_id = '10c00000-0000-0000-0000-000000000002' and status = 'planned'$q$,
  'куратором города локации');

-- Задание нельзя перенести на локацию другого города: куратор останется чужим.
savepoint move_assignment;
insert into locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000b1', 'c0000000-0000-0000-0000-000000000002',
        'b0000000-0000-0000-0000-000000000002', 'ул. Южная, 3');
select pg_temp.throws(
  $q$update assignments set location_id = '10c00000-0000-0000-0000-0000000000b1'
     where location_id = '10c00000-0000-0000-0000-000000000002' and status = 'planned'$q$,
  '');
rollback to savepoint move_assignment;

-- Ответственный куратор локации не может сменить роль, пока за ним локации.
select pg_temp.throws(
  $q$update profiles set role = 'agent', curator_id = '20000000-0000-0000-0000-000000000002',
                         phone = '+996000000077'
     where id = '20000000-0000-0000-0000-000000000001'$q$,
  '');

-- Задание и отчёт — только на опубликованной версии: черновик можно править.
savepoint draft_version;
insert into questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 3);
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id, questionnaire_version_id)
     values ((select id from ensure_period('2027-05-01')), '10c00000-0000-0000-0000-000000000002',
             'a1000000-0000-0000-0000-000000000003')$q$,
  '');
select pg_temp.throws(
  $q$update assignments set questionnaire_version_id = 'a1000000-0000-0000-0000-000000000003'
     where location_id = '10c00000-0000-0000-0000-000000000002' and status = 'planned'$q$,
  '');
rollback to savepoint draft_version;

-- Новая версия вступает в силу со следующего периода (SPEC, раздел 4, допущение):
-- версия 2 опубликована сейчас, повторное назначение в текущем периоде остаётся на версии 1.
savepoint version_next_period;
update assignments set status = 'cancelled', reason = 'Перепланирование'
where location_id = '10c00000-0000-0000-0000-000000000002' and status = 'planned';
insert into assignments (period_id, location_id)
select period_id, location_id from assignments
where location_id = '10c00000-0000-0000-0000-000000000002';
select pg_temp.ok(
  (select questionnaire_version_id from assignments
   where location_id = '10c00000-0000-0000-0000-000000000002' and status = 'planned')
    = 'a1000000-0000-0000-0000-000000000001',
  'версия, опубликованная посреди периода, не попадает в задания этого периода');
rollback to savepoint version_next_period;

-- Опубликованную версию нельзя изменить никаким путём, в том числе TRUNCATE.
select pg_temp.throws($q$truncate question_options, answers$q$, 'нельзя изменить');

-- Лимит и версию задания не переписать после создания.
select pg_temp.throws(
  $q$update assignments set check_limit = 100000 where location_id = '10c00000-0000-0000-0000-000000000002'$q$,
  'фиксируются при создании');
select pg_temp.throws(
  $q$insert into assignments (period_id, location_id, check_limit)
     values ((select id from ensure_period('2027-06-01')), '10c00000-0000-0000-0000-000000000002', 100000)$q$,
  'Лимит чека берётся');

-- Отключённого агента не назначить.
savepoint agent_inactive;
update profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
select pg_temp.throws(
  $q$update assignments set agent_id = '30000000-0000-0000-0000-000000000002', status = 'assigned'
     where location_id = '10c00000-0000-0000-0000-000000000002' and status = 'planned'$q$,
  'Агент отключён');
rollback to savepoint agent_inactive;

-- Агента с открытыми заданиями нельзя передать другому куратору.
select pg_temp.throws(
  $q$update profiles set curator_id = '20000000-0000-0000-0000-000000000001'
     where id = '30000000-0000-0000-0000-000000000003'$q$,
  'открытые задания');

-- В том числе пока отчёт на проверке у админа.
savepoint admin_review_move;
update assignments set status = 'admin_review'
where agent_id = '30000000-0000-0000-0000-000000000003' and status not in ('cancelled', 'declined');
select pg_temp.ok(
  (select count(*) from assignments where agent_id = '30000000-0000-0000-0000-000000000003'
     and status = 'admin_review') = 1,
  'у агента задание на проверке у админа');
select pg_temp.throws(
  $q$update profiles set curator_id = '20000000-0000-0000-0000-000000000001'
     where id = '30000000-0000-0000-0000-000000000003'$q$,
  'открытые задания');
rollback to savepoint admin_review_move;

-- Роль не меняется.
select pg_temp.throws(
  $q$update profiles set role = 'admin', city_id = null where id = '20000000-0000-0000-0000-000000000003'$q$,
  'Роль пользователя не меняется');

-- Куратор, появившийся в городе после локаций, получает их сам.
savepoint late_curator;
insert into cities (id, name) values ('c0000000-0000-0000-0000-0000000000c1', 'Каракол');
insert into locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-0000000000c1',
        'b0000000-0000-0000-0000-000000000001', 'ул. Озёрная, 2');
insert into auth.users (id) values ('20000000-0000-0000-0000-0000000000c1');
insert into profiles (id, role, full_name, email, city_id)
values ('20000000-0000-0000-0000-0000000000c1', 'curator', 'Куратор Каракол', 'k@example.test',
        'c0000000-0000-0000-0000-0000000000c1');
select pg_temp.ok(
  (select curator_id from locations where id = '10c00000-0000-0000-0000-0000000000c1')
    = '20000000-0000-0000-0000-0000000000c1',
  'единственный куратор, пришедший позже, получает локации города');
rollback to savepoint late_curator;

-- Версия создаётся только черновиком.
select pg_temp.throws(
  $q$insert into questionnaire_versions (questionnaire_id, number, status, published_at)
     values ('a0000000-0000-0000-0000-000000000001', 9, 'published', now())$q$,
  'создаётся черновиком');

-- Условие на чужие варианты не даёт опубликовать версию.
savepoint bad_condition;
insert into questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-0000000000d1', 'a0000000-0000-0000-0000-0000000000ff', 1);
insert into sections (id, version_id, title, position)
values ('a2000000-0000-0000-0000-0000000000d1', 'a1000000-0000-0000-0000-0000000000d1', 'Вход', 1);
insert into questions (id, version_id, section_id, category_id, text, position)
values ('a3000000-0000-0000-0000-0000000000d1', 'a1000000-0000-0000-0000-0000000000d1',
        'a2000000-0000-0000-0000-0000000000d1', 'ca000000-0000-0000-0000-000000000001', 'Главный', 1);
insert into question_options (id, question_id, points, position)
values ('a4000000-0000-0000-0000-0000000000d1', 'a3000000-0000-0000-0000-0000000000d1', 1, 1);
insert into questions (id, version_id, section_id, category_id, text, position, show_if_question_id, show_if_option_ids)
values ('a3000000-0000-0000-0000-0000000000d2', 'a1000000-0000-0000-0000-0000000000d1',
        'a2000000-0000-0000-0000-0000000000d1', 'ca000000-0000-0000-0000-000000000001', 'Условный', 2,
        'a3000000-0000-0000-0000-0000000000d1', '{a4000000-0000-0000-0000-000000000013}');
insert into question_options (question_id, points, position)
values ('a3000000-0000-0000-0000-0000000000d2', 1, 1);
select pg_temp.throws(
  $q$update questionnaire_versions set status = 'published' where id = 'a1000000-0000-0000-0000-0000000000d1'$q$,
  'не того вопроса');
update questions set show_if_option_ids = '{a4000000-0000-0000-0000-0000000000d1}'
where id = 'a3000000-0000-0000-0000-0000000000d2';
update questionnaire_versions set status = 'published' where id = 'a1000000-0000-0000-0000-0000000000d1';
rollback to savepoint bad_condition;

select pg_temp.throws($q$truncate audit_log$q$, 'TRUNCATE');

-- ─── Права ───────────────────────────────────────────────────────────────────

-- Гость без входа.
select pg_temp.ok(my_role() is null, 'у гостя нет роли');
select pg_temp.ok(not has_permission('reports.fill'), 'у гостя нет прав');

-- Админ: всё, кроме заполнения отчётов и взгляда управляющего на свои заведения (#41).
-- В том числе только сетевое team.city_admins.manage (#42): права админа города — в city_admins.test.sql.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(my_role() = 'admin', 'роль админа');
select pg_temp.ok(
  (select bool_and(has_permission(code) = (code not in ('reports.fill', 'venue_reports.view_own')))
   from permissions),
  'у админа все разрешения, кроме заполнения отчётов и своих заведений');

-- Агент: только свои отчёты.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(my_role() = 'agent', 'роль агента');
select pg_temp.ok(
  (select bool_and(has_permission(code) = (code = 'reports.fill')) from permissions),
  'у агента только заполнение отчётов');
select pg_temp.ok(not has_permission('no.such.permission'), 'неизвестного разрешения нет');
savepoint agent_off;
update profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(my_role() is null, 'у отключённого агента нет роли');
select pg_temp.ok(not has_permission('reports.fill'), 'отключённый агент не заполняет отчёты');
rollback to savepoint agent_off;
select pg_temp.ok(has_permission('reports.fill'), 'права вернулись вместе с откатом отключения');


set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(my_role() = 'curator', 'роль куратора');
select pg_temp.ok(has_permission('assignments.assign'), 'куратор назначает');
select pg_temp.ok(not has_permission('payouts.manage'), 'куратор не ведёт выплаты');
select pg_temp.ok(
  (select bool_and(has_permission(code) = (code in ('team.agents.manage', 'assignments.assign',
     'reports.review_curator', 'analytics.view_own'))) from permissions),
  'у куратора только свои разрешения');
update profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(my_role() is null, 'у отключённого нет роли');
select pg_temp.ok(not has_permission('assignments.assign'), 'у отключённого нет прав');

-- RLS включена на всех таблицах.
select pg_temp.ok(
  not exists (select 1 from pg_tables where schemaname = 'public' and not rowsecurity),
  'RLS включена везде');

rollback;

\echo 'schema tests: ok'
