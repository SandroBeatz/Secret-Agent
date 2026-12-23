-- Уведомления и настройки профиля (#27, #29): кто что получает, повторов нет, права.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/notifications.test.sql (на базе с seed.sql, всё откатывается)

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

-- Сколько уведомлений такого типа у человека (в обход RLS: функция владельца).
create function pg_temp.got(who uuid, kind text) returns integer
language sql security definer as $$
  select count(*)::integer from public.notifications where user_id = who and type = kind
$$;

-- Все уведомления одной строкой «кто:тип», по порядку: чтобы видеть, что лишнего никому не ушло.
-- Кто — первая цифра и последняя цифра id: 1…1 — админ, 2…1 — куратор Бишкек Первый, 3…2 — агент Второй.
create function pg_temp.sent() returns text
language sql security definer as $$
  select coalesce(string_agg(left(user_id::text, 1) || right(user_id::text, 1) || ':' || type, ' '
    order by left(user_id::text, 1) || right(user_id::text, 1), type), '')
  from public.notifications
$$;

-- Начало дня по Бишкеку через n дней от сегодняшнего (по Бишкеку).
create function pg_temp.bishkek_day(n integer) returns timestamptz
language sql stable as $$
  select (((now() at time zone 'Asia/Bishkek')::date + n)::timestamp) at time zone 'Asia/Bishkek'
$$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text),
  pg_temp.got(uuid, text), pg_temp.sent(), pg_temp.bishkek_day(integer) to authenticated, anon;
select set_config('app.submit_checked', 'on', true);

create temp table t on commit drop as
select a.id as t1 from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated;

delete from public.notifications;

-- ─── Жизненный цикл задания ──────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, review, receipt_amount, visit_started_at)
values ((select t1 from t), 'Хорошо', 1500, now());
select public.change_assignment((select t1 from t), 'submit');
select pg_temp.ok(pg_temp.got('20000000-0000-0000-0000-000000000001', 'report_submitted') = 1,
  'куратор: отчёт сдан');
reset role;
select pg_temp.ok((select (payload ->> 'resubmitted')::boolean = false and payload ->> 'brandName' is not null
  and payload ->> 'agentName' is not null
  from public.notifications where type = 'report_submitted'), 'в уведомлении локация и агент, не исправление');
set local role authenticated;
-- Агент не видит уведомлений куратора.
select pg_temp.ok((select count(*) from public.notifications) = 0, 'у агента пока пусто');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.return_report((select t1 from t), 'Уточните подачу напитков');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 and min(payload ->> 'comment') = 'Уточните подачу напитков'
  from public.notifications where type = 'report_returned'), 'агент: возвращён, с комментарием');
select public.change_assignment((select t1 from t), 'submit');
select pg_temp.ok(pg_temp.got('20000000-0000-0000-0000-000000000001', 'report_submitted') = 2,
  'куратор: исправлен');
select pg_temp.ok((select count(*) from public.notifications where type = 'report_submitted') = 0,
  'агент не видит уведомлений куратора');

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.notifications
  where type = 'report_submitted' and (payload ->> 'resubmitted')::boolean), 'второе — исправление');
select public.change_assignment((select t1 from t), 'curator_approve');
select pg_temp.ok(pg_temp.got('10000000-0000-0000-0000-000000000001', 'curator_approved') = 1,
  'админ: одобрен куратором');

set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'admin_return', 'Проверьте фото');
select pg_temp.ok(pg_temp.got('20000000-0000-0000-0000-000000000001', 'admin_decision') = 1,
  'куратор: админ вернул');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select payload ->> 'decision' = 'returned' from public.notifications
  where type = 'admin_decision'), 'решение — возврат');
select pg_temp.ok(pg_temp.got('20000000-0000-0000-0000-000000000001', 'report_submitted') = 2,
  'возврат от админа не считается сдачей');
select public.change_assignment((select t1 from t), 'curator_approve');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'admin_approve');
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000001', 'report_approved') = 1,
  'агент: отчёт принят');
select pg_temp.ok(pg_temp.got('20000000-0000-0000-0000-000000000001', 'admin_decision') = 2,
  'куратор: админ принял');

-- Выплата: отправлена — агенту, получена — админам.
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'send');
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000001', 'payout_sent') = 1,
  'агент: выплата отправлена');
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'unsend');
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'send');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 2 and min((payload ->> 'amount')::integer) = 1500
  from public.notifications where type = 'payout_sent'), 'отправка после отмены — новое уведомление');
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'receive');
select pg_temp.ok(pg_temp.got('10000000-0000-0000-0000-000000000001', 'payout_received') = 1,
  'админ: агент подтвердил');
select pg_temp.ok((select count(*) = 0 from public.notifications where type = 'payout_received'),
  'агент не видит уведомления админа');

-- Прочитать: только свои.
select pg_temp.ok((select count(*) from public.notifications where read_at is null) > 0, 'есть непрочитанные');
update public.notifications set read_at = now() where read_at is null;
select pg_temp.ok((select count(*) from public.notifications where read_at is null) = 0, 'прочитаны все свои');
select pg_temp.ok((select count(*) from public.notifications where user_id <> auth.uid()) = 0, 'чужих не видно');
select pg_temp.fails($q$update public.notifications set type = 'x'$q$, '42501');
select pg_temp.fails($q$insert into public.notifications (user_id, type) values (auth.uid(), 'x')$q$, '42501');
select pg_temp.fails($q$select public.notify(auth.uid(), 'x', '{}')$q$, '42501');
select pg_temp.fails($q$select public.notify_due()$q$, '42501');
reset role;
select pg_temp.ok((select count(*) from public.notifications where user_id = '20000000-0000-0000-0000-000000000001'
  and read_at is not null) = 0, 'у куратора всё ещё непрочитанные');
-- За весь цикл каждое событие ушло своему адресату и больше никому: второй куратор Бишкека,
-- куратор Оша, другие агенты не получили ничего; админ — только свои два вида.
select pg_temp.ok(pg_temp.sent() = '11:curator_approved 11:curator_approved 11:payout_received '
  || '21:admin_decision 21:admin_decision 21:report_submitted 21:report_submitted '
  || '31:payout_sent 31:payout_sent 31:report_approved 31:report_returned',
  'весь цикл: каждому только его события, ' || pg_temp.sent());

-- ─── Назначение, отказ, просрочка ─────────────────────────────────────────────

savepoint assign;
delete from public.payouts;
update public.assignments set status = 'cancelled', reason = 'Тест' where id = (select t1 from t);
delete from public.notifications;
insert into public.assignments (period_id, location_id, curator_id, questionnaire_version_id, check_limit)
select period_id, location_id, curator_id, questionnaire_version_id, check_limit
from public.assignments where id = (select t1 from t);
create temp table t2 on commit drop as
select id from public.assignments where status = 'planned' order by created_at desc limit 1;
grant select on t2 to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select id from t2), 'assign', null, '30000000-0000-0000-0000-000000000001');
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000001', 'task_assigned') = 1, 'агент: новое задание');
select public.change_assignment((select id from t2), 'assign', null, '30000000-0000-0000-0000-000000000002');
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000002', 'task_assigned') = 1,
  'передали другому — ему тоже новое задание');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select public.change_assignment((select id from t2), 'decline', 'Заболел');
reset role;
select pg_temp.ok((select count(*) = 1 and min(payload ->> 'reason') = 'Заболел' and min(payload ->> 'agentName') is not null
  from public.notifications where type = 'agent_declined' and user_id = '20000000-0000-0000-0000-000000000001'),
  'куратор: агент отказался, с причиной и именем');

-- Просрочка через расписание.
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000001', reason = null,
  late_until = now() - interval '1 hour' where id = (select id from t2);
select public.expire_overdue_assignments();
select pg_temp.ok(pg_temp.got('20000000-0000-0000-0000-000000000001', 'task_overdue') = 1, 'куратор: просрочено');
rollback to savepoint assign;

-- ─── Напоминания о дедлайне и истёкшие ссылки ─────────────────────────────────

savepoint due;
delete from public.notifications;
-- Дедлайн через 3 дня по Бишкеку, в конце дня.
update public.assignments set status = 'assigned', late_until =
  (((now() at time zone 'Asia/Bishkek')::date + 3)::timestamp + interval '23 hours') at time zone 'Asia/Bishkek'
where id = (select t1 from t);
select public.notify_due();
select public.notify_due();
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000001', 'deadline_soon') = 1,
  'за 3 дня: одно уведомление, повтор не дублирует');
select pg_temp.ok((select (payload ->> 'days')::integer = 3 from public.notifications where type = 'deadline_soon'), 'дней: 3');
update public.assignments set late_until =
  (((now() at time zone 'Asia/Bishkek')::date + 2)::timestamp + interval '1 hour') at time zone 'Asia/Bishkek'
where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000001', 'deadline_soon') = 1, 'за 2 дня ничего');
update public.assignments set late_until =
  (((now() at time zone 'Asia/Bishkek')::date + 1)::timestamp + interval '1 hour') at time zone 'Asia/Bishkek'
where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000001', 'deadline_soon') = 2, 'за 1 день — второе');
-- Сданное задание не напоминаем.
update public.assignments set status = 'curator_review', late_until =
  (((now() at time zone 'Asia/Bishkek')::date + 3)::timestamp) at time zone 'Asia/Bishkek'
where id = (select t1 from t);
delete from public.notifications;
select public.notify_due();
select pg_temp.ok(pg_temp.got('30000000-0000-0000-0000-000000000001', 'deadline_soon') = 0, 'сданное без напоминаний');

-- Истёкшая ссылка: куратору агента, один раз; старые не трогаем.
insert into public.agent_invites (agent_id, token_hash, created_by, expires_at)
values ('30000000-0000-0000-0000-000000000002', repeat('a', 64), '20000000-0000-0000-0000-000000000001',
  now() - interval '1 hour');
select public.notify_due();
select public.notify_due();
select pg_temp.ok((select count(*) from public.notifications where type = 'invite_expired'
  and user_id = (select curator_id from public.profiles where id = '30000000-0000-0000-0000-000000000002')) = 1,
  'куратор: ссылка истекла, один раз');
update public.agent_invites set expires_at = now() - interval '5 days', revoked_at = now() where token_hash = repeat('a', 64);
insert into public.agent_invites (agent_id, token_hash, created_by, expires_at)
values ('30000000-0000-0000-0000-000000000002', repeat('b', 64), '20000000-0000-0000-0000-000000000001',
  now() - interval '5 days');
delete from public.notifications;
select public.notify_due();
select pg_temp.ok((select count(*) from public.notifications where type = 'invite_expired') = 0,
  'давно истёкшие и отозванные не напоминаем');
rollback to savepoint due;

-- ─── Переходы, которые не события ────────────────────────────────────────────
-- SPEC разд. 10 и #27: принять, начать, снять, отменить, «Разрешить сдать» — никому ничего.

savepoint quiet;
delete from public.payouts;
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000001',
  reason = null, return_comment = null, late_until = null, overdue_from = null
where id = (select t1 from t);
delete from public.reports where assignment_id = (select t1 from t);
delete from public.notifications;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
reset role;
select pg_temp.ok(pg_temp.sent() = '', 'принял и начал: никому ничего, ' || pg_temp.sent());

-- Просрочено из «в работе» → «Разрешить сдать» (снова в работе): только просрочка куратору.
update public.assignments set late_until = now() - interval '1 minute' where id = (select t1 from t);
select public.expire_overdue_assignments();
select pg_temp.ok(pg_temp.sent() = '21:task_overdue', 'просрочка — только куратору задания, ' || pg_temp.sent());
delete from public.notifications;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'reopen') = 'in_progress', 'снова в работе');
reset role;
select pg_temp.ok(pg_temp.sent() = '', '«Разрешить сдать» из «в работе»: никому ничего, ' || pg_temp.sent());

-- Просрочено, не приняв → «Разрешить сдать» возвращает «Назначено» тому же агенту. Это не новое задание.
update public.assignments set status = 'assigned', late_until = now() - interval '1 minute'
where id = (select t1 from t);
select public.expire_overdue_assignments();
delete from public.notifications;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'reopen') = 'assigned', 'снова назначено');
reset role;
select pg_temp.ok(pg_temp.sent() = '', '«Разрешить сдать» из «назначено»: агенту не «новое задание», ' || pg_temp.sent());

-- Просрочено после «принял» → «Разрешить сдать» → «Принято».
update public.assignments set status = 'accepted', late_until = now() - interval '1 minute'
where id = (select t1 from t);
select public.expire_overdue_assignments();
delete from public.notifications;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'reopen') = 'accepted', 'снова принято');
reset role;
select pg_temp.ok(pg_temp.sent() = '', '«Разрешить сдать» из «принято»: никому ничего, ' || pg_temp.sent());

-- Снять агента и отменить задание.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'unassign');
select pg_temp.ok(pg_temp.sent() = '', 'снять агента: никому ничего');
select public.change_assignment((select t1 from t), 'cancel', 'Заведение закрыто');
reset role;
select pg_temp.ok(pg_temp.sent() = '', 'отменить: никому ничего, ' || pg_temp.sent());
rollback to savepoint quiet;

-- ─── Переназначение и отказ после него ────────────────────────────────────────

savepoint reassign;
delete from public.payouts;
update public.assignments set status = 'assigned', agent_id = '30000000-0000-0000-0000-000000000001',
  reason = null, return_comment = null, late_until = null, overdue_from = null
where id = (select t1 from t);
delete from public.reports where assignment_id = (select t1 from t);
-- Остальные задания seed далеко от дедлайна, чтобы напоминания не зависели от сегодняшней даты.
update public.assignments set late_until = now() + interval '30 days' where id <> (select t1 from t);
delete from public.notifications;

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'assign', null, '30000000-0000-0000-0000-000000000002');
reset role;
select pg_temp.ok(pg_temp.sent() = '32:task_assigned',
  'передали другому: новое задание только новому агенту, ' || pg_temp.sent());

-- Напоминание — новому агенту, не прежнему.
update public.assignments set late_until = pg_temp.bishkek_day(1) + interval '12 hours'
where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok(pg_temp.sent() = '32:deadline_soon 32:task_assigned', 'напоминание новому агенту, ' || pg_temp.sent());
delete from public.notifications;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select public.change_assignment((select t1 from t), 'decline', 'Уехал');
reset role;
select pg_temp.ok(pg_temp.sent() = '21:agent_declined', 'отказ: только куратору задания, ' || pg_temp.sent());
select pg_temp.ok((select payload ->> 'agentName' = 'Агент Второй' and payload ->> 'reason' = 'Уехал'
  from public.notifications), 'в отказе — тот, кто отказался, и его причина');

-- Отдали обратно первому: ему новое задание; он принял и тоже отказался.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'assign', null, '30000000-0000-0000-0000-000000000001');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'decline', 'Заболел');
reset role;
select pg_temp.ok(pg_temp.sent() = '21:agent_declined 21:agent_declined 31:task_assigned',
  'после отказа — новое задание первому, его отказ — куратору, ' || pg_temp.sent());
select pg_temp.ok((select count(*) = 1 from public.notifications
  where type = 'agent_declined' and payload ->> 'agentName' = 'Агент Первый' and payload ->> 'reason' = 'Заболел'),
  'второй отказ — с именем первого агента');
rollback to savepoint reassign;

-- ─── Выплаты: кому и когда ────────────────────────────────────────────────────

savepoint payouts;
insert into auth.users (id) values ('10000000-0000-0000-0000-000000000002'), ('10000000-0000-0000-0000-000000000003');
insert into public.profiles (id, role, full_name) values
  ('10000000-0000-0000-0000-000000000002', 'admin', 'Второй админ'),
  ('10000000-0000-0000-0000-000000000003', 'admin', 'Отключённый админ');
update public.profiles set status = 'deactivated' where id = '10000000-0000-0000-0000-000000000003';
update public.payouts set status = 'pending', sent_at = null, received_at = null
where assignment_id = (select t1 from t);
delete from public.notifications;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000002';
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'send');
select pg_temp.ok(pg_temp.sent() = '31:payout_sent', 'отправлена: только агенту, ' || pg_temp.sent());
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'unsend');
select pg_temp.ok(pg_temp.sent() = '31:payout_sent', 'отмена отправки: ничего нового, ' || pg_temp.sent());
-- Повтор той же отметки (двойное нажатие) не меняет статус и не шлёт второе.
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'send');
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'send');
select pg_temp.ok(pg_temp.sent() = '31:payout_sent 31:payout_sent', 'повторная отправка после отмены — одно новое');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.mark_payouts(array(select id from public.payouts where assignment_id = (select t1 from t)), 'receive');
reset role;
select pg_temp.ok(pg_temp.sent() = '11:payout_received 12:payout_received 31:payout_sent 31:payout_sent',
  'получена: всем действующим админам, отключённому — нет, ' || pg_temp.sent());
rollback to savepoint payouts;

-- ─── Отчёт одобрен куратором: всем действующим админам ───────────────────────

savepoint admins;
insert into auth.users (id) values ('10000000-0000-0000-0000-000000000003');
insert into public.profiles (id, role, full_name) values ('10000000-0000-0000-0000-000000000003', 'admin', 'Отключённый админ');
update public.profiles set status = 'deactivated' where id = '10000000-0000-0000-0000-000000000003';
update public.assignments set status = 'curator_review' where id = (select t1 from t);
delete from public.notifications;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'curator_approve');
reset role;
select pg_temp.ok(pg_temp.sent() = '11:curator_approved', 'одобрен куратором: действующим админам, ' || pg_temp.sent());
rollback to savepoint admins;

-- ─── Напоминания на границах суток Бишкека ────────────────────────────────────
-- Пояс сессии — Лос-Анджелес (UTC−8): считать должно по Бишкеку (UTC+6), а не по нему.

savepoint due_edges;
set local timezone = 'America/Los_Angeles';
update public.assignments set late_until = now() + interval '30 days' where id <> (select t1 from t);
update public.assignments set status = 'accepted' where id = (select t1 from t);
delete from public.notifications;

-- Сразу после полуночи дня «через 3 дня».
update public.assignments set late_until = pg_temp.bishkek_day(3) + interval '1 second' where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok((select count(*) = 1 and min(payload ->> 'days') = '3' from public.notifications),
  'дедлайн в 00:00:01 через 3 дня — «3 дня»');
-- Тот же день, 23:59:59, и снова запуск: второго нет.
update public.assignments set late_until = pg_temp.bishkek_day(4) - interval '1 second' where id = (select t1 from t);
select public.notify_due();
select public.notify_due();
select pg_temp.ok((select count(*) from public.notifications) = 1, 'тот же день, другое время: без повтора');
-- Ровно полночь — конец предыдущего дня: тот же «3 дня», без повтора.
update public.assignments set late_until = pg_temp.bishkek_day(4) where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok((select count(*) from public.notifications) = 1, 'полночь — конец третьего дня: без повтора');
-- Секундой позже — уже 4 дня.
update public.assignments set late_until = pg_temp.bishkek_day(4) + interval '1 second' where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok((select count(*) from public.notifications) = 1, 'через 4 дня: ничего');
-- Завтра в 00:00:01 — «1 день»; сегодня в 23:59:59 — уже ничего.
update public.assignments set late_until = pg_temp.bishkek_day(1) + interval '1 second' where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok((select count(*) = 1 from public.notifications where payload ->> 'days' = '1'), 'завтра — «1 день»');
delete from public.notifications;
update public.assignments set late_until = pg_temp.bishkek_day(1) - interval '1 second' where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok((select count(*) from public.notifications) = 0, 'срок сегодня: напоминаний нет');
-- «На доработке» и «Просрочено» не напоминаем; агент без задания — тоже.
update public.assignments set late_until = pg_temp.bishkek_day(1) + interval '1 hour', status = 'returned'
where id = (select t1 from t);
select public.notify_due();
update public.assignments set status = 'overdue' where id = (select t1 from t);
select public.notify_due();
select pg_temp.ok((select count(*) from public.notifications where type = 'deadline_soon') = 0,
  'на доработке и просроченное: без напоминаний');
-- Каждому только своё: агент получает напоминание о своём задании, куратор и другие — нет.
update public.assignments set status = 'in_progress' where id = (select t1 from t);
delete from public.notifications;
select public.notify_due();
select pg_temp.ok(pg_temp.sent() = '31:deadline_soon', 'напоминание только агенту задания, ' || pg_temp.sent());
rollback to savepoint due_edges;

-- ─── Истёкшие ссылки-приглашения ──────────────────────────────────────────────

savepoint invites;
delete from public.notifications;
insert into public.agent_invites (agent_id, token_hash, created_by, expires_at, used_at) values
  -- Истекла час назад: куратору агента (Бишкек, первый).
  ('30000000-0000-0000-0000-000000000002', repeat('1', 64), '20000000-0000-0000-0000-000000000001', now() - interval '1 hour', null),
  -- Почти двое суток назад: ещё напоминаем (куратор Оша).
  ('30000000-0000-0000-0000-000000000004', repeat('2', 64), '20000000-0000-0000-0000-000000000003', now() - interval '47 hours', null),
  -- Больше двух суток: уже нет.
  ('30000000-0000-0000-0000-000000000003', repeat('3', 64), '20000000-0000-0000-0000-000000000002', now() - interval '49 hours', null),
  -- Ещё действует: нет.
  ('30000000-0000-0000-0000-000000000001', repeat('4', 64), '20000000-0000-0000-0000-000000000001', now() + interval '1 minute', null),
  -- Истекла, но агент по ней вошёл: нет.
  ('30000000-0000-0000-0000-000000000001', repeat('5', 64), '20000000-0000-0000-0000-000000000001', now() - interval '1 hour', now() - interval '2 hours');
select public.notify_due();
select public.notify_due();
select pg_temp.ok(pg_temp.sent() = '21:invite_expired 23:invite_expired',
  'ссылка истекла: куратору этого агента, один раз; ни второму куратору, ни админу, ' || pg_temp.sent());
select pg_temp.ok((select count(*) = 1 from public.notifications
  where payload ->> 'agentId' = '30000000-0000-0000-0000-000000000002' and payload ->> 'agentName' = 'Агент Второй'),
  'в уведомлении — агент со ссылкой');
-- Новая ссылка тому же агенту (старая отозвана) тоже истекла: это новое событие.
update public.agent_invites set revoked_at = now() where token_hash = repeat('1', 64);
insert into public.agent_invites (agent_id, token_hash, created_by, expires_at)
values ('30000000-0000-0000-0000-000000000002', repeat('6', 64), '20000000-0000-0000-0000-000000000001', now() - interval '1 minute');
select public.notify_due();
select pg_temp.ok(pg_temp.got('20000000-0000-0000-0000-000000000001', 'invite_expired') = 2, 'вторая истёкшая ссылка — второе');
rollback to savepoint invites;

-- ─── Профиль ─────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 and min(role::text) = 'curator' and min(email) is not null
  from public.my_profile()), 'свой профиль');
select public.update_my_profile('  Айгерим К.  ', '+996555000099');
select pg_temp.ok((select full_name = 'Айгерим К.' and phone = '+996555000099' from public.my_profile()),
  'куратор меняет имя и телефон');
select pg_temp.fails($q$select public.update_my_profile('  ', null)$q$, '23514');
select pg_temp.fails($q$select public.update_my_profile('Имя', '12')$q$, '23514');
select public.set_notify_prefs('{"push": false, "events": {"report_submitted": false}}');
select pg_temp.ok((select notify_prefs -> 'events' ->> 'report_submitted' = 'false' from public.my_profile()),
  'настройки пушей сохранены');
select pg_temp.fails($q$select public.set_notify_prefs('[1]')$q$, '23514');
select pg_temp.fails($q$select public.set_notify_prefs(null)$q$, '23514');

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
create temp table before_phone on commit drop as select phone from public.my_profile();
select public.update_my_profile('Арсен', '+996555777777');
select pg_temp.ok((select full_name = 'Арсен' and phone = (select phone from before_phone) and curator_name is not null
  from public.my_profile()), 'агент меняет имя, но не телефон для входа; видит своего куратора');

-- Пароль: только с верным текущим.
reset role;
update auth.users set encrypted_password = extensions.crypt('old-password', extensions.gen_salt('bf'))
where id = '30000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.fails($q$select public.change_my_password('wrong', 'new-password')$q$, '28P01');
select pg_temp.fails($q$select public.change_my_password(null, 'new-password')$q$, '28P01');
select pg_temp.fails($q$select public.change_my_password('old-password', 'short')$q$, '23514');
select pg_temp.fails($q$select public.change_my_password('old-password', 'old-password')$q$, '23514');
select public.change_my_password('old-password', 'new-password');
reset role;
select pg_temp.ok((select encrypted_password = extensions.crypt('new-password', encrypted_password)
  from auth.users where id = '30000000-0000-0000-0000-000000000001'), 'пароль сменён');
select pg_temp.ok((select encrypted_password = extensions.crypt('old-password', encrypted_password)
  from auth.users where id = '30000000-0000-0000-0000-000000000002') is not true, 'чужой не тронут');

-- Пароль: сначала проверяется текущий, даже если новый тоже плох; ровно 8 символов — можно.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.change_my_password('wrong', 'short')$q$, '28P01');
select pg_temp.fails($q$select public.change_my_password('new-password', '1234567')$q$, '23514');
select public.change_my_password('new-password', '12345678');
reset role;
select pg_temp.ok((select encrypted_password = extensions.crypt('12345678', encrypted_password)
  from auth.users where id = '30000000-0000-0000-0000-000000000001'), 'пароль из 8 символов принят');
-- Вошёл без пароля (нет хеша) — сменить через проверку текущего нельзя, и ничего не ломается.
update auth.users set encrypted_password = null where id = '30000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.change_my_password('', 'new-password')$q$, '42501');
-- Без входа: роль authenticated без пользователя.
set local request.jwt.claim.sub = '';
select pg_temp.fails($q$select public.change_my_password('a', 'bbbbbbbb')$q$, '42501');
select pg_temp.fails($q$select public.update_my_profile('X', null)$q$, '42501');
select pg_temp.fails($q$select public.set_notify_prefs('{}')$q$, '42501');
select pg_temp.ok((select count(*) from public.my_profile()) = 0, 'без входа профиля нет');
reset role;

-- Имя и телефон: занятый телефон, формат, очистка; агент чужой телефон не берёт.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.update_my_profile('Куратор', '+996000000002')$q$, '23505');
select pg_temp.fails($q$select public.update_my_profile('Куратор', '+996 555 000 099')$q$, '23514');
select pg_temp.fails($q$select public.update_my_profile(null, '+996555000099')$q$, '23514');
select pg_temp.ok((select full_name = 'Айгерим К.' and phone = '+996555000099' from public.my_profile()),
  'неудачные попытки ничего не поменяли');
select public.update_my_profile('Айгерим К.', '');
select pg_temp.ok((select phone is null and city_name = 'Бишкек' and curator_name is null from public.my_profile()),
  'куратор очистил телефон; у куратора нет своего куратора');
select pg_temp.ok((select count(*) = 1 from public.my_profile()), 'my_profile — одна строка, своя');

set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.update_my_profile('Арсен', '+996000000002');
select public.update_my_profile('Арсен', null);
select pg_temp.ok((select full_name = 'Арсен' and phone = '+996000000001' and email is not null
  and curator_name = 'Айгерим К.' and role::text = 'agent' from public.my_profile()),
  'агент: чужой или пустой телефон игнорируется, логин прежний');
-- Настройки пушей — только свои.
select public.set_notify_prefs('{"push": false}');
reset role;
select pg_temp.ok((select notify_prefs = '{"push": false}' from public.profiles
  where id = '30000000-0000-0000-0000-000000000001'), 'агент сохранил свои настройки');
select pg_temp.ok((select count(*) = 0 from public.profiles
  where id not in ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001')
    and notify_prefs <> '{}'), 'чужие настройки не тронуты');
select pg_temp.ok((select notify_prefs -> 'events' ->> 'report_submitted' = 'false' from public.profiles
  where id = '20000000-0000-0000-0000-000000000001'), 'настройки куратора остались его');
-- Напрямую в таблицу профилей настройки и телефон не пишутся.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$update public.profiles set notify_prefs = '{}' where id = auth.uid()$q$, '42501');
select pg_temp.fails($q$update public.profiles set phone = '+996000000099' where id = auth.uid()$q$, '42501');
reset role;

-- Отключённый и гость.
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.update_my_profile('X', null)$q$, '42501');
select pg_temp.fails($q$select public.set_notify_prefs('{}')$q$, '42501');
select pg_temp.fails($q$select public.change_my_password('a', 'bbbbbbbb')$q$, '42501');
select pg_temp.ok((select count(*) from public.my_profile()) = 0, 'отключённый профиль не читает');
set local role anon;
select pg_temp.fails($q$select public.update_my_profile('X', null)$q$, '42501');
select pg_temp.fails($q$select * from public.my_profile()$q$, '42501');
reset role;

-- ─── Напоминания по дедлайну периода (без продления) ─────────────────────────
-- Дедлайн периода хранится как полночь следующего дня по Бишкеку: период 1–15 февраля →
-- 16 февраля 00:00, сдать можно весь день 15-го (SPEC разд. 5: «до 15 февраля»). Значит,
-- «1 день» — 14-го, «3 дня» — 12-го, а в сам последний день напоминания «1 день» нет.
-- Так же, как для продлённого срока выше: считаем от последнего дня сдачи.

savepoint period_due;
set local timezone = 'America/Los_Angeles';
update public.assignments set late_until = now() + interval '30 days' where id <> (select t1 from t);
update public.assignments set status = 'accepted', late_until = null where id = (select t1 from t);
delete from public.notifications;
-- Последний день сдачи — завтра.
update public.periods set deadline = pg_temp.bishkek_day(2) where id = (select period_id from public.assignments where id = (select t1 from t));
select public.notify_due();
select pg_temp.ok((select count(*) = 1 and min(payload ->> 'days') = '1' from public.notifications where type = 'deadline_soon'),
  'период: последний день завтра — «1 день», ' || pg_temp.sent());
-- Последний день — сегодня: «за 1 день» уже было вчера.
delete from public.notifications;
update public.periods set deadline = pg_temp.bishkek_day(1) where id = (select period_id from public.assignments where id = (select t1 from t));
select public.notify_due();
select pg_temp.ok((select count(*) = 0 from public.notifications where type = 'deadline_soon'),
  'период: последний день сегодня — не «1 день», ' || pg_temp.sent());
-- Последний день — через 3 дня.
update public.periods set deadline = pg_temp.bishkek_day(4) where id = (select period_id from public.assignments where id = (select t1 from t));
select public.notify_due();
select pg_temp.ok((select count(*) = 1 and min(payload ->> 'days') = '3' from public.notifications where type = 'deadline_soon'),
  'период: последний день через 3 дня — «3 дня», ' || pg_temp.sent());
rollback to savepoint period_due;

select 'notifications tests: ok';
rollback;
