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

select 'push tests: ok';
rollback;
