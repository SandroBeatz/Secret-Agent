-- Отправка отчёта (#23): только service_role, от имени агента, балл пишет сервер.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/submit.test.sql (на базе с seed.sql, всё откатывается)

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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to authenticated, service_role;

-- Задание 1 seed: агент 30…01, «назначено».
create temp table t on commit drop as
select id as t1 from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated, service_role;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, review) values ((select t1 from t), 'Хорошо');

-- Агент не может вызвать submit_report и подставить балл.
select pg_temp.fails($q$select public.submit_report((select t1 from t),
  '30000000-0000-0000-0000-000000000001', gen_random_uuid(), 100, 100, '{}')$q$, '42501');
-- И не пишет балл сам.
select pg_temp.fails($q$update public.reports set score_points = 100, score_max = 100$q$, '42501');

-- Сервер отправляет от имени агента.
reset role;
set local role service_role;
set local request.jwt.claim.sub = '';
select pg_temp.ok(public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000001', 42, 50, '{"byCategory": {}, "bySection": {}}') = 'curator_review',
  'отчёт у куратора');
-- Повтор того же запроса (ответ потерялся) — без ошибки, статус тот же.
select pg_temp.ok(public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000001', 42, 50, '{}') = 'curator_review', 'повтор безопасен');
reset role;
select pg_temp.ok((select score_points = 42 and score_max = 50 and submitted_at is not null
  from public.reports where assignment_id = (select t1 from t)), 'балл и время отправки записаны');
select pg_temp.ok((select actor_id = '30000000-0000-0000-0000-000000000001' from public.audit_log
  where entity_id = (select t1 from t) and request_id = 'b0000000-0000-0000-0000-000000000001' limit 1),
  'в журнале — агент');

-- Чужой агент через сервер не отправит.
set local role service_role;
select pg_temp.fails($q$select public.submit_report((select t1 from t),
  '30000000-0000-0000-0000-000000000002', gen_random_uuid(), 1, 1, '{}')$q$, '42501');
-- Уже отправлен: повторная отправка новым запросом — неверный переход.
select pg_temp.fails($q$select public.submit_report((select t1 from t),
  '30000000-0000-0000-0000-000000000001', gen_random_uuid(), 1, 1, '{}')$q$, '23514');
reset role;

-- ─── tester (#23): доработка, срок, переходы, требования, чек ─────────────────

-- Код подсказки ошибки (hint): так видно, какой отказ вернёт функция submit-report.
create function pg_temp.hint_of(statement text) returns text
language plpgsql as $$
declare
  h text;
begin
  begin
    execute statement;
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    return coalesce(h, sqlstate);
  end;
  return 'ok';
end $$;
grant execute on function pg_temp.hint_of(text) to authenticated, service_role;
grant execute on function pg_temp.fails(text, text) to anon;

insert into t (t1) values (null);
create temp table t2 on commit drop as
select
  (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000003') as t3,
  (select id from public.assignments where location_id = '10c00000-0000-0000-0000-000000000004') as t4;
grant select on t2 to authenticated, service_role;
delete from t where t1 is null;

-- Требования к визиту задания 1 и 3 (куратор задал при раздаче).
insert into public.assignment_requirements (assignment_id, text, position) values
  ((select t1 from t), 'Горячее + напиток', 1),
  ((select t3 from t2), 'Оплатить картой', 1);

-- Возврат на доработку → правка → снова отправка (раздел 5, агент п. 5).
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'curator_return', 'Нет фото блюда')
  = 'returned', 'куратор вернул');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
with u as (update public.reports set review = 'Исправил'
  where assignment_id = (select t1 from t) returning 1)
select pg_temp.ok(count(*) = 1, 'на доработке агент правит отзыв') from u;
with u as (update public.assignment_requirements set is_done = true
  where assignment_id = (select t1 from t) returning 1)
select pg_temp.ok(count(*) = 1, 'на доработке агент отмечает требование') from u;
reset role;
-- Срок периода прошёл: на доработке это не мешает (раздел 6).
update public.periods set deadline = now() - interval '1 day'
where id = (select period_id from public.assignments where id = (select t1 from t));
set local role service_role;
select pg_temp.ok(public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000002', 45, 50, '{}') = 'curator_review',
  'после доработки отчёт снова у куратора');
reset role;
select pg_temp.ok((select score_points = 45 and score_max = 50 from public.reports
  where assignment_id = (select t1 from t)), 'балл пересчитан при повторной отправке');
select pg_temp.ok((select status = 'curator_review' from public.assignments where id = (select t1 from t)),
  'статус у куратора');

-- После отправки агент ничего не меняет: ни отзыв, ни чек, ни требования.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
with u as (update public.reports set review = 'Поздно', receipt_amount = 1
  where assignment_id = (select t1 from t) returning 1)
select pg_temp.ok(count(*) = 0, 'у куратора отчёт не правится') from u;
with u as (update public.assignment_requirements set is_done = false
  where assignment_id = (select t1 from t) returning 1)
select pg_temp.ok(count(*) = 0, 'у куратора требования не правятся') from u;
reset role;

-- Срок прошёл, задание в работе — отправка отклонена с deadline_passed.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
reset role;
update public.periods set deadline = now() + interval '1 day'
where id = (select period_id from public.assignments where id = (select t3 from t2));
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
-- Отчёта нет — отправлять нечего.
select public.change_assignment((select t3 from t2), 'start');
reset role;
set local role service_role;
select pg_temp.ok(pg_temp.hint_of($q$select public.submit_report((select t3 from t2),
  '30000000-0000-0000-0000-000000000003', gen_random_uuid(), 1, 1, '{}')$q$) = 'invalid_transition',
  'без отчёта — invalid_transition');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
insert into public.reports (assignment_id, review, receipt_amount) values ((select t3 from t2), 'Ок', 1999);
-- Требование: агент отмечает выполнение, но не меняет текст; чужой агент не видит и не меняет.
with u as (update public.assignment_requirements set is_done = true
  where assignment_id = (select t3 from t2) returning 1)
select pg_temp.ok(count(*) = 1, 'агент отмечает своё требование') from u;
select pg_temp.fails($q$update public.assignment_requirements set text = 'Ничего не заказывать'
  where assignment_id = (select t3 from t2)$q$, '42501');
-- Чек только из своей папки своего задания.
select pg_temp.fails($q$update public.reports
  set receipt_path = (select t1 from t)::text || '/30000000-0000-0000-0000-000000000003/x.jpg'
  where assignment_id = (select t3 from t2)$q$, '42501');
select pg_temp.fails($q$update public.reports
  set receipt_path = (select t3 from t2)::text || '/30000000-0000-0000-0000-000000000001/x.jpg'
  where assignment_id = (select t3 from t2)$q$, '42501');
with u as (update public.reports
  set receipt_path = (select t3 from t2)::text || '/30000000-0000-0000-0000-000000000003/r.jpg'
  where assignment_id = (select t3 from t2) returning 1)
select pg_temp.ok(count(*) = 1, 'чек в своей папке') from u;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.assignment_requirements
  where assignment_id = (select t3 from t2)), 'чужой агент не видит требования');
with u as (update public.assignment_requirements set is_done = false
  where assignment_id = (select t3 from t2) returning 1)
select pg_temp.ok(count(*) = 0, 'чужой агент не отмечает требования') from u;
with u as (update public.reports set review = 'Чужой'
  where assignment_id = (select t3 from t2) returning 1)
select pg_temp.ok(count(*) = 0, 'чужой агент не правит отзыв') from u;
-- Куратор другого города не видит ни отчёт, ни требования.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 0 from public.reports where assignment_id = (select t3 from t2)),
  'куратор другого города не видит отчёт');
select pg_temp.ok((select count(*) = 0 from public.assignment_requirements
  where assignment_id = (select t3 from t2)), 'куратор другого города не видит требования');
reset role;
-- Гость без входа не видит отчёты и требования.
set local role anon;
select pg_temp.fails($q$select count(*) from public.assignment_requirements$q$, '42501');
select pg_temp.fails($q$select count(*) from public.reports$q$, '42501');
reset role;

-- Срок прошёл (дедлайн периода и продления нет).
update public.periods set deadline = now() - interval '1 minute'
where id = (select period_id from public.assignments where id = (select t3 from t2));
set local role service_role;
select pg_temp.ok(pg_temp.hint_of($q$select public.submit_report((select t3 from t2),
  '30000000-0000-0000-0000-000000000003', gen_random_uuid(), 1, 1, '{}')$q$) = 'deadline_passed',
  'срок прошёл — deadline_passed');
-- Куратор не отправит за агента через сервер.
select pg_temp.fails($q$select public.submit_report((select t3 from t2),
  '20000000-0000-0000-0000-000000000002', gen_random_uuid(), 1, 1, '{}')$q$, '42501');
reset role;
-- «Разрешить сдать»: продление после срока — отправка проходит.
update public.assignments set late_until = now() + interval '1 hour' where id = (select t3 from t2);
set local role service_role;
select pg_temp.ok(public.submit_report((select t3 from t2), '30000000-0000-0000-0000-000000000003',
  gen_random_uuid(), 3, 5, '{}') = 'curator_review', 'с продлением отправка проходит');
reset role;
select pg_temp.ok((select score_points = 3 and score_max = 5 and receipt_amount = 1999
  from public.reports where assignment_id = (select t3 from t2)), 'балл записан, чек на месте');

-- Задание «назначено» и «принято»: отправлять нельзя. Срок снова впереди.
update public.periods set deadline = now() + interval '1 day';
set local role service_role;
select pg_temp.ok(pg_temp.hint_of($q$select public.submit_report((select t4 from t2),
  '30000000-0000-0000-0000-000000000004', gen_random_uuid(), 1, 1, '{}')$q$) = 'invalid_transition',
  'из «назначено» — invalid_transition');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select public.change_assignment((select t4 from t2), 'accept');
insert into public.reports (assignment_id, review) values ((select t4 from t2), 'Черновик');
reset role;
set local role service_role;
select pg_temp.ok(pg_temp.hint_of($q$select public.submit_report((select t4 from t2),
  '30000000-0000-0000-0000-000000000004', gen_random_uuid(), 1, 1, '{}')$q$) = 'invalid_transition',
  'из «принято» — invalid_transition');
reset role;

-- Полноту и балл проверяет сервер (решения #80, п. 2 и 5): агент не должен отправить
-- отчёт мимо submit-report — пустой, без чека, отзыва и балла.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select public.change_assignment((select t4 from t2), 'start');
select pg_temp.fails($q$select public.change_assignment((select t4 from t2), 'submit')$q$, '42501');
reset role;

rollback;

\echo submit tests: ok
