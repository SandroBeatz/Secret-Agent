-- Финальная проверка админом (#25): принять с выплатой, вернуть куратору, очередь.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/admin_review.test.sql (на базе с seed.sql, всё откатывается)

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
select a.id as t1 from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
-- Чек больше лимита: компенсация — лимит.
insert into public.reports (assignment_id, review, receipt_amount) values ((select t1 from t), 'Хорошо', 999999);
select public.change_assignment((select t1 from t), 'submit');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_approve');
select pg_temp.ok((select curator_approved_at is not null and not admin_returned from public.review_queue()
  where id = (select t1 from t)), 'одобрен куратором, не возвращён админом');
-- Куратор не принимает за админа.
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'admin_approve')$q$, '42501');

-- Админ возвращает куратору: комментарий обязателен.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'admin_return')$q$, '23514');
select public.change_assignment((select t1 from t), 'admin_return', 'Проверьте чек');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select admin_returned and status = 'curator_review' and return_comment = 'Проверьте чек'
  from public.review_queue() where id = (select t1 from t)), 'куратор видит возврат админа');
select public.change_assignment((select t1 from t), 'curator_approve');
select pg_temp.ok((select not admin_returned from public.review_queue() where id = (select t1 from t)),
  'после повторного одобрения метка снята');

-- Админ принимает: выплата создана одна, сумма — меньшее из чека и лимита.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'admin_approve', null, null,
  'a0000000-0000-0000-0000-0000000000aa') = 'approved', 'принят');
select public.change_assignment((select t1 from t), 'admin_approve', null, null, 'a0000000-0000-0000-0000-0000000000aa');
select pg_temp.ok((select count(*) = 1 from public.payouts where assignment_id = (select t1 from t)), 'одна выплата');
select pg_temp.ok((select p.amount = a.check_limit and p.status = 'pending'
    and p.agent_id = '30000000-0000-0000-0000-000000000001'
  from public.payouts p join public.assignments a on a.id = p.assignment_id
  where p.assignment_id = (select t1 from t)), 'сумма — лимит, ждёт отправки');
select pg_temp.ok((select count(*) = 1 from public.review_queue() where id = (select t1 from t) and status = 'approved'),
  'админ видит принятый');
-- Выплату не создать и не изменить напрямую.
select pg_temp.fails($q$update public.payouts set amount = 1$q$, '42501');

-- Куратор принятые в очереди не видит, агент видит свою выплату.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id = (select t1 from t)),
  'у куратора принятого нет');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.payouts), 'агент видит выплату');
reset role;

-- ─── tester: края выплаты, повторы, круг возвратов, права (#25) ─────────────────────────
-- Задания создаются прямо в статусе «у куратора» в периодах 2020 года: проверка куратором
-- и админом от даты не зависит, а дедлайн этих периодов давно прошёл (просрочка ниже).

insert into public.periods (starts_on, ends_on, deadline)
select d, case when extract(day from d) = 1 then d + 14
               else (date_trunc('month', d) + interval '1 month - 1 day')::date end,
       '2020-01-01 00:00:00+06'::timestamptz + (n || ' months')::interval
from (values ('2020-01-01'::date, 1), ('2020-01-16', 2), ('2020-02-01', 3), ('2020-02-16', 4),
             ('2020-03-01', 5), ('2020-03-16', 6), ('2020-04-01', 7), ('2020-04-16', 8)) v (d, n);

-- Локация с лимитом 0 у куратора Бишкек 1.
insert into public.locations (id, city_id, brand_id, address, curator_id, check_limit) values
  ('10c00000-0000-0000-0000-0000000000f0', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-000000000001', 'ул. Нулевая, 0', '20000000-0000-0000-0000-000000000001', 0);

create function pg_temp.mk(loc uuid, starts date, agent uuid, receipt integer,
  st public.assignment_status default 'curator_review') returns uuid
language plpgsql as $$
declare
  task uuid;
begin
  insert into public.assignments (period_id, location_id, agent_id, status)
  values ((select id from public.periods where starts_on = starts), loc, agent, st)
  returning id into task;
  insert into public.reports (assignment_id, review, receipt_amount, submitted_at,
    score_points, score_max)
  values (task, 'Тест', receipt,
    case when st in ('curator_review', 'admin_review') then now() end, 1, 2);
  return task;
end $$;

create temp table k (name text primary key, id uuid, expected integer) on commit drop;
grant select on k to authenticated, anon;
-- Ул. Тестовая, 1: лимит бренда 2 000.
insert into k values
  ('below',   pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-01-01', '30000000-0000-0000-0000-000000000001', 1999), 1999),
  ('equal',   pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-01-16', '30000000-0000-0000-0000-000000000001', 2000), 2000),
  ('above',   pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-02-01', '30000000-0000-0000-0000-000000000002', 2001), 2000),
  ('zero',    pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-02-16', '30000000-0000-0000-0000-000000000001', 0), 0),
  ('noreceipt', pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-03-01', '30000000-0000-0000-0000-000000000001', null), null),
  -- Пр. Примерный, 10: лимит локации 2 500 поверх лимита бренда 2 000.
  ('loc_above', pg_temp.mk('10c00000-0000-0000-0000-000000000002', '2020-01-01', '30000000-0000-0000-0000-000000000002', 3000), 2500),
  ('loc_mid',   pg_temp.mk('10c00000-0000-0000-0000-000000000002', '2020-01-16', '30000000-0000-0000-0000-000000000002', 2400), 2400),
  -- Ул. Вымышленная, 5: бренд с лимитом 1 500, куратор Бишкек 2.
  ('brand1500', pg_temp.mk('10c00000-0000-0000-0000-000000000003', '2020-01-01', '30000000-0000-0000-0000-000000000003', 1600), 1500),
  -- Лимит 0: компенсации нет, но выплата-запись на 0 сом есть.
  ('limit0',  pg_temp.mk('10c00000-0000-0000-0000-0000000000f0', '2020-01-01', '30000000-0000-0000-0000-000000000001', 500), 0),
  -- Круг возвратов.
  ('cycle',   pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-03-16', '30000000-0000-0000-0000-000000000001', 1800), 1800),
  -- Ош: свой куратор.
  ('osh',     pg_temp.mk('10c00000-0000-0000-0000-000000000004', '2020-01-01', '30000000-0000-0000-0000-000000000004', 1000), 1000),
  -- Не сданы и срок прошёл: просрочка, отмена.
  ('late',    pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-04-01', '30000000-0000-0000-0000-000000000001', 1000, 'in_progress'), null),
  ('cancel',  pg_temp.mk('10c00000-0000-0000-0000-000000000001', '2020-04-16', '30000000-0000-0000-0000-000000000001', 1000, 'in_progress'), null);

-- Принятые у админа — только по периодам, закончившимся не раньше чем 62 дня назад.
-- Период, в который попадает «сегодня − 62», ещё виден; предыдущий уже нет.
select public.ensure_period(current_date - 62);
select public.ensure_period((select starts_on from public.periods where starts_on <= current_date - 62
  order by starts_on desc limit 1) - 1);
insert into k values
  ('recent', pg_temp.mk('10c00000-0000-0000-0000-000000000002',
     (select starts_on from public.periods where starts_on <= current_date - 62 order by starts_on desc limit 1),
     '30000000-0000-0000-0000-000000000002', 100), 100),
  ('old', pg_temp.mk('10c00000-0000-0000-0000-000000000002',
     (select starts_on from public.periods where ends_on < current_date - 62 order by starts_on desc limit 1),
     '30000000-0000-0000-0000-000000000002', 200), 200);

create function pg_temp.k(n text) returns uuid language sql stable as $$ select id from k where name = n $$;
grant execute on function pg_temp.k(text) to authenticated, anon;
grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to anon;

set local role authenticated;

-- Кураторы одобряют свои задания (лимитные, Ош — своим куратором).
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment(id, 'curator_approve') from k
where name in ('below', 'equal', 'above', 'zero', 'noreceipt', 'loc_above', 'loc_mid', 'limit0', 'cycle', 'recent', 'old');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select public.change_assignment(pg_temp.k('brand1500'), 'curator_approve');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select public.change_assignment(pg_temp.k('osh'), 'curator_approve');
reset role;
select pg_temp.ok((select count(*) = 0 from public.payouts p join k on k.id = p.assignment_id),
  'одобрение куратором выплату не создаёт');
set local role authenticated;

-- ── Права на действия админа ──
-- Свой куратор, второй куратор того же города, куратор другого города, агент задания.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_approve')$q$, '42501');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_return', 'Нет')$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_approve')$q$, '42501');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('brand1500'), 'admin_approve')$q$, '42501');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('brand1500'), 'admin_return', 'Нет')$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_approve')$q$, '42501');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('osh'), 'admin_approve')$q$, '42501');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_approve')$q$, '42501');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_return', 'Нет')$q$, '42501');
select pg_temp.fails($q$select public.review_queue()$q$, '42501');
reset role;
set local role anon;
set local request.jwt.claim.sub = '';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_approve')$q$, '42501');
select pg_temp.fails($q$select public.review_queue()$q$, '42501');
select pg_temp.fails($q$select count(*) from public.payouts$q$, '42501');
reset role;
select pg_temp.ok((select count(*) = 0 from k join public.assignments a on a.id = k.id
  where k.name not in ('late', 'cancel') and a.status <> 'admin_review'), 'чужие попытки статус не меняли');
set local role authenticated;

-- ── Запрещённые переходы админа ──
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('late'), 'admin_approve')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('late'), 'admin_return', 'Нет')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_return', '   ')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'cancel', 'Отмена')$q$, '23514');

-- ── Сумма выплаты: меньшее из чека и лимита ──
select public.change_assignment(id, 'admin_approve', null, null,
  case name when 'below' then 'a0000000-0000-0000-0000-0000000000b1'::uuid else gen_random_uuid() end) from k
where name in ('below', 'equal', 'above', 'zero', 'noreceipt', 'loc_above', 'loc_mid', 'brand1500', 'limit0', 'osh',
  'recent', 'old');
select pg_temp.ok((select count(*) = 11 from public.payouts p join k on k.id = p.assignment_id
  join public.assignments a on a.id = k.id
  where p.amount = k.expected and p.agent_id = a.agent_id and p.status = 'pending'
    and p.sent_at is null and p.received_at is null and a.status = 'approved'),
  'выплаты: 1 999 → 1 999, 2 000 → 2 000, 2 001 → 2 000, 0 → 0, лимит локации, бренда, лимит 0');
select pg_temp.ok((select a.status = 'approved' and not exists (select 1 from public.payouts p where p.assignment_id = a.id)
  from public.assignments a where a.id = pg_temp.k('noreceipt')), 'без суммы чека принят, выплаты нет');
-- Журнал: создание выплаты записано от имени админа.
select pg_temp.ok((select count(*) = 1 from public.audit_log l join public.payouts p on p.id = l.entity_id
  where p.assignment_id = pg_temp.k('above') and l.entity = 'payout'
    and l.actor_id = '10000000-0000-0000-0000-000000000001'), 'создание выплаты в журнале');

-- ── Повтор принятия ──
select public.change_assignment(pg_temp.k('cycle'), 'admin_return', 'Уточните чек', null,
  'a0000000-0000-0000-0000-0000000000c1');
-- Тот же запрос ещё раз: ничего не меняется, второй записи нет.
select pg_temp.ok(public.change_assignment(pg_temp.k('cycle'), 'admin_return', 'Уточните чек', null,
  'a0000000-0000-0000-0000-0000000000c1') = 'curator_review', 'повтор возврата тем же запросом');
select pg_temp.ok((select count(*) = 1 from public.audit_log where entity_id = pg_temp.k('cycle')
  and action = 'status_changed' and to_value = 'curator_review' and from_value = 'admin_review'),
  'возврат куратору записан один раз');
-- Принятый: повтор тем же запросом — тот же ответ без второй выплаты, другим — отказ.
select pg_temp.ok(public.change_assignment(pg_temp.k('below'), 'admin_approve', null, null,
  'a0000000-0000-0000-0000-0000000000b1') = 'approved', 'повтор принятия тем же запросом');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_approve', null, null,
  'a0000000-0000-0000-0000-0000000000b2')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_approve')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'admin_return', 'Поздно')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'curator_return', 'Поздно')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('below'), 'cancel', 'Поздно')$q$, '23514');
select pg_temp.ok((select count(*) = 1 from public.payouts where assignment_id = pg_temp.k('below')),
  'повторы принятия не множат выплату');
-- Чужой номер запроса не даёт куратору «повторить» принятие админа.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('cycle'), 'admin_approve', null, null,
  'a0000000-0000-0000-0000-0000000000c1')$q$, '42501');

-- ── Круг: админ → куратор → агент → куратор → админ ──
select pg_temp.ok((select admin_returned and curator_approved_at is not null from public.review_queue()
  where id = pg_temp.k('cycle')), 'куратор видит возврат админа');
select public.return_report(pg_temp.k('cycle'), 'Переснимите чек', '{}', gen_random_uuid());
select pg_temp.ok((select status = 'returned' and not admin_returned and return_comment = 'Переснимите чек'
  from public.review_queue() where id = pg_temp.k('cycle')), 'отправлен агенту: метка админа снята');
reset role;
-- Агент исправляет и сдаёт (submit_report вызывает сервер).
update public.reports set receipt_amount = 2600 where assignment_id = (select id from k where name = 'cycle');
select public.submit_report((select id from k where name = 'cycle'), '30000000-0000-0000-0000-000000000001',
  gen_random_uuid(), 1, 2, '{}');
select pg_temp.ok((select count(*) = 0 from public.payouts where assignment_id = (select id from k where name = 'cycle')),
  'пока не принят админом, выплаты нет');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'curator_review' and not admin_returned and returns = 1
  from public.review_queue() where id = pg_temp.k('cycle')), 'сдан снова: у куратора, не «возвращён админом»');
select public.change_assignment(pg_temp.k('cycle'), 'curator_approve');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'admin_review' and not admin_returned from public.review_queue()
  where id = pg_temp.k('cycle')), 'снова у админа');
select pg_temp.ok((select count(*) = 0 from public.payouts where assignment_id = pg_temp.k('cycle')),
  'у админа — выплаты ещё нет');
select public.change_assignment(pg_temp.k('cycle'), 'admin_approve');
select pg_temp.ok((select amount = 2000 from public.payouts where assignment_id = pg_temp.k('cycle')),
  'выплата по исправленному чеку 2 600 — лимит 2 000');

-- ── Очередь: принятые только у админа, кураторы видят своё ──
select pg_temp.ok((select array_agg(k.name) = '{recent}' from public.review_queue() q join k on k.id = q.id
  where q.status = 'approved' and not q.admin_returned),
  'админ видит принятые только за последние 62 дня (период «сегодня − 62» ещё виден), без метки возврата');
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id in (pg_temp.k('old'), pg_temp.k('below'))),
  'принятые из старых периодов в очереди не показываются');
select pg_temp.ok((select count(*) = 1 from public.review_queue(pg_temp.k('recent'))), 'и по номеру задания свежий принятый есть');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.review_queue() q join k on k.id = q.id), 'куратор 1 принятых не видит');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 0 from public.review_queue() q join k on k.id = q.id), 'куратор Оша принятых не видит');

-- ── Выплаты: кто видит и кто пишет ──
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = (select count(*) from public.payouts p2 where p2.agent_id = '30000000-0000-0000-0000-000000000001')
  and bool_and(agent_id = '30000000-0000-0000-0000-000000000001') from public.payouts), 'агент видит только свои выплаты');
select pg_temp.ok(not exists (select 1 from public.payouts where assignment_id in (pg_temp.k('above'), pg_temp.k('brand1500'), pg_temp.k('osh'))),
  'чужих выплат агент не видит');
select pg_temp.fails($q$insert into public.payouts (assignment_id, agent_id, amount)
  values (pg_temp.k('late'), '30000000-0000-0000-0000-000000000001', 1000)$q$, '42501');
select pg_temp.fails($q$update public.payouts set amount = 5000$q$, '42501');
select pg_temp.fails($q$delete from public.payouts$q$, '42501');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000004';
select pg_temp.ok((select count(*) = 1 from public.payouts where assignment_id = pg_temp.k('osh')), 'агент Оша — свою');
-- Кураторы выплат не видят и не создают: ни свой город, ни второй, ни другой.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 0 from public.payouts), 'куратор 1 выплат не видит');
select pg_temp.fails($q$insert into public.payouts (assignment_id, agent_id, amount)
  values (pg_temp.k('late'), '30000000-0000-0000-0000-000000000001', 1000)$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.payouts), 'куратор 2 выплат не видит');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 0 from public.payouts), 'куратор Оша выплат не видит');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 12 from public.payouts p join k on k.id = p.assignment_id), 'админ видит все выплаты, и старых периодов');
reset role;

-- ── Просрочка и отмена: выплаты нет, принять нельзя ──
select public.expire_overdue_assignments();
select pg_temp.ok((select status = 'overdue' from public.assignments where id = (select id from k where name = 'late')),
  'не сданный в срок — просрочен');
select pg_temp.ok((select count(*) = 0 from public.assignments a join k on k.id = a.id
  where k.name not in ('late', 'cancel') and a.status <> 'approved'), 'принятые просрочка не трогает');
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment(pg_temp.k('cancel'), 'cancel', 'Закрылось');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('late'), 'admin_approve')$q$, '23514');
select pg_temp.fails($q$select public.change_assignment(pg_temp.k('cancel'), 'admin_approve')$q$, '23514');
select pg_temp.ok((select count(*) = 0 from public.payouts where assignment_id in (pg_temp.k('late'), pg_temp.k('cancel'))),
  'у просроченного и отменённого выплаты нет');
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id in (pg_temp.k('late'), pg_temp.k('cancel'))),
  'в очереди проверки их нет');
reset role;

rollback;

\echo admin review tests: ok
