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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text),
  pg_temp.got(uuid, text) to authenticated, anon;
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

select 'notifications tests: ok';
rollback;
