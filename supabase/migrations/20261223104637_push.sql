-- Пуш-уведомления (#28).
--
-- Каждое новое уведомление (#27) уходит в серверную функцию send-push, если у получателя есть
-- подписки. Функция сама проверяет настройки пушей и отправляет Web Push. Адрес функции,
-- общий секрет и VAPID-ключи лежат в Supabase Vault (push_hook_url, push_hook_secret,
-- vapid_public_key, vapid_private_key) и в репозиторий не попадают;
-- без них, как и без pg_net (локальные тесты), пуши просто не отправляются.

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;

create function public.notifications_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  hook_url text;
  hook_secret text;
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or to_regclass('vault.decrypted_secrets') is null
     or not exists (select 1 from public.push_subscriptions s where s.user_id = new.user_id) then
    return new;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'push_hook_url'),
                    max(decrypted_secret) filter (where name = 'push_hook_secret')
             from vault.decrypted_secrets$q$
    into hook_url, hook_secret;
  if hook_url is null or hook_secret is null then
    return new;
  end if;
  -- Сбой отправки пуша не должен отменять само уведомление и действие, которое его создало.
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := $3)'
      using hook_url,
        jsonb_build_object('notification_id', new.id),
        jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', hook_secret);
  exception when others then
    raise warning 'Пуш не отправлен: %', sqlerrm;
  end;
  return new;
end $$;

create trigger notifications_push after insert on public.notifications
for each row execute function public.notifications_push();

-- Подписка этого устройства. Если на телефоне раньше был другой человек, подписка переходит
-- к тому, кто вошёл сейчас: пуши прежнего сюда больше не придут.
create function public.save_push_subscription(endpoint text, p256dh text, auth_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null
     or not exists (select 1 from public.profiles where id = auth.uid() and status = 'active') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  if nullif(btrim(endpoint), '') is null or endpoint !~ '^https://[^/\s]+/' or length(endpoint) > 2000
     or nullif(btrim(p256dh), '') is null or nullif(btrim(auth_key), '') is null then
    raise exception 'Неверная подписка' using errcode = '23514', hint = 'invalid_subscription';
  end if;
  insert into public.push_subscriptions as s (user_id, endpoint, p256dh, auth)
  values (auth.uid(), save_push_subscription.endpoint, save_push_subscription.p256dh, auth_key)
  on conflict on constraint push_subscriptions_endpoint_key do update set
    user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

-- Подписки пишутся только через save_push_subscription: там проверка адреса и ключей.
revoke insert on public.push_subscriptions from authenticated;
drop policy if exists push_insert on public.push_subscriptions;

-- Выход: пуши на это устройство больше не нужны.
create function public.delete_push_subscription(endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.push_subscriptions s
  where s.endpoint = delete_push_subscription.endpoint and s.user_id = auth.uid();
end $$;

-- Ключи для функции send-push: VAPID и секрет вызова лежат в Vault, читает только service_role.
create function public.push_config() returns table (
  vapid_public text,
  vapid_private text,
  hook_secret text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regclass('vault.decrypted_secrets') is null then
    return;
  end if;
  return query execute $q$
    select max(decrypted_secret) filter (where name = 'vapid_public_key'),
           max(decrypted_secret) filter (where name = 'vapid_private_key'),
           max(decrypted_secret) filter (where name = 'push_hook_secret')
    from vault.decrypted_secrets$q$;
end $$;

revoke execute on function public.push_config() from public, anon, authenticated;
grant execute on function public.push_config() to service_role;

revoke execute on function public.notifications_push() from public, anon, authenticated;
revoke execute on function
  public.save_push_subscription(text, text, text),
  public.delete_push_subscription(text)
from public, anon;
grant execute on function
  public.save_push_subscription(text, text, text),
  public.delete_push_subscription(text)
to authenticated;
