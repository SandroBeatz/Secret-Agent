-- Админ города (#42, решения #104): в своём городе может то же, что админ сети, чужого города
-- для него нет; города, бренды, категории, опросники, админы городов, архив и дедлайн
-- периода — только у админа сети. Админ сети ничего не потерял.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/city_admins.test.sql (на базе с seed.sql, всё откатывается)

begin;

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

-- Сколько строк затронул запрос (RLS прячет чужие строки: 0 вместо ошибки).
create function pg_temp.rows(sql text) returns bigint
language plpgsql as $$
declare
  n bigint;
begin
  execute sql;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text, text),
  pg_temp.rows(text) to authenticated, anon;

-- ─── Данные ─────────────────────────────────────────────────────────────────
-- Из seed.sql: Бишкек c…01 (локации 1–3, кураторы 20…01 и 20…02, агенты 30…01–03),
-- Ош c…02 (локация 4, куратор 20…03, агент 30…04), админ сети 10…01.

-- Админ города без города невозможен.
select pg_temp.fails($q$insert into public.profiles (id, role, full_name)
  values (gen_random_uuid(), 'city_admin', 'x')$q$, '23514', 'админ города без города');

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'city.bishkek@example.com'),
  ('60000000-0000-0000-0000-000000000002', 'city.osh@example.com'),
  ('61000000-0000-0000-0000-000000000001', 'm.bishkek@example.com'),
  ('61000000-0000-0000-0000-000000000002', 'm.osh@example.com'),
  ('61000000-0000-0000-0000-000000000003', 'm.both@example.com');
insert into public.profiles (id, role, full_name, email, city_id) values
  ('60000000-0000-0000-0000-000000000001', 'city_admin', 'Админ Бишкека', 'city.bishkek@example.com',
   'c0000000-0000-0000-0000-000000000001'),
  ('60000000-0000-0000-0000-000000000002', 'city_admin', 'Админ Оша', 'city.osh@example.com',
   'c0000000-0000-0000-0000-000000000002');
insert into public.profiles (id, role, full_name, email) values
  ('61000000-0000-0000-0000-000000000001', 'manager', 'Управляющий Бишкек', 'm.bishkek@example.com'),
  ('61000000-0000-0000-0000-000000000002', 'manager', 'Управляющий Ош', 'm.osh@example.com'),
  ('61000000-0000-0000-0000-000000000003', 'manager', 'Управляющий двух городов', 'm.both@example.com');
insert into public.manager_locations values
  ('61000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001'),
  ('61000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000004'),
  ('61000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000002'),
  ('61000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000004');

-- Прошлые периоды: принятые отчёты с выплатами и фото, отчёты у админа и у куратора.
create temp table per on commit drop as select
  (public.ensure_period('2021-04-05')).id as p1,
  (public.ensure_period('2021-04-20')).id as p2,
  (public.ensure_period('2021-05-05')).id as p3,
  (public.ensure_period('2021-05-20')).id as p4,
  (public.ensure_period((now() at time zone 'Asia/Bishkek')::date)).id as cur;
grant select on per to authenticated;

set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit)
select x.id::uuid, x.period, x.loc::uuid, x.cur::uuid, x.agent::uuid,
  x.status::public.assignment_status, 'a1000000-0000-0000-0000-000000000001', 2000
from per, lateral (values
  ('ac420000-0000-0000-0000-000000000001', per.p1, '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved'),
  ('ac420000-0000-0000-0000-000000000002', per.p1, '10c00000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004', 'approved'),
  ('ac420000-0000-0000-0000-000000000003', per.p2, '10c00000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'admin_review'),
  ('ac420000-0000-0000-0000-000000000004', per.p2, '10c00000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004', 'admin_review'),
  ('ac420000-0000-0000-0000-000000000005', per.p2, '10c00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'curator_review'),
  ('ac420000-0000-0000-0000-000000000006', per.p3, '10c00000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004', 'curator_review'),
  ('ac420000-0000-0000-0000-000000000007', per.p3, '10c00000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'approved'),
  ('ac420000-0000-0000-0000-000000000008', per.p4, '10c00000-0000-0000-0000-000000000004',
   '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004', 'approved')
) as x (id, period, loc, cur, agent, status);
insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, receipt_amount)
select ('ed42' || substr(a.id::text, 5))::uuid, a.id, a.questionnaire_version_id, 8, 10, '{}',
  '2021-04-05 12:00+06', 1500
from public.assignments a where a.id::text like 'ac420000%';
insert into public.payouts (id, assignment_id, agent_id, amount) values
  ('fa420000-0000-0000-0000-000000000001', 'ac420000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', 1500),
  ('fa420000-0000-0000-0000-000000000002', 'ac420000-0000-0000-0000-000000000002',
   '30000000-0000-0000-0000-000000000004', 1500);
insert into public.photos (id, report_id, storage_path) values
  ('f4200000-0000-0000-0000-000000000001', 'ed420000-0000-0000-0000-000000000001',
   'ac420000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/b.jpg'),
  ('f4200000-0000-0000-0000-000000000002', 'ed420000-0000-0000-0000-000000000002',
   'ac420000-0000-0000-0000-000000000002/30000000-0000-0000-0000-000000000004/o.jpg');
insert into storage.objects (bucket_id, name) values
  ('reports', 'ac420000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/b.jpg'),
  ('reports', 'ac420000-0000-0000-0000-000000000002/30000000-0000-0000-0000-000000000004/o.jpg'),
  ('venue-pdfs', 'e4200000-0000-0000-0000-000000000001/r.pdf'),
  ('venue-pdfs', 'e4200000-0000-0000-0000-000000000002/r.pdf');
insert into public.venue_reports (id, location_id, month) values
  ('e4200000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001', '2021-04-01'),
  ('e4200000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000004', '2021-04-01');
set local session_replication_role = origin;

-- Требования к текущим заданиям обоих городов.
insert into public.assignment_requirements (assignment_id, text, position)
select a.id, 'Заказать десерт', 0 from public.assignments a where a.period_id = (select cur from per);
create temp table osh on commit drop as select a.id from public.assignments a
where a.period_id = (select cur from per) and a.location_id = '10c00000-0000-0000-0000-000000000004';
grant select on osh to authenticated;

-- ─── Права ──────────────────────────────────────────────────────────────────

select pg_temp.ok(
  (select array_agg(permission order by permission) from public.role_permissions where role = 'city_admin')
  = (select array_agg(permission order by permission) from public.role_permissions
     where role = 'admin' and permission not in ('questionnaires.manage', 'team.city_admins.manage')),
  'у админа города права админа сети, кроме опросников и админов городов');

-- Ссылку агенту (функция agent-invite) — только агентам своего города.
select pg_temp.ok(public.can_manage_agent('60000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001')
  and not public.can_manage_agent('60000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000004'), 'ссылку выпускает только агентам своего города');

set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';

select pg_temp.ok(public.my_role() = 'city_admin', 'роль админа города');
select pg_temp.ok(public.my_scope_city() = 'c0000000-0000-0000-0000-000000000001', 'граница — свой город');
select pg_temp.ok(public.in_scope('c0000000-0000-0000-0000-000000000001')
  and not public.in_scope('c0000000-0000-0000-0000-000000000002') and not public.in_scope(null),
  'чужой город и город «никакой» — вне границы');

-- ─── Справочники ────────────────────────────────────────────────────────────

select pg_temp.ok((select array_agg(name) from public.cities) = array['Бишкек'], 'видит только свой город');
select pg_temp.ok((select count(*) from public.brands) = 3, 'бренды общие: читает');
select pg_temp.ok((select count(*) from public.categories) = 4, 'категории общие: читает');
select pg_temp.fails($q$insert into public.cities (name) values ('Каракол')$q$, '42501', 'город не заводит');
select pg_temp.ok(pg_temp.rows($q$update public.cities set name = name || '!'$q$) = 0, 'город не правит');
select pg_temp.fails($q$insert into public.brands (name, check_limit) values ('Новый', 1000)$q$,
  '42501', 'бренд не заводит');
select pg_temp.ok(pg_temp.rows($q$update public.brands set check_limit = 1$q$) = 0, 'бренд не правит');
select pg_temp.fails($q$insert into public.categories (code, name) values ('ZZ', 'Z')$q$,
  '42501', 'категорию не заводит');
select pg_temp.ok(pg_temp.rows($q$delete from public.categories$q$) = 0, 'категорию не удаляет');

-- Опросники — только просмотр опубликованного.
select pg_temp.ok((select count(*) from public.questionnaires) = 1, 'опросники читает');
select pg_temp.ok((select count(*) from public.questions) > 0, 'вопросы опубликованной версии читает');
select pg_temp.fails($q$insert into public.questionnaires (name) values ('Свой')$q$, '42501',
  'опросник не заводит');
select pg_temp.fails($q$select public.create_questionnaire('Свой', null, '{}')$q$, '42501',
  'опросник не создаёт и функцией');
select pg_temp.fails($q$select public.edit_questionnaire('a0000000-0000-0000-0000-000000000001')$q$,
  '42501', 'опросник не правит');

-- ─── Локации ────────────────────────────────────────────────────────────────

select pg_temp.ok((select count(*) from public.locations) = 3
  and not exists (select 1 from public.locations where city_id = 'c0000000-0000-0000-0000-000000000002'),
  'видит только локации своего города');
select pg_temp.ok(not public.can_see_location('10c00000-0000-0000-0000-000000000004'),
  'локации Оша нет');
insert into public.locations (city_id, brand_id, address, curator_id) values
  ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'ул. Новая, 3',
   '20000000-0000-0000-0000-000000000001');
select pg_temp.ok(exists (select 1 from public.locations where address = 'ул. Новая, 3'),
  'заводит локацию своего города');
select pg_temp.fails($q$insert into public.locations (city_id, brand_id, address) values
  ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'Ош, 1')$q$,
  '42501', 'локацию в чужом городе не заводит');
select pg_temp.ok(pg_temp.rows($q$update public.locations set status = 'paused'
  where id = '10c00000-0000-0000-0000-000000000003'$q$) = 1, 'ставит свою локацию на паузу');
select pg_temp.ok(pg_temp.rows($q$update public.locations set status = 'paused'
  where id = '10c00000-0000-0000-0000-000000000004'$q$) = 0, 'чужую локацию не трогает');
select pg_temp.ok(pg_temp.rows($q$delete from public.locations
  where id = '10c00000-0000-0000-0000-000000000004'$q$) = 0, 'чужую локацию не удаляет');
select pg_temp.fails($q$update public.locations set city_id = 'c0000000-0000-0000-0000-000000000002',
  curator_id = '20000000-0000-0000-0000-000000000003' where address = 'ул. Новая, 3'$q$, '42501', 'свою локацию в чужой город не переносит');

-- ─── Команда ────────────────────────────────────────────────────────────────

select pg_temp.ok((select array_agg(id order by id) from public.team_curators())
  = array['20000000-0000-0000-0000-000000000001'::uuid, '20000000-0000-0000-0000-000000000002'],
  'кураторы только своего города');
select pg_temp.ok((select count(*) from public.team_agents()) = 3
  and not exists (select 1 from public.team_agents() where id = '30000000-0000-0000-0000-000000000004'),
  'агенты только своего города');
select pg_temp.ok((select array_agg(id order by id) from public.team_managers())
  = array['61000000-0000-0000-0000-000000000001'::uuid, '61000000-0000-0000-0000-000000000003'],
  'управляющие с локациями своего города');
select pg_temp.ok((select location_ids from public.team_managers()
  where id = '61000000-0000-0000-0000-000000000003') = array['10c00000-0000-0000-0000-000000000002'::uuid],
  'у управляющего двух городов видны только локации своего города');
select pg_temp.ok((select count(*) from public.team_city_admins()) = 0, 'админов городов не видит');
select pg_temp.ok(not exists (select 1 from public.profiles where id in (
  '20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004',
  '61000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
  '60000000-0000-0000-0000-000000000002')),
  'профилей чужого города, управляющего чужих локаций и админов нет');
select pg_temp.ok((select count(*) from public.manager_locations) = 2, 'привязки только своих локаций');
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000003')$q$,
  'P0002', 'куратора Оша не отключить: его нет');
select pg_temp.ok(pg_temp.rows($q$update public.profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000004'$q$) = 0, 'агента Оша не отключить');
select pg_temp.ok(pg_temp.rows($q$update public.profiles set full_name = 'x'
  where id in ('60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001')$q$) = 0,
  'админов не переименовать');
select pg_temp.ok(pg_temp.rows($q$update public.profiles set status = 'deactivated'
  where id = '30000000-0000-0000-0000-000000000002'$q$) = 1, 'агента своего города отключает');
select pg_temp.ok(pg_temp.rows($q$update public.profiles set status = 'deactivated'
  where id = '61000000-0000-0000-0000-000000000002'$q$) = 0, 'управляющего чужих локаций не отключить');
-- Управляющие: привязки только к своим локациям и только своим управляющим.
select pg_temp.fails($q$insert into public.manager_locations values
  ('61000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000004')$q$,
  '42501', 'к чужой локации не привязать');
select pg_temp.fails($q$insert into public.manager_locations values
  ('61000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000001')$q$,
  '42501', 'управляющего чужого города не привязать');
insert into public.manager_locations values
  ('61000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000003');
select pg_temp.ok(pg_temp.rows($q$delete from public.manager_locations
  where location_id = '10c00000-0000-0000-0000-000000000004'$q$) = 0, 'чужую привязку не снять');
select pg_temp.ok(pg_temp.rows($q$delete from public.manager_locations
  where location_id = '10c00000-0000-0000-0000-000000000003'$q$) = 1, 'свою привязку снимает');

-- ─── План ───────────────────────────────────────────────────────────────────

select pg_temp.ok((select count(*) from public.plan_rows((select cur from per))) = 4
  and not exists (select 1 from public.plan_rows((select cur from per))
                  where city_id = 'c0000000-0000-0000-0000-000000000002'),
  'в плане только локации своего города');
select pg_temp.fails(format($q$insert into public.plan_items (period_id, location_id, included)
  values (%L, '10c00000-0000-0000-0000-000000000004', false)$q$, (select cur from per)),
  '42501', 'строку плана чужой локации не сохранить');
insert into public.plan_items (period_id, location_id, included)
values ((select cur from per), '10c00000-0000-0000-0000-000000000001', true);
select pg_temp.fails(format($q$select public.set_period_deadline(%L, current_date + 5)$q$,
  (select cur from per)), '42501', 'дедлайн периода общий: меняет только админ сети');
-- Следующий период: план отправляется только по своему городу.
create temp table nxt on commit drop as
  select id from public.plan_periods() order by starts_on desc limit 1;
grant select on nxt to authenticated;
select pg_temp.ok(public.send_plan((select id from nxt)) = 3, 'план отправлен по своему городу: две локации из seed и новая, пауза не в плане');
select pg_temp.ok(not exists (select 1 from public.assignments where period_id = (select id from nxt)
  and location_id = '10c00000-0000-0000-0000-000000000004'), 'Ош в плане не тронут');
reset role;
select pg_temp.ok(not exists (select 1 from public.assignments where period_id = (select id from nxt)
  and location_id = '10c00000-0000-0000-0000-000000000004'), 'и в базе задания Оша нет');
select pg_temp.ok((select count(*) from public.assignments where period_id = (select id from nxt)) = 3,
  'в базе ровно три задания следующего периода');
set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';

-- ─── Доска ──────────────────────────────────────────────────────────────────

select pg_temp.ok((select count(*) from public.board_tasks((select cur from per))) = 3
  and not exists (select 1 from public.board_tasks((select cur from per))
                  where city_name = 'Ош'), 'на доске только свой город');
select pg_temp.ok(not exists (select 1 from public.board_periods() b
  where b.id = (select p3 from per)), 'период только с заданиями Оша на доске не виден');
select pg_temp.fails($q$select * from public.board_agents('ac420000-0000-0000-0000-000000000004')$q$,
  'P0002', 'агентов к заданию Оша не подобрать');
select pg_temp.ok((select count(*) from public.assignments
  where location_id = '10c00000-0000-0000-0000-000000000004') = 0, 'заданий Оша в таблице нет');
select pg_temp.fails($q$select public.change_assignment('ac420000-0000-0000-0000-000000000004', 'admin_approve')$q$,
  'P0002', 'задание Оша не принять: его нет');
select pg_temp.fails($q$select public.set_requirements((select id from osh), '{x}')$q$,
  '42501', 'требования к заданию Оша не поменять');
select pg_temp.ok((select count(*) from public.assignment_requirements
  where assignment_id = (select id from osh)) = 0, 'требований задания Оша не видно');
select pg_temp.ok(pg_temp.rows($q$update public.assignment_requirements set text = 'x'
  where assignment_id = (select id from osh)$q$) = 0, 'и не поправить');
select pg_temp.ok(public.change_assignment(
  (select a.id from public.assignments a where a.period_id = (select cur from per)
     and a.location_id = '10c00000-0000-0000-0000-000000000001'),
  'unassign') = 'planned', 'своё задание снимает с агента');

-- ─── Проверка отчётов ───────────────────────────────────────────────────────

select pg_temp.ok((select array_agg(id order by id) from public.review_queue())
  = array['ac420000-0000-0000-0000-000000000003'::uuid, 'ac420000-0000-0000-0000-000000000005'],
  'в очереди только отчёты своего города (принятые старше двух месяцев не показываются)');
select pg_temp.ok(not exists (select 1 from public.review_queue('ac420000-0000-0000-0000-000000000004')),
  'отчёт Оша по id не открыть');
select pg_temp.ok(not public.can_see_report('ac420000-0000-0000-0000-000000000004'), 'отчёта Оша нет');
select pg_temp.ok((select count(*) from public.reports
  where assignment_id::text like 'ac420000%') = 4, 'в таблице отчётов только свой город');
select pg_temp.fails($q$select * from public.assignment_history('ac420000-0000-0000-0000-000000000004')$q$,
  '42501', 'журнал задания Оша закрыт');
select pg_temp.ok((select count(*) from public.audit_log) = 0, 'журнал напрямую закрыт');
select pg_temp.fails($q$select public.change_assignment('ac420000-0000-0000-0000-000000000006', 'curator_approve')$q$,
  'P0002', 'за куратора Оша не одобрить');
select pg_temp.ok(public.change_assignment('ac420000-0000-0000-0000-000000000003', 'admin_approve')
  = 'approved', 'отчёт своего города принимает');
select pg_temp.ok(public.change_assignment('ac420000-0000-0000-0000-000000000005', 'curator_approve')
  = 'admin_review', 'за куратора своего города одобряет');

-- ─── Фото ───────────────────────────────────────────────────────────────────

select pg_temp.ok((select array_agg(id) from public.photos where id::text like 'f420%')
  = array['f4200000-0000-0000-0000-000000000001'::uuid], 'фото только своего города');
select pg_temp.ok((select array_agg(name) from storage.objects where bucket_id = 'reports'
  and name like 'ac420000%') = array['ac420000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/b.jpg'],
  'файлы фото только своего города');

-- ─── Выплаты ────────────────────────────────────────────────────────────────

select pg_temp.ok((select count(*) from public.payouts where id::text like 'fa420000%') = 1
  and not exists (select 1 from public.payouts where id = 'fa420000-0000-0000-0000-000000000002'),
  'выплаты только своего города');
select pg_temp.ok((select count(*) from public.payouts_register((select p1 from per))) = 1,
  'в реестре только свой город');
select pg_temp.ok((select pending from public.payout_periods() where id = (select p1 from per)) = 1,
  'к выплате — только своего города');
select pg_temp.ok(public.mark_payouts(array['fa420000-0000-0000-0000-000000000001',
  'fa420000-0000-0000-0000-000000000002']::uuid[], 'send') = 1, 'отмечает оплату только своей выплаты');
reset role;
select pg_temp.ok((select status = 'pending' from public.payouts
  where id = 'fa420000-0000-0000-0000-000000000002'), 'выплата Оша не тронута');
set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';

-- ─── Аналитика ──────────────────────────────────────────────────────────────

select pg_temp.ok((select count(*) from public.analytics_reports(array[(select p1 from per)])) = 1
  and not exists (select 1 from public.analytics_reports(array[(select p1 from per)])
                  where city_id = 'c0000000-0000-0000-0000-000000000002'), 'в аналитике только свой город');
select pg_temp.ok((select count(*) from public.analytics_reports(array[(select p1 from per)],
  'c0000000-0000-0000-0000-000000000002')) = 0, 'фильтр по Ошу — пусто');
select pg_temp.ok((select jsonb_array_length(d -> 'cities') = 1
    and d -> 'cities' -> 0 ->> 'name' = 'Бишкек' and (d -> 'score' ->> 'reports')::int = 1
    and (d -> 'payouts' ->> 'pending')::int = 0
  from (select public.analytics_overview((select p1 from per)) as d) x), 'сводка без чужого города');
select pg_temp.ok((select (d -> 'visits' ->> 'total')::int = 2
  from (select public.analytics_overview((select p2 from per)) as d) x), 'визиты только своего города');
select pg_temp.ok((select reports from public.analytics_periods() where id = (select p1 from per)) = 1,
  'число отчётов периода — своего города');
select pg_temp.ok(not exists (select 1 from public.analytics_agents()
  where city_id is distinct from 'c0000000-0000-0000-0000-000000000001'), 'агенты в аналитике — свои');
select pg_temp.ok(public.analytics_location('10c00000-0000-0000-0000-000000000004', (select p1 from per)) is null,
  'карточки локации Оша нет');
select pg_temp.ok(public.analytics_location('10c00000-0000-0000-0000-000000000001', (select p1 from per)) is not null,
  'карточка своей локации есть');

-- ─── Отчёты заведениям ──────────────────────────────────────────────────────

select pg_temp.ok((select count(*) from public.venue_month('2021-04-01')) = 2
  and not exists (select 1 from public.venue_month('2021-04-01') where city_name = 'Ош'),
  'в месяце только локации своего города');
select pg_temp.ok((select array_agg(id) from public.venue_reports)
  = array['e4200000-0000-0000-0000-000000000001'::uuid], 'отчёты заведениям только своего города');
select pg_temp.fails($q$select public.venue_report('e4200000-0000-0000-0000-000000000002')$q$,
  'P0002', 'отчёт заведению Оша не открыть');
select pg_temp.ok(public.venue_report('e4200000-0000-0000-0000-000000000001') is not null,
  'свой отчёт заведению открывается');
select pg_temp.ok(pg_temp.rows($q$update public.venue_reports set summary = 'x'
  where id = 'e4200000-0000-0000-0000-000000000002'$q$) = 0, 'отчёт Оша не править');
select pg_temp.fails($q$select public.venue_report_mark_sent('e4200000-0000-0000-0000-000000000002')$q$,
  'P0002', 'отчёт Оша не отправить');
select pg_temp.fails($q$select public.venue_email_start('e4200000-0000-0000-0000-000000000002', gen_random_uuid())$q$,
  'P0002', 'письмо по отчёту Оша не начать');
select pg_temp.fails($q$select public.ai_usage_take('e4200000-0000-0000-0000-000000000002')$q$,
  'P0002', 'ИИ-резюме для Оша не взять');
select pg_temp.ok(public.venue_reports_generate('2021-05-01') = 1, 'черновики — только своему городу');
select pg_temp.ok(public.venue_reports_generate('2021-05-01', '10c00000-0000-0000-0000-000000000004') = 0,
  'черновик локации Оша не создать и по id');
reset role;
select pg_temp.ok((select array_agg(location_id) from public.venue_reports where month = '2021-05-01')
  = array['10c00000-0000-0000-0000-000000000002'::uuid], 'в базе один новый черновик своего города');
set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';
select pg_temp.ok((select array_agg(name) from storage.objects where bucket_id = 'venue-pdfs')
  = array['e4200000-0000-0000-0000-000000000001/r.pdf'], 'PDF только своего города');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('venue-pdfs', 'e4200000-0000-0000-0000-000000000002/x.pdf')$q$, '42501',
  'PDF к отчёту Оша не положить');
insert into storage.objects (bucket_id, name) values ('venue-pdfs', 'e4200000-0000-0000-0000-000000000001/x.pdf');

-- ─── Только у админа сети ───────────────────────────────────────────────────

select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000001',
  'a1000000-0000-0000-0000-000000000001', '2021-03-01', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '42501', 'архив не загружает');

-- ─── Уведомления ────────────────────────────────────────────────────────────

-- Куратор Оша передаёт отчёт админам: приходит админу сети и админу Оша, но не Бишкека.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select public.change_assignment('ac420000-0000-0000-0000-000000000006', 'curator_approve');
reset role;
select pg_temp.ok((select array_agg(user_id order by user_id) from public.notifications
  where type = 'curator_approved' and payload ->> 'assignmentId' = 'ac420000-0000-0000-0000-000000000006')
  = array['10000000-0000-0000-0000-000000000001'::uuid, '60000000-0000-0000-0000-000000000002'],
  'уведомление админу сети и админу своего города');
select pg_temp.ok(not exists (select 1 from public.notifications
  where user_id = '60000000-0000-0000-0000-000000000001'
    and payload ->> 'assignmentId' in ('ac420000-0000-0000-0000-000000000004', 'ac420000-0000-0000-0000-000000000006')),
  'админу Бишкека про Ош ничего');

-- ─── Админ Оша видит своё, а не Бишкек ──────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
select pg_temp.ok((select array_agg(id) from public.locations)
  = array['10c00000-0000-0000-0000-000000000004'::uuid], 'админ Оша видит только локацию Оша');
select pg_temp.ok((select array_agg(id) from public.team_curators())
  = array['20000000-0000-0000-0000-000000000003'::uuid], 'и только куратора Оша');
select pg_temp.ok((select array_agg(id order by id) from public.team_managers())
  = array['61000000-0000-0000-0000-000000000002'::uuid, '61000000-0000-0000-0000-000000000003'],
  'и управляющих локации Оша');
select pg_temp.ok((select array_agg(id order by id) from public.review_queue())
  = array['ac420000-0000-0000-0000-000000000004'::uuid, 'ac420000-0000-0000-0000-000000000006'],
  'и отчёты Оша');

-- Отключённый админ города не видит ничего.
reset role;
update public.profiles set status = 'deactivated' where id = '60000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) from public.locations) = 0 and (select count(*) from public.cities) = 0
  and (select count(*) from public.payouts) = 0, 'отключённому закрыто всё');
select pg_temp.fails($q$select * from public.review_queue()$q$, '42501', 'и очередь проверки');

-- ─── Админ сети ничего не потерял ───────────────────────────────────────────

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.my_scope_city() is null, 'у админа сети границы нет');
select pg_temp.ok((select count(*) from public.cities) = 2, 'видит все города');
select pg_temp.ok((select count(*) from public.locations) = 5, 'видит все локации');
select pg_temp.ok((select count(*) from public.team_curators()) = 3, 'видит всех кураторов');
select pg_temp.ok((select count(*) from public.team_city_admins()) = 2, 'видит админов городов');
select pg_temp.ok((select count(*) from public.team_managers()) = 3, 'видит всех управляющих');
select pg_temp.ok((select count(*) from public.payouts_register((select p1 from per))) = 2, 'весь реестр выплат');
select pg_temp.ok((select jsonb_array_length(public.analytics_overview((select p1 from per)) -> 'cities')) = 2,
  'сравнение городов в аналитике');
select pg_temp.ok((select count(*) from public.venue_reports) = 3, 'все отчёты заведениям');
select pg_temp.ok(public.venue_reports_generate('2021-05-01', '10c00000-0000-0000-0000-000000000004') = 1,
  'черновик любой локации');
select pg_temp.ok((select count(*) from public.audit_log) > 0, 'журнал читает');
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'venue-pdfs') = 3, 'все PDF');
select pg_temp.ok(pg_temp.rows($q$update public.profiles set full_name = 'Админ Бишкека 2'
  where id = '60000000-0000-0000-0000-000000000001'$q$) = 1, 'переименовывает админа города');
insert into public.cities (name) values ('Каракол');
select pg_temp.ok(pg_temp.rows($q$update public.brands set check_limit = 2100
  where id = 'b0000000-0000-0000-0000-000000000001'$q$) = 1, 'правит бренд');
select pg_temp.ok((public.set_period_deadline((select cur from per),
  (select starts_on from public.periods where id = (select cur from per)) + 20)).id = (select cur from per),
  'меняет дедлайн периода');
select pg_temp.ok(public.archive_import('10c00000-0000-0000-0000-000000000004',
  'a1000000-0000-0000-0000-000000000001', '2021-03-01', null, null, null, null, '[]', 5, 10, '{}') is not null,
  'загружает архив');
select pg_temp.ok(public.change_assignment('ac420000-0000-0000-0000-000000000004', 'admin_approve')
  = 'approved', 'принимает отчёт любого города');
select pg_temp.ok(public.mark_payouts(array['fa420000-0000-0000-0000-000000000002']::uuid[], 'send') = 1,
  'отмечает выплату любого города');

reset role;
rollback;

\echo 'city_admins tests: ok'
