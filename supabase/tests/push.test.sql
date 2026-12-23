-- Подписки на пуши (#28): сохранение, переход к новому владельцу, удаление, права.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/push.test.sql (на базе с seed.sql, всё откатывается)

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

create function pg_temp.owner(e text) returns uuid
language sql security definer as $$ select user_id from public.push_subscriptions where endpoint = e $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text), pg_temp.owner(text)
  to authenticated, anon;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.save_push_subscription('https://push.example.test/1', 'key', 'secret');
select public.save_push_subscription('https://push.example.test/1', 'key2', 'secret2');
select pg_temp.ok((select count(*) = 1 and min(p256dh) = 'key2' from public.push_subscriptions),
  'повтор обновляет ключи, а не дублирует');
select pg_temp.fails($q$select public.save_push_subscription('http://push.example.test/2', 'k', 's')$q$, '23514');
select pg_temp.fails($q$select public.save_push_subscription('https://push.example.test/2', '', 's')$q$, '23514');
select pg_temp.fails($q$select public.save_push_subscription(null, 'k', 's')$q$, '23514');

-- Тот же телефон, вошёл другой агент: подписка переходит к нему.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select public.save_push_subscription('https://push.example.test/1', 'key3', 'secret3');
select pg_temp.ok(pg_temp.owner('https://push.example.test/1') = '30000000-0000-0000-0000-000000000002',
  'подписка устройства перешла к вошедшему');
-- Первый не может удалить чужую.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.delete_push_subscription('https://push.example.test/1');
select pg_temp.ok(pg_temp.owner('https://push.example.test/1') is not null, 'чужую подписку не удалить');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select public.delete_push_subscription('https://push.example.test/1');
select pg_temp.ok(pg_temp.owner('https://push.example.test/1') is null, 'свою удалил при выходе');

-- Без pg_net и Vault (локально) уведомление создаётся, пуш просто не уходит.
reset role;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values ('30000000-0000-0000-0000-000000000001', 'https://push.example.test/9', 'k', 's');
insert into public.notifications (user_id, type) values ('30000000-0000-0000-0000-000000000001', 'task_assigned');
select pg_temp.ok((select count(*) from public.notifications where type = 'task_assigned'
  and user_id = '30000000-0000-0000-0000-000000000001') >= 1, 'уведомление записано без пуша');

-- Отключённый и гость.
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.save_push_subscription('https://push.example.test/3', 'k', 's')$q$, '42501');
set local role anon;
select pg_temp.fails($q$select public.save_push_subscription('https://push.example.test/3', 'k', 's')$q$, '42501');
select pg_temp.fails($q$select public.delete_push_subscription('https://push.example.test/3')$q$, '42501');
reset role;
select pg_temp.fails($q$select public.notifications_push()$q$, '0A000');
-- Ключи читает только service_role.
set local role authenticated;
select pg_temp.fails($q$select * from public.push_config()$q$, '42501');
reset role;

-- ─── Дополнительно (tester, #28) ──────────────────────────────────────────────
reset role;
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000002';
delete from public.push_subscriptions;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  ('30000000-0000-0000-0000-000000000002', 'https://push.example.test/agent2', 'k', 's'),
  ('20000000-0000-0000-0000-000000000001', 'https://push.example.test/cur1', 'k', 's');

-- Чужие подписки не видны и не удаляются ни напрямую, ни функцией: другой агент, куратор
-- (тот же и другой город), админ.
create function pg_temp.check_foreign(who uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', who::text, true);
  perform pg_temp.ok((select count(*) from public.push_subscriptions
                      where user_id <> who) = 0, 'чужие подписки не видны: ' || who);
  delete from public.push_subscriptions where user_id <> who;
  perform public.delete_push_subscription('https://push.example.test/agent2');
  perform public.delete_push_subscription('https://push.example.test/cur1');
end $$;
grant execute on function pg_temp.check_foreign(uuid) to authenticated;
set local role authenticated;
select pg_temp.check_foreign('30000000-0000-0000-0000-000000000001');
select pg_temp.check_foreign('20000000-0000-0000-0000-000000000002');
select pg_temp.check_foreign('20000000-0000-0000-0000-000000000003');
select pg_temp.check_foreign('10000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.ok((select count(*) = 2 from public.push_subscriptions), 'чужие подписки целы');

-- Чужую подписку нельзя записать на другого напрямую, обновлять напрямую тоже нельзя.
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values ('30000000-0000-0000-0000-000000000002', 'https://push.example.test/x', 'k', 's')$q$, '42501');
select pg_temp.fails($q$update public.push_subscriptions set p256dh = 'z'$q$, '42501');

-- Повтор той же подписки тем же человеком — одна запись, владелец не меняется.
select public.save_push_subscription('https://push.example.test/same', 'k', 's');
select public.save_push_subscription('https://push.example.test/same', 'k', 's');
select pg_temp.ok((select count(*) = 1 from public.push_subscriptions
  where endpoint = 'https://push.example.test/same'), 'повтор не дублирует');
-- Регистр схемы и пробелы — не https-адрес.
select pg_temp.fails($q$select public.save_push_subscription(' https://push.example.test/sp', 'k', 's')$q$, '23514');
select pg_temp.fails($q$select public.save_push_subscription('ftp://push.example.test/f', 'k', 's')$q$, '23514');
select pg_temp.fails($q$select public.save_push_subscription('https://push.example.test/4', 'k', '  ')$q$, '23514');
select pg_temp.fails($q$select public.save_push_subscription('https://push.example.test/4', null, 's')$q$, '23514');

-- Куратор и админ тоже подписываются; подписка куратора переходит к агенту на общем телефоне.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.save_push_subscription('https://push.example.test/admin', 'k', 's');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.save_push_subscription('https://push.example.test/cur1', 'k9', 's9');
select pg_temp.ok(pg_temp.owner('https://push.example.test/cur1') = '30000000-0000-0000-0000-000000000001',
  'подписка куратора перешла к вошедшему агенту');
select pg_temp.ok(pg_temp.owner('https://push.example.test/admin') = '10000000-0000-0000-0000-000000000001',
  'подписка админа записана');

-- Отключённый не забирает чужую подписку, его прежняя подписка остаётся (пуши ему не шлёт
-- send-push), удалить свою при выходе он может.
reset role;
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.save_push_subscription('https://push.example.test/cur1', 'k', 's')$q$, '42501');
select pg_temp.fails($q$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values ('30000000-0000-0000-0000-000000000002', 'https://push.example.test/d', 'k', 's')$q$, '42501');
select pg_temp.ok(pg_temp.owner('https://push.example.test/cur1') = '30000000-0000-0000-0000-000000000001',
  'отключённый не забрал подписку');
select pg_temp.ok(pg_temp.owner('https://push.example.test/agent2') = '30000000-0000-0000-0000-000000000002',
  'подписка отключённого не пропала сама');
select public.delete_push_subscription('https://push.example.test/agent2');
select pg_temp.ok(pg_temp.owner('https://push.example.test/agent2') is null, 'отключённый удалил свою');
-- Без входа в базе нет пользователя.
set local request.jwt.claim.sub = '';
select pg_temp.fails($q$select public.save_push_subscription('https://push.example.test/5', 'k', 's')$q$, '42501');
reset role;

-- Триггер: вызывает функцию только при подписках у получателя и с адресом и секретом в Vault,
-- по одному вызову на уведомление. Локально (без pg_net и Vault) подставляем заглушки.
do $do$
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null
     or to_regclass('vault.decrypted_secrets') is not null then
    raise notice 'pg_net или Vault настоящие: проверка вызовов триггера пропущена';
    return;
  end if;
  create schema net;
  create table net.calls (url text, body jsonb, headers jsonb);
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
    headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint
  language sql as $f$ insert into net.calls values (url, body, headers) returning 1::bigint $f$;
  create schema vault;
  create table vault.decrypted_secrets (name text, decrypted_secret text);

  -- Секретов нет — не вызывает.
  insert into public.notifications (user_id, type) values ('30000000-0000-0000-0000-000000000001', 'task_assigned');
  perform pg_temp.ok((select count(*) = 0 from net.calls), 'без секретов вызова нет');

  insert into vault.decrypted_secrets values ('push_hook_url', 'https://fn.example.test/send-push');
  insert into public.notifications (user_id, type) values ('30000000-0000-0000-0000-000000000001', 'task_assigned');
  perform pg_temp.ok((select count(*) = 0 from net.calls), 'без секрета вызова нет');

  insert into vault.decrypted_secrets values ('push_hook_secret', 'hook-secret');
  -- Получатель без подписок — не вызывает.
  insert into public.notifications (user_id, type) values ('30000000-0000-0000-0000-000000000003', 'task_assigned');
  perform pg_temp.ok((select count(*) = 0 from net.calls), 'без подписок вызова нет');

  -- С подписками (у агента их две) — один вызов на уведомление, с id и секретом.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values ('30000000-0000-0000-0000-000000000001', 'https://push.example.test/second', 'k', 's');
  insert into public.notifications (user_id, type) values ('30000000-0000-0000-0000-000000000001', 'deadline_soon');
  perform pg_temp.ok((select count(*) = 1 from net.calls), 'один вызов на уведомление');
  perform pg_temp.ok((select c.body = jsonb_build_object('notification_id', n.id)
                        and c.url = 'https://fn.example.test/send-push'
                        and c.headers ->> 'x-push-secret' = 'hook-secret'
                      from net.calls c, public.notifications n
                      where n.type = 'deadline_soon' and n.user_id = '30000000-0000-0000-0000-000000000001'),
    'вызов несёт id уведомления, адрес и секрет');
  -- Несколько уведомлений одной вставкой — по вызову на каждое.
  insert into public.notifications (user_id, type)
  select '30000000-0000-0000-0000-000000000001', 'payout_sent' from generate_series(1, 3);
  perform pg_temp.ok((select count(*) = 4 from net.calls), 'по вызову на каждое уведомление');
  drop schema net cascade;
  drop schema vault cascade;
end $do$;

select 'push extra tests: ok';

select 'push tests: ok';
rollback;
