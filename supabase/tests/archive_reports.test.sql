-- Архивные отчёты (#36): админ загружает принятый отчёт без агента, выплат и уведомлений
-- нет, отчёт попадает в аналитику, повторная загрузка того же визита отклоняется.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/archive_reports.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

grant execute on function pg_temp.ok(boolean, text) to authenticated, anon;

create temp table counts on commit drop as
select (select count(*) from public.payouts) as payouts,
  (select count(*) from public.notifications) as notifications;
grant select on counts to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

create temp table loaded on commit drop as
select public.archive_import(
  '10c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2025-12-21',
  '2025-12-21 15:25+06', '2025-12-21 16:40+06', 3, 'Официант',
  '[{"question_id": "a3000000-0000-0000-0000-000000000001", "option_id": "a4000000-0000-0000-0000-000000000011", "note": " Хорошо "},
    {"question_id": "a3000000-0000-0000-0000-000000000003", "option_id": "a4000000-0000-0000-0000-000000000031"}]',
  2, 4, '{"byCategory": {}, "bySection": {}}') as report;
reset role;

select pg_temp.ok((select a.status = 'approved' and a.archived and a.agent_id is null
    and a.curator_id = '20000000-0000-0000-0000-000000000001' and a.check_limit = 2000
  from public.assignments a join public.reports r on r.assignment_id = a.id
  where r.id = (select report from loaded)), 'принятое архивное задание без агента');
select pg_temp.ok((select p.starts_on = '2025-12-16' from public.reports r
  join public.assignments a on a.id = r.assignment_id join public.periods p on p.id = a.period_id
  where r.id = (select report from loaded)), 'период по дате визита');
select pg_temp.ok((select score_points = 2 and score_max = 4 and guests = 3 and waiter_name = 'Официант'
  and submitted_at = '2025-12-21 16:40+06' from public.reports where id = (select report from loaded)),
  'балл, шапка и время сдачи');
select pg_temp.ok((select count(*) = 2 and bool_or(note = 'Хорошо') from public.answers
  where report_id = (select report from loaded)), 'ответы и примечание');
select pg_temp.ok((select count(*) from public.payouts) = (select payouts from counts), 'выплат нет');
select pg_temp.ok((select count(*) from public.notifications) = (select notifications from counts),
  'уведомлений нет');

-- Тот же визит второй раз не загрузить.
set local role authenticated;
do $$
begin
  perform public.archive_import(
    '10c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2025-12-20',
    null, null, null, null, '[]', 0, 0, '{}');
  raise exception 'повтор загрузился';
exception when unique_violation then null;
end $$;

-- Куратор и агент загружать не могут.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
do $$
begin
  perform public.archive_import(
    '10c00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2025-11-05',
    null, null, null, null, '[]', 0, 0, '{}');
  raise exception 'куратор загрузил';
exception when insufficient_privilege then null;
end $$;
reset role;

-- Бренд недавно сменил опросник: архив за прошлое всё равно грузится на текущий опросник.
insert into public.questionnaires (id, name) values ('a0000000-0000-0000-0000-0000000000ff', 'Старый');
update public.brands set previous_questionnaire_id = 'a0000000-0000-0000-0000-0000000000ff',
  questionnaire_changed_at = now()
where id = (select brand_id from public.locations where id = '10c00000-0000-0000-0000-000000000002');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.archive_import(
  '10c00000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000001', '2025-10-03',
  null, null, null, null, '[]', 0, 0, '{}') is not null, 'архив бренда, сменившего опросник');
reset role;

-- Архивным может быть только принятое задание, обычное принятое без агента — нельзя.
do $$
begin
  update public.assignments set status = 'curator_review' where archived;
  raise exception 'архивное задание сменило статус';
exception when check_violation then null;
end $$;

-- ─── Граничные случаи (#36) ─────────────────────────────────────────────────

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
create function pg_temp.near(value numeric, expected numeric) returns boolean
language sql as $$ select value is not null and abs(value - expected) < 0.001 $$;
grant execute on function pg_temp.fails(text, text), pg_temp.near(numeric, numeric)
  to authenticated, anon;

create temp table arch on commit drop as
select a.id, a.period_id, r.id as report from public.assignments a
join public.reports r on r.assignment_id = a.id where r.id = (select report from loaded);
grant select on arch to authenticated, anon;

create temp table before on commit drop as
select (select count(*) from public.assignments) as tasks,
  (select count(*) from public.reports) as reports,
  (select count(*) from public.periods) as periods;
grant select on before to authenticated;

-- ─── Кто может загружать ────────────────────────────────────────────────────

-- Деактивированный админ: права нет (has_permission смотрит только действующих).
insert into auth.users (id) values ('10000000-0000-0000-0000-000000000009');
insert into public.profiles (id, role, full_name)
values ('10000000-0000-0000-0000-000000000009', 'admin', 'Отключённый админ');
update public.profiles set status = 'deactivated' where id = '10000000-0000-0000-0000-000000000009';

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000009';
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '42501');
-- Агент, куратор другого города, второй куратор того же города.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000004',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000003',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '42501');
-- Админ не обходит archive_import прямой вставкой принятого задания.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.assignments (period_id, location_id, status, archived,
  questionnaire_version_id) values ((select period_id from arch), '10c00000-0000-0000-0000-000000000002',
  'approved', true, 'a1000000-0000-0000-0000-000000000001')$q$, '42501');
reset role;

-- Гость без входа: функция ему недоступна.
set local role anon;
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '42501');
reset role;
select pg_temp.ok((select count(*) from public.assignments) = (select tasks from before),
  'отказанные загрузки ничего не создали');

-- ─── Неверные данные: ничего не остаётся ────────────────────────────────────

-- Черновик версии того же опросника и опубликованная версия чужого опросника.
insert into public.questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-0000000000a2', 'a0000000-0000-0000-0000-000000000001', 2);
insert into public.questionnaires (id, name) values ('a0000000-0000-0000-0000-0000000000a9', 'Чужой');
insert into public.questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-0000000000a9', 'a0000000-0000-0000-0000-0000000000a9', 1);
select public.copy_version_content('a1000000-0000-0000-0000-000000000001',
  'a1000000-0000-0000-0000-0000000000a9');
update public.questionnaire_versions set status = 'published'
where id = 'a1000000-0000-0000-0000-0000000000a9';

-- Город без кураторов: у локации нет ответственного.
insert into public.cities (id, name) values ('c0000000-0000-0000-0000-0000000000a1', 'Тестовый город');
insert into public.locations (id, city_id, brand_id, address)
values ('10c00000-0000-0000-0000-0000000000a1', 'c0000000-0000-0000-0000-0000000000a1',
  'b0000000-0000-0000-0000-000000000001', 'ул. Пустая, 1');

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-0000000000a2', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '23514');
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-0000000000a9', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '23514');
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-0000000000a1',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null, '[]', 0, 0, '{}')$q$,
  '23502');
-- Вопрос не из версии, вариант чужого вопроса, вариант вместе с «Неприменимо», вопрос дважды,
-- отрицательный максимум: отчёт целиком не загружается.
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null,
  '[{"question_id": "a3000000-0000-0000-0000-000000000001", "option_id": "a4000000-0000-0000-0000-000000000013"},
    {"question_id": "00000000-0000-0000-0000-000000000000", "option_id": null}]', 3, 3, '{}')$q$,
  '23514');
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null,
  '[{"question_id": "a3000000-0000-0000-0000-000000000001", "option_id": "a4000000-0000-0000-0000-000000000021"}]',
  3, 3, '{}')$q$, '23503');
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null,
  '[{"question_id": "a3000000-0000-0000-0000-000000000006", "option_id": "a4000000-0000-0000-0000-000000000061",
     "not_applicable": true}]', 3, 3, '{}')$q$, '23514');
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null,
  '[{"question_id": "a3000000-0000-0000-0000-000000000001", "option_id": "a4000000-0000-0000-0000-000000000013"},
    {"question_id": "a3000000-0000-0000-0000-000000000001", "option_id": "a4000000-0000-0000-0000-000000000010"}]',
  3, 3, '{}')$q$, '23505');
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', null, null, null, null, '[]', 0, -1, '{}')$q$,
  '23514');
-- Конец визита раньше начала.
select pg_temp.fails($q$select public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', '2025-11-05', '2025-11-05 16:00+06', '2025-11-05 15:00+06',
  null, null, '[]', 0, 0, '{}')$q$, '23514');
reset role;
select pg_temp.ok((select count(*) from public.assignments) = (select tasks from before)
  and (select count(*) from public.reports) = (select reports from before),
  'неудачная загрузка не оставляет ни задания, ни отчёта');

-- ─── Период, время, лимит чека ──────────────────────────────────────────────

-- Устройство в другом поясе не влияет: полночь дня визита — по Бишкеку.
set local timezone = 'America/Los_Angeles';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
create temp table more on commit drop as
select d::date as visited, public.archive_import('10c00000-0000-0000-0000-000000000002',
  'a1000000-0000-0000-0000-000000000001', d::date, null, null, null, '   ',
  '[{"question_id": "a3000000-0000-0000-0000-000000000006", "not_applicable": true}]', 3, 3,
  '{}') as report
from unnest(array['2025-11-15', '2025-11-16', '2024-02-29']) d;
reset role;
reset timezone;

select pg_temp.ok((select string_agg(m.visited || '>' || p.starts_on || '..' || p.ends_on, ' '
    order by m.visited) = '2024-02-29>2024-02-16..2024-02-29 2025-11-15>2025-11-01..2025-11-15 2025-11-16>2025-11-16..2025-11-30'
  from more m join public.reports r on r.id = m.report
  join public.assignments a on a.id = r.assignment_id join public.periods p on p.id = a.period_id),
  '15-е — первая половина, 16-е — вторая, 29 февраля — вторая половина февраля');
select pg_temp.ok((select bool_and(r.submitted_at = (m.visited::timestamp at time zone 'Asia/Bishkek')
    and r.waiter_name is null and r.visit_started_at is null and a.check_limit = 2500
    and a.curator_id = '20000000-0000-0000-0000-000000000001')
  from more m join public.reports r on r.id = m.report join public.assignments a on a.id = r.assignment_id),
  'без времени визита сдача — полночь дня по Бишкеку; пустой официант — null; лимит локации 2 500');
select pg_temp.ok((select bool_and(x.not_applicable and x.option_id is null) from more m
  join public.answers x on x.report_id = m.report), '«Неприменимо» сохраняется');

-- ─── Архивное задание не меняет статус ──────────────────────────────────────

set local role authenticated;
do $$
declare
  who uuid;
  act text;
begin
  foreach who in array array['10000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001']::uuid[] loop
    perform set_config('request.jwt.claim.sub', who::text, true);
    foreach act in array array['assign', 'unassign', 'accept', 'decline', 'start', 'submit',
      'curator_approve', 'curator_return', 'admin_approve', 'admin_return', 'reopen', 'cancel'] loop
      begin
        perform public.change_assignment((select id from arch), act, 'причина',
          '30000000-0000-0000-0000-000000000001');
        raise exception 'архивное задание: % выполнил %', who, act;
      exception when sqlstate '23514' or insufficient_privilege then null;
      end;
    end loop;
  end loop;
end $$;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$update public.assignments set status = 'cancelled', reason = 'x'
  where id = (select id from arch)$q$, '42501');
delete from public.assignments where id = (select id from arch);
-- Отчёт и ответы архива никто не правит: правит только агент задания.
update public.reports set waiter_name = 'Другой' where id = (select report from arch);
update public.answers set note = 'Другое' where report_id = (select report from arch);
delete from public.answers where report_id = (select report from arch);
reset role;
select pg_temp.ok((select a.status = 'approved' and a.archived and a.agent_id is null
    and r.waiter_name = 'Официант'
    and (select count(*) = 2 and bool_or(note = 'Хорошо') from public.answers x where x.report_id = r.id)
  from public.assignments a join public.reports r on r.assignment_id = a.id
  where a.id = (select id from arch)), 'архивное задание и отчёт не изменились');
select pg_temp.fails($q$update public.assignments set archived = false where id = (select id from arch)$q$,
  '23514');
select pg_temp.fails($q$update public.assignments set status = 'cancelled', reason = 'x'
  where id = (select id from arch)$q$, '23514');

-- ─── Кто видит архивный отчёт ───────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.reports where id = (select report from arch))
  and (select count(*) = 2 from public.answers where report_id = (select report from arch))
  and exists (select 1 from public.analytics_reports(array[(select period_id from arch)])
              where report_id = (select report from arch)),
  'куратор локации видит архивный отчёт и его в своей аналитике');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.reports where id = (select report from arch))
  and (select count(*) = 0 from public.answers where report_id = (select report from arch))
  and not exists (select 1 from public.analytics_reports(array[(select period_id from arch)])
                  where report_id = (select report from arch)),
  'второй куратор того же города архивный отчёт не видит');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 0 from public.reports where id = (select report from arch))
  and (select count(*) = 0 from public.assignments where id = (select id from arch)),
  'куратор другого города не видит');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.reports where id = (select report from arch))
  and (select count(*) = 0 from public.assignments where id = (select id from arch))
  and not exists (select 1 from public.agent_tasks() t where t.id = (select id from arch))
  and not exists (select 1 from public.agent_history() h where h.id = (select id from arch)),
  'агент архивное задание не видит ни в задачах, ни в истории');
reset role;
set local role anon;
select pg_temp.fails('select 1 from public.reports', '42501');
reset role;

-- ─── Аналитика: архив входит ────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 and bool_and(agent_id is null and pg_temp.near(percent, 50)
    and location_id = '10c00000-0000-0000-0000-000000000001')
  from public.analytics_reports(array[(select period_id from arch)])), 'analytics_reports: архив, 50%');
select pg_temp.ok((select count(*) = 2 from public.analytics_answers(array[(select period_id from arch)])
  where report_id = (select report from arch)), 'analytics_answers: два ответа архива');
select pg_temp.ok((select (o -> 'score' ->> 'reports')::int = 1
    and pg_temp.near((o -> 'score' ->> 'percent')::numeric, 50)
    and (o -> 'visits' ->> 'approved')::int = 1 and (o -> 'payouts' ->> 'pending')::int = 0
  from public.analytics_overview((select period_id from arch)) o), 'analytics_overview: визит без выплаты');
select pg_temp.ok((select pg_temp.near(percent, 50) from public.analytics_locations((select period_id from arch))
  where location_id = '10c00000-0000-0000-0000-000000000001'), 'analytics_locations: локация с архивом');
select pg_temp.ok((select reports = 1 and pg_temp.near(percent, 50)
  from public.analytics_trend((select period_id from arch), null, null,
    '10c00000-0000-0000-0000-000000000001') where period_id = (select period_id from arch)),
  'analytics_trend: архив в тренде');
select pg_temp.ok((select jsonb_path_exists(public.analytics_location('10c00000-0000-0000-0000-000000000001',
    (select period_id from arch)), '$.reports[*] ? (@.assignment_id == $id)',
    jsonb_build_object('id', (select id from arch)))), 'analytics_location: архив в карточке локации');
select pg_temp.ok((select count(*) = 2 and bool_and(visited_at = '2025-12-21 15:25+06')
  from public.analytics_export_answers((select period_id from arch))), 'выгрузка ответов: архив, время визита');
select pg_temp.ok((select count(*) = 1 and bool_and(agent_name is null)
  from public.review_queue((select id from arch))), 'админ открывает архивный отчёт из карточки');

-- ─── Статистика агентов и выплаты: архива нет ───────────────────────────────

select pg_temp.ok((select count(*) = 4 and bool_and(agent_id is not null) and sum(visits) = 0
    and sum(compared) = 0 and sum(submitted) = 0
  from public.analytics_agents(1, 10)), 'статистика агентов: архив не визит и не сравнение');
select pg_temp.ok((select count(*) = 0 from public.payouts_register((select period_id from arch))),
  'в реестре выплат архива нет');
select pg_temp.ok(not exists (select 1 from public.payout_periods() where id = (select period_id from arch)),
  'период архива не попадает в выплаты');
reset role;

-- Принятый отчёт агента в той же локации не сравнивается с архивом.
set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit)
values ('ac000000-0000-0000-0000-0000000000a1', (public.ensure_period('2025-10-20')).id,
  '10c00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001', 'approved', 'a1000000-0000-0000-0000-000000000001', 2000);
insert into public.reports (assignment_id, questionnaire_version_id, score_points, score_max, submitted_at)
values ('ac000000-0000-0000-0000-0000000000a1', 'a1000000-0000-0000-0000-000000000001', 4, 4, '2025-10-20');
set local session_replication_role = origin;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select visits = 1 and submitted = 1 and compared = 0 and bias is null
    and pg_temp.near(percent, 100)
  from public.analytics_agents(1, 10) where agent_id = '30000000-0000-0000-0000-000000000001'),
  'агент не сравнивается с архивом той же локации');

-- ─── Отчёт заведению: архив входит, имени агента и официанта нет ────────────

select pg_temp.ok((select visits = 1 and planned = 1 and state = 'draft' and pg_temp.near(percent, 50)
  from public.venue_month('2025-12-01') where location_id = '10c00000-0000-0000-0000-000000000001'),
  'месяц заведения: архивный визит, можно сформировать');
select pg_temp.ok(public.venue_reports_generate('2025-12-01', '10c00000-0000-0000-0000-000000000001') = 1,
  'черновик отчёта заведению по архиву');
select pg_temp.ok((select (d ->> 'reports')::int = 1 and pg_temp.near((d ->> 'percent')::numeric, 50)
    and d::text not like '%Официант%' and d::text not like '%30000000-0000-0000-0000-00000000000%'
  from (select public.venue_report(v.id) as d from public.venue_reports v
        where v.location_id = '10c00000-0000-0000-0000-000000000001' and v.month = '2025-12-01') x),
  'отчёт заведению: архивный визит, без имён');
reset role;

select pg_temp.ok((select count(*) from public.payouts) = (select payouts from counts)
  and (select count(*) from public.notifications) = (select notifications from counts),
  'после всех загрузок ни выплат, ни уведомлений');

-- ─── Смена опросника у бренда ───────────────────────────────────────────────

-- SPEC 4: архив загружается «на опубликованную версию опросника локации». Опросник из Excel
-- публикуют и назначают бренду, у которого уже был опросник; скрипт берёт текущий опросник
-- бренда. Загрузка архива за прошлые периоды должна пройти.
insert into public.questionnaires (id, name) values ('a0000000-0000-0000-0000-0000000000b1', 'Из Excel');
insert into public.questionnaire_versions (id, questionnaire_id, number)
values ('a1000000-0000-0000-0000-0000000000b1', 'a0000000-0000-0000-0000-0000000000b1', 1);
select public.copy_version_content('a1000000-0000-0000-0000-000000000001',
  'a1000000-0000-0000-0000-0000000000b1');
update public.questionnaire_versions set status = 'published'
where id = 'a1000000-0000-0000-0000-0000000000b1';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.assign_questionnaire('a0000000-0000-0000-0000-0000000000b1',
  array['b0000000-0000-0000-0000-000000000003'::uuid]);
select pg_temp.ok(public.archive_import('10c00000-0000-0000-0000-000000000003',
  'a1000000-0000-0000-0000-0000000000b1', '2025-09-05', null, null, null, null, '[]', 0, 0, '{}')
  is not null, 'архив на опубликованной версии текущего опросника бренда');
reset role;

rollback;
