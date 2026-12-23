-- Реестр выплат и история агента (#26): отметки, права, суммы.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/payouts.test.sql (на базе с seed.sql, всё откатывается)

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
select set_config('app.submit_checked', 'on', true);

create temp table t on commit drop as
select a.id as t1, a.period_id as period from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, review, receipt_amount, visit_started_at)
values ((select t1 from t), 'Хорошо', 2600, now());
select public.change_assignment((select t1 from t), 'submit');
-- На проверке: в истории есть, балла и выплаты нет.
select pg_temp.ok((select count(*) = 1 and min(payout_id::text) is null and min(score_points) is null
  from public.agent_history()), 'в истории сданный визит без выплаты');
select pg_temp.fails($q$select * from public.payouts_register((select period from t))$q$, '42501');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_approve');
select pg_temp.fails($q$select * from public.payouts_register((select period from t))$q$, '42501');
select pg_temp.fails($q$select public.mark_payouts(array(select id from public.payouts), 'send')$q$, '42501');

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'admin_approve');
create temp table pay on commit drop as select id from public.payouts where assignment_id = (select t1 from t);
grant select on pay to authenticated;
select pg_temp.ok((select count(*) = 1 and min(amount) = 2000 and min(receipt_amount) = 2600
    and min(status::text) = 'pending' and min(agent_name) is not null
  from public.payouts_register((select period from t))), 'в реестре: лимит к выплате, чек 2600');

-- Агент не подтверждает то, что ещё не отправлено.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'receive') = 0, 'получить до отправки нельзя');
select pg_temp.fails($q$select public.mark_payouts(array(select id from pay), 'send')$q$, '42501');

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.mark_payouts(array(select id from pay), 'pay')$q$, '23514');
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'send') = 1, 'отправлено');
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'send') = 0, 'повтор не меняет');
select pg_temp.ok((select status = 'sent' and sent_at is not null from public.payouts where id = (select id from pay)), 'дата отправки');
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'unsend') = 1, 'отметку отменили');
select pg_temp.ok((select status = 'pending' and sent_at is null from public.payouts where id = (select id from pay)), 'снова к выплате');
select public.mark_payouts(array(select id from pay), 'send');

-- Чужой агент не подтверждает, свой — да.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'receive') = 0, 'чужой агент не подтверждает');
select pg_temp.ok((select count(*) = 0 from public.agent_history() where id = (select t1 from t)), 'чужая история пуста');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'receive') = 1, 'агент подтвердил');
select pg_temp.ok((select payout_status = 'received' and received_at is not null and status = 'approved'
  from public.agent_history() where id = (select t1 from t)), 'в истории получено');

-- Полученное админ уже не отменяет.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.mark_payouts(array(select id from pay), 'unsend') = 0, 'полученное не отменить');
select pg_temp.fails($q$select * from public.agent_history()$q$, '42501');
reset role;


-- ─── Пачки, журнал, реестр по периоду, суммы на краях ──────────────────────
-- Данные создаются в прошедших периодах с фиксированными датами: тест не зависит от сегодняшнего дня.

-- Визит в нужном статусе с отчётом; 'approved' ставится обновлением, чтобы выплату создал триггер.
create function pg_temp.visit(day date, loc uuid, agent uuid, target text, receipt integer,
  points integer default null, maximum integer default null) returns uuid
language plpgsql as $$
declare
  task uuid;
begin
  insert into public.assignments (period_id, location_id, agent_id, status)
  values ((public.ensure_period(day)).id, loc, agent,
    case when target = 'approved' then 'admin_review' else target end::public.assignment_status)
  returning id into task;
  insert into public.reports (assignment_id, questionnaire_version_id, receipt_amount, score_points, score_max,
    visit_started_at, submitted_at)
  select task, a.questionnaire_version_id, receipt, points, maximum, '2025-03-05 12:00+06', '2025-03-05 14:00+06'
  from public.assignments a where a.id = task;
  if target = 'approved' then
    update public.assignments set status = 'approved' where id = task;
  end if;
  return task;
end $$;

-- Лимит 0 у третьей локации: компенсации нет совсем.
update public.locations set check_limit = 0 where id = '10c00000-0000-0000-0000-000000000003';

create temp table fx (name text primary key, task uuid, payout uuid) on commit drop;
-- Первый период: другой лимит у локации (2 500), чек на 1 больше лимита 2 000, лимит 0.
insert into fx (name, task) values
  ('x1', pg_temp.visit('2025-03-01', '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'approved', 2600, 40, 50)),
  ('x2', pg_temp.visit('2025-03-01', '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'approved', 2001)),
  ('x3', pg_temp.visit('2025-03-01', '10c00000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'approved', 500)),
-- Второй период: чек 1 999 и чек 0.
  ('x4', pg_temp.visit('2025-03-16', '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', 1999)),
  ('x5', pg_temp.visit('2025-03-16', '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'approved', 0)),
-- Третий период: чек 2 000 ровно, сдан и ждёт куратора (балл уже посчитан), возвращён на доработку.
  ('x6', pg_temp.visit('2025-04-01', '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', 2000, 10, 20)),
  ('x7', pg_temp.visit('2025-04-01', '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'curator_review', 900, 30, 40)),
-- Четвёртый период: на проверке у админа, возвращён на доработку.
  ('x8', pg_temp.visit('2025-04-16', '10c00000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'returned', 900, 30, 40)),
  ('x9', pg_temp.visit('2025-04-16', '10c00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'admin_review', 2500, 5, 10));
update fx set payout = p.id from public.payouts p where p.assignment_id = fx.task;
grant select on fx to authenticated;
create temp table march on commit drop as select (public.ensure_period('2025-03-01')).id;
grant select on march to authenticated;

select pg_temp.ok((select string_agg(fx.name || '=' || p.amount, ',' order by fx.name)
  from fx join public.payouts p on p.id = fx.payout) = 'x1=2500,x2=2000,x3=0,x4=1999,x5=0,x6=2000',
  'суммы: min(чек, лимит) на краях, лимит 0, чек 0');
select pg_temp.ok((select count(*) = 3 from fx where payout is null), 'без принятия выплаты нет');

create function pg_temp.st(n text) returns text language sql as $$
  select p.status::text from public.payouts p join fx on fx.payout = p.id where fx.name = n $$;
create function pg_temp.audits(n text) returns text language sql as $$
  select coalesce(string_agg(l.from_value || '>' || l.to_value || '@' || right(l.actor_id::text, 1), ',' order by l.id), '')
  from public.audit_log l join fx on fx.payout = l.entity_id
  where fx.name = n and l.entity = 'payout' and l.action = 'status_changed' $$;
grant execute on function pg_temp.st(text), pg_temp.audits(text) to authenticated;

set local role authenticated;

-- Реестр: только выплаты выбранного периода.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select string_agg(r.assignment_id::text, ',' order by r.assignment_id)
  from public.payouts_register((select id from march)) r)
  = (select string_agg(task::text, ',' order by task) from fx where name in ('x1', 'x2', 'x3')),
  'в реестре периода только его выплаты');
select pg_temp.ok((select r.amount = 2500 and r.receipt_amount = 2600 and r.check_limit = 2500
    and r.city_name is not null and r.visit_at = '2025-03-05 12:00+06'
  from public.payouts_register((select id from march)) r
  where r.assignment_id = (select task from fx where name = 'x1')), 'строка реестра: лимит локации, чек, время визита');
select pg_temp.ok((select r.amount = 0 and r.check_limit = 0 and r.receipt_amount = 500
  from public.payouts_register((select id from march)) r
  where r.assignment_id = (select task from fx where name = 'x3')), 'лимит 0: к выплате 0');
select pg_temp.ok((select count(*) = 0 from public.payouts_register(gen_random_uuid())), 'чужой id периода: пусто');
select pg_temp.ok((select count(*) = 0 from public.payouts_register(null)), 'период null: пусто');

-- Список периодов реестра: текущий и те, где есть выплаты; новые сверху; сколько не отправлено.
select pg_temp.ok((select string_agg(pp.starts_on || ':' || pp.pending, ',' order by pp.ordinality)
  from public.payout_periods() with ordinality pp where pp.starts_on < '2026-01-01')
  = '2025-04-01:1,2025-03-16:2,2025-03-01:3', 'периоды с выплатами: ' || (select string_agg(pp.starts_on || ':' || pp.pending, ',')
  from public.payout_periods() pp));
select pg_temp.ok((select pp.pending = 0 from public.payout_periods() pp where pp.id = (select period from t)),
  'текущий период в списке, его выплата уже отправлена');

-- Пустая пачка и null ничего не меняют.
select pg_temp.ok(public.mark_payouts('{}', 'send') = 0, 'пустой массив');
select pg_temp.ok(public.mark_payouts(null, 'send') = 0, 'null вместо массива');
select pg_temp.ok(public.mark_payouts(array[null]::uuid[], 'send') = 0, 'массив из null');
select pg_temp.fails($q$select public.mark_payouts(array(select payout from fx where payout is not null), 'SEND')$q$, '23514');
select pg_temp.ok((select count(*) = 6 from public.payouts p join fx on fx.payout = p.id where p.status = 'pending'),
  'после ошибочных вызовов всё ещё к выплате');

-- Готовим смешанные статусы: x1, x2 отправлены, x3 получен.
select pg_temp.ok(public.mark_payouts(array(select payout from fx where name in ('x1', 'x2', 'x3')), 'send') = 3, 'отправили три');
-- Вся проверка в одной транзакции, где now() не меняется: сдвигаем дату отправки в прошлое,
-- чтобы заметить, если повторная отметка или «Получил» её перезапишут.
reset role;
update public.payouts set sent_at = '2025-03-10 10:00+06' where id in (select payout from fx where name in ('x1', 'x3'));
set local role authenticated;
create temp table sent_before on commit drop as
  select p.id, p.sent_at from public.payouts p join fx on fx.payout = p.id where fx.name in ('x1', 'x3');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok(public.mark_payouts(array(select payout from fx where name = 'x3'), 'receive') = 1, 'агент 3 получил');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- Пачка со смешанными статусами, повторами, чужими и несуществующими id.
select pg_temp.ok(public.mark_payouts(
  array(select payout from fx where payout is not null and name <> 'x6')
    || array(select payout from fx where name = 'x4')
    || array[gen_random_uuid(), (select task from fx where name = 'x1'), null]::uuid[], 'send') = 2,
  'смешанная пачка: изменились только x4 и x5');
select pg_temp.ok((select string_agg(fx.name || '=' || pg_temp.st(fx.name), ',' order by fx.name) from fx where payout is not null)
  = 'x1=sent,x2=sent,x3=received,x4=sent,x5=sent,x6=pending', 'статусы после пачки');
select pg_temp.ok((select bool_and(p.sent_at = b.sent_at) from public.payouts p join sent_before b using (id)),
  'повторная отметка и «Получил» не сдвигают дату отправки');

-- Отмена пачкой: полученное не трогается, к выплате — тоже.
select pg_temp.ok(public.mark_payouts(array(select payout from fx where payout is not null), 'unsend') = 4,
  'отменили четыре отправленные');
select pg_temp.ok((select p.status = 'received' and p.sent_at is not null and p.received_at is not null
  from public.payouts p join fx on fx.payout = p.id where fx.name = 'x3'), 'полученное осталось с датами');
select pg_temp.ok((select bool_and(p.sent_at is null and p.received_at is null) from public.payouts p
  join fx on fx.payout = p.id where fx.name in ('x1', 'x2', 'x4', 'x5', 'x6')), 'отменённые без дат');
select pg_temp.ok(public.mark_payouts(array(select payout from fx where name in ('x1', 'x2', 'x4')), 'send') = 3, 'снова отправили');

-- Агент 1 подтверждает пачкой: своё отправленное, своё к выплате, чужое отправленное.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.mark_payouts(array(select payout from fx where name in ('x1', 'x5', 'x2')), 'receive') = 1,
  'агент подтверждает только своё отправленное');
select pg_temp.ok(pg_temp.st('x1') = 'received' and pg_temp.st('x5') = 'pending', 'x1 получено, x5 к выплате');
select pg_temp.ok(public.mark_payouts(array(select payout from fx where name = 'x1'), 'receive') = 0, 'повтор «Получил»');
select pg_temp.fails($q$select public.mark_payouts(array(select payout from fx where name = 'x4'), 'unsend')$q$, '42501');
select pg_temp.fails($q$select * from public.payout_periods()$q$, '42501');
select pg_temp.fails($q$select * from public.payouts_register((select id from march))$q$, '42501');
select pg_temp.fails($q$update public.payouts set status = 'received', received_at = now()
  where id = (select payout from fx where name = 'x4')$q$, '42501');
-- Чужие выплаты агенту не видны даже в таблице.
select pg_temp.ok((select count(*) = 0 from public.payouts where id = (select payout from fx where name = 'x2')), 'чужая выплата не видна');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.st('x2') = 'sent', 'агент 2 видит свою выплату');

-- Журнал: каждая смена статуса — одна запись с автором, пропущенные не пишутся.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.audits('x1') = 'pending>sent@1,sent>pending@1,pending>sent@1,sent>received@1', 'журнал x1: ' || pg_temp.audits('x1'));
select pg_temp.ok(pg_temp.audits('x3') = 'pending>sent@1,sent>received@3', 'журнал x3: ' || pg_temp.audits('x3'));
select pg_temp.ok(pg_temp.audits('x5') = 'pending>sent@1,sent>pending@1', 'журнал x5: ' || pg_temp.audits('x5'));
select pg_temp.ok(pg_temp.audits('x6') = '', 'журнал x6 пуст: статус не менялся');

-- Куратор: ни реестра, ни отметок, ни прямой записи.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select * from public.payouts_register((select id from march))$q$, '42501');
select pg_temp.fails($q$select public.mark_payouts(array(select payout from fx where name = 'x2'), 'unsend')$q$, '42501');
select pg_temp.fails($q$select public.mark_payouts(array(select payout from fx where name = 'x2'), 'receive')$q$, '42501');
select pg_temp.fails($q$select * from public.agent_history()$q$, '42501');
select pg_temp.fails($q$select * from public.payout_periods()$q$, '42501');
select pg_temp.ok((select count(*) = 0 from public.payouts), 'куратор не видит выплат');
select pg_temp.fails($q$update public.payouts set status = 'pending', sent_at = null where id = (select payout from fx where name = 'x2')$q$, '42501');
select pg_temp.ok(pg_temp.st('x2') is null, 'куратору статус не виден');

-- Неактивный агент не подтверждает даже своё.
reset role;
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.mark_payouts(array(select payout from fx where name = 'x2'), 'receive')$q$, '42501');
reset role;
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000002';

-- Гость без входа: функции закрыты.
grant execute on function pg_temp.fails(text, text) to anon;
set local role anon;
select pg_temp.fails($q$select public.mark_payouts('{}', 'send')$q$, '42501');
select pg_temp.fails($q$select * from public.payouts_register(null)$q$, '42501');
select pg_temp.fails($q$select * from public.payout_periods()$q$, '42501');
select pg_temp.fails($q$select * from public.agent_history()$q$, '42501');
select pg_temp.fails($q$select * from public.payouts$q$, '42501');
reset role;

-- История агента 1: сданные визиты с выплатой, балл только у принятых.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
create temp table h on commit drop as
  select fx.name, hh.* from public.agent_history() with ordinality hh left join fx on fx.task = hh.id;
select pg_temp.ok((select string_agg(coalesce(name, '?'), ',' order by name) from h where period_starts_on < '2026-01-01')
  = 'x1,x4,x5,x6,x7,x9', 'в истории сданные: без возвращённого x8 и чужого x2: '
  || (select string_agg(coalesce(name, '?'), ',' order by name) from h));
select pg_temp.ok((select score_points = 40 and score_max = 50 and payout_amount = 2500 and payout_status = 'received'
  and receipt_amount = 2600 and check_limit = 2500 from h where name = 'x1'), 'x1: балл, выплата, получено');
select pg_temp.ok((select score_points is null and score_max is null and payout_id is null and status = 'curator_review'
  from h where name = 'x7'), 'x7 у куратора: без балла и выплаты');
select pg_temp.ok((select score_points is null and payout_id is null and status = 'admin_review' from h where name = 'x9'),
  'x9 у админа: без балла');
select pg_temp.ok((select payout_amount = 0 and payout_status = 'pending' from h where name = 'x5'), 'x5: чек 0, выплата 0');
select pg_temp.ok((select string_agg(name, ',' order by ordinality) from h where period_starts_on < '2026-01-01')
  like 'x9,%,x1', 'новые периоды сверху: ' || (select string_agg(name, ',' order by ordinality) from h));
reset role;

-- Переназначение и отмена в текущем периоде: визит в истории у того, кто сдал.
-- Агент 1 принял и начал заполнять, куратор отдал локацию агенту 2 (черновик агента 1 удаляется).
create temp table cur on commit drop as
  select a.id from public.assignments a where a.location_id = '10c00000-0000-0000-0000-000000000002'
    and a.period_id = (select period from t) and a.status = 'planned';
grant select on cur to authenticated;
create temp table loc3 on commit drop as
  select a.id from public.assignments a where a.location_id = '10c00000-0000-0000-0000-000000000003'
    and a.period_id = (select period from t);
grant select on loc3 to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select id from cur), 'assign', null, '30000000-0000-0000-0000-000000000001');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select id from cur), 'accept');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select id from cur), 'assign', null, '30000000-0000-0000-0000-000000000002');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select public.change_assignment((select id from cur), 'accept');
select public.change_assignment((select id from cur), 'start');
insert into public.reports (assignment_id, receipt_amount) values ((select id from cur), 300);
select public.change_assignment((select id from cur), 'submit');
select pg_temp.ok((select count(*) = 1 and min(receipt_amount) = 300 and min(check_limit) = 2500
  from public.agent_history() where id = (select id from cur)), 'после переназначения визит в истории нового агента');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.agent_history() where id = (select id from cur)),
  'у прежнего агента визита нет');
-- Отменённое задание в историю не попадает.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select public.change_assignment((select id from loc3), 'cancel', 'Закрыто на ремонт');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 0 from public.agent_history() where period_starts_on > '2026-01-01'),
  'отменённое задание не в истории');
reset role;

-- Действие null — такое же неизвестное действие, как любое другое: ошибка, а не тихий ноль.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.mark_payouts(array(select payout from fx where payout is not null), null)$q$, '23514');
reset role;

rollback;

\echo payouts tests: ok
