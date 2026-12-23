-- Уведомления внутри приложения и настройки профиля (#27, #29).
--
-- Все события попадают в колокольчик (таблица notifications), даже если пуши не разрешены.
-- Пишут их триггеры и расписание; читает и отмечает прочитанным только сам получатель (RLS).
-- Пуши (#28) возьмут те же записи и настройки notify_prefs.

-- Повторно не создаём: напоминания по расписанию и просроченные ссылки помечены ключом.
alter table public.notifications add column dedupe text;
create unique index notifications_dedupe on public.notifications (user_id, dedupe)
  where dedupe is not null;
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- Настройки пушей: { "push": true, "events": { "report_submitted": false, … } }.
-- Нет ключа — включено.
alter table public.profiles add column notify_prefs jsonb not null default '{}'
  check (jsonb_typeof(notify_prefs) = 'object');


-- Одно уведомление. once_key не пустой — второе такое же не создаётся.
create function public.notify(target uuid, kind text, payload jsonb, once_key text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if target is null then
    return;
  end if;
  insert into public.notifications (user_id, type, payload, dedupe)
  values (target, kind, coalesce(payload, '{}'), once_key)
  on conflict (user_id, dedupe) where dedupe is not null do nothing;
end $$;

-- Всем активным админам.
create function public.notify_admins(kind text, payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  select p.id, kind, payload from public.profiles p
  where p.role = 'admin' and p.status = 'active';
end $$;

-- Что показать в тексте: локация и агент задания.
create function public.notify_context(task public.assignments) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'assignmentId', task.id,
    'brandName', b.name,
    'address', l.address,
    'agentName', ag.full_name,
    'deadline', coalesce(task.late_until, p.deadline))
  from public.locations l
  join public.brands b on b.id = l.brand_id
  join public.periods p on p.id = task.period_id
  left join public.profiles ag on ag.id = task.agent_id
  where l.id = task.location_id
$$;


-- События задания: смена статуса или агента.
create function public.assignments_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  ctx jsonb;
  rep public.reports;
begin
  if new.status = old.status and new.agent_id is not distinct from old.agent_id then
    return new;
  end if;
  ctx := public.notify_context(new);

  -- Агенту: новое задание (и когда задание передали ему от другого агента).
  if new.status = 'assigned' and new.agent_id is not null
     and (old.status <> 'assigned' or old.agent_id is distinct from new.agent_id)
     -- «Разрешить сдать» после просрочки — то же задание тому же агенту, не новое.
     and not (old.status = 'overdue' and old.agent_id is not distinct from new.agent_id) then
    perform public.notify(new.agent_id, 'task_assigned', ctx);
  end if;

  if new.status = old.status then
    return new;
  end if;

  case new.status
    when 'curator_review' then
      if old.status = 'admin_review' then
        -- Админ вернул куратору.
        perform public.notify(new.curator_id, 'admin_decision', ctx || '{"decision":"returned"}');
      else
        -- Сдан или исправлен после возврата.
        perform public.notify(new.curator_id, 'report_submitted',
          ctx || jsonb_build_object('resubmitted', old.status = 'returned'));
      end if;
    when 'admin_review' then
      perform public.notify_admins('curator_approved', ctx);
    when 'approved' then
      select * into rep from public.reports where assignment_id = new.id;
      ctx := ctx || jsonb_build_object('scorePoints', rep.score_points, 'scoreMax', rep.score_max);
      perform public.notify(new.agent_id, 'report_approved', ctx);
      perform public.notify(new.curator_id, 'admin_decision', ctx || '{"decision":"approved"}');
    when 'returned' then
      perform public.notify(new.agent_id, 'report_returned', ctx);
    when 'declined' then
      perform public.notify(new.curator_id, 'agent_declined',
        ctx || jsonb_build_object('agentName', (select full_name from public.profiles where id = old.agent_id),
          'reason', new.reason));
    when 'overdue' then
      perform public.notify(new.curator_id, 'task_overdue', ctx);
    else
      null;
  end case;
  return new;
end $$;

create trigger assignments_notify after update of status, agent_id on public.assignments
for each row execute function public.assignments_notify();

-- Комментарий возврата пишется после смены статуса: дописываем его в уведомление агента.
create function public.report_returns_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications n set payload = n.payload || jsonb_build_object('comment', new.comment)
  where n.id = (
    select n2.id from public.notifications n2
    join public.reports r on r.id = new.report_id
    where n2.type = 'report_returned' and n2.payload ->> 'assignmentId' = r.assignment_id::text
    order by n2.created_at desc limit 1);
  return new;
end $$;

create trigger report_returns_notify after insert on public.report_returns
for each row execute function public.report_returns_notify();


-- События выплаты: отправлена (агенту), получена (админам).
create function public.payouts_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  ctx jsonb;
begin
  if new.status = old.status then
    return new;
  end if;
  ctx := public.notify_context((select a from public.assignments a where a.id = new.assignment_id))
    || jsonb_build_object('payoutId', new.id, 'amount', new.amount);
  if new.status = 'sent' then
    perform public.notify(new.agent_id, 'payout_sent', ctx);
  elsif new.status = 'received' then
    perform public.notify_admins('payout_received', ctx);
  end if;
  return new;
end $$;

create trigger payouts_notify after update of status on public.payouts
for each row execute function public.payouts_notify();


-- По расписанию: напоминания о дедлайне за 3 дня и за 1 день (по датам Бишкека) и
-- просроченные ссылки-приглашения. Повтор не создаёт второе уведомление.
create function public.notify_due() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Bishkek')::date;
  n integer := 0;
  added integer;
begin
  insert into public.notifications (user_id, type, payload, dedupe)
  select a.agent_id, 'deadline_soon',
    public.notify_context(a) || jsonb_build_object('days', d.days),
    -- В ключе и сам срок: после продления напоминание придёт снова.
    'deadline:' || a.id || ':' || d.days || ':'
      || ((coalesce(a.late_until, p.deadline) - interval '1 microsecond') at time zone 'Asia/Bishkek')::date
  from public.assignments a
  join public.periods p on p.id = a.period_id
  cross join lateral (
    -- Дедлайн периода — полночь после последнего дня: считаем от последнего дня сдачи.
    select (((coalesce(a.late_until, p.deadline) - interval '1 microsecond')
      at time zone 'Asia/Bishkek')::date - today) as days
  ) d
  where a.status in ('assigned', 'accepted', 'in_progress')
    and a.agent_id is not null
    and d.days in (1, 3)
  on conflict (user_id, dedupe) where dedupe is not null do nothing;
  get diagnostics added = row_count;
  n := n + added;

  -- Ссылка истекла, а агент так и не вошёл: куратору агента. Старые (до двух суток) не трогаем,
  -- чтобы первый запуск не завалил колокольчик.
  insert into public.notifications (user_id, type, payload, dedupe)
  select ag.curator_id, 'invite_expired',
    jsonb_build_object('agentId', ag.id, 'agentName', ag.full_name),
    'invite:' || i.id
  from public.agent_invites i
  join public.profiles ag on ag.id = i.agent_id
  where i.used_at is null and i.revoked_at is null
    and i.expires_at < now() and i.expires_at > now() - interval '2 days'
    and ag.curator_id is not null
  on conflict (user_id, dedupe) where dedupe is not null do nothing;
  get diagnostics added = row_count;
  return n + added;
end $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('notify-due', '5 * * * *', 'select public.notify_due()');
  end if;
end $$;


-- ─── Профиль ─────────────────────────────────────────────────────────────────

-- Имя и телефон. Телефон агента — его логин: сам агент его не меняет. Email меняет админ.
create function public.update_my_profile(full_name text, phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'active';
  if not found then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  if nullif(btrim(full_name), '') is null then
    raise exception 'Имя не может быть пустым' using errcode = '23514', hint = 'name_required';
  end if;
  update public.profiles p set
    full_name = btrim(update_my_profile.full_name),
    phone = case when me.role = 'agent' then p.phone
                 else nullif(btrim(update_my_profile.phone), '') end
  where p.id = me.id;
end $$;

-- Настройки пушей своей роли.
create function public.set_notify_prefs(prefs jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if prefs is null or jsonb_typeof(prefs) <> 'object' then
    raise exception 'Неверные настройки' using errcode = '23514', hint = 'invalid_prefs';
  end if;
  update public.profiles set notify_prefs = prefs where id = auth.uid() and status = 'active';
  if not found then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
end $$;

-- Смена пароля с проверкой текущего. Хеш — bcrypt, как у Supabase Auth.
create function public.change_my_password(current_password text, new_password text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  stored text;
begin
  select u.encrypted_password into stored from auth.users u
  join public.profiles p on p.id = u.id and p.status = 'active'
  where u.id = auth.uid();
  if stored is null then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  if current_password is null or extensions.crypt(current_password, stored) <> stored then
    raise exception 'Текущий пароль не подходит' using errcode = '28P01', hint = 'wrong_password';
  end if;
  if new_password is null or length(new_password) < 8 then
    raise exception 'Пароль короче 8 символов' using errcode = '23514', hint = 'weak_password';
  end if;
  if new_password = current_password then
    raise exception 'Пароль совпадает с текущим' using errcode = '23514', hint = 'same_password';
  end if;
  update auth.users set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')),
    updated_at = now()
  where id = auth.uid();
end $$;

-- Свой профиль для экрана настроек: город и куратор (агент свой профиль куратора не видит).
create function public.my_profile() returns table (
  full_name text,
  phone text,
  email text,
  role public.user_role,
  city_name text,
  curator_name text,
  notify_prefs jsonb
)
language sql stable security definer set search_path = '' as $$
  select p.full_name, p.phone, u.email, p.role, c.name, cur.full_name, p.notify_prefs
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.cities c on c.id = p.city_id
  left join public.profiles cur on cur.id = p.curator_id
  where p.id = auth.uid() and p.status = 'active'
$$;

revoke execute on function
  public.notify(uuid, text, jsonb, text),
  public.notify_admins(text, jsonb),
  public.notify_context(public.assignments),
  public.assignments_notify(),
  public.report_returns_notify(),
  public.payouts_notify(),
  public.notify_due()
from public, anon, authenticated;
grant execute on function public.notify_due() to service_role;

revoke execute on function
  public.update_my_profile(text, text),
  public.set_notify_prefs(jsonb),
  public.change_my_password(text, text),
  public.my_profile()
from public, anon;
grant execute on function
  public.update_my_profile(text, text),
  public.set_notify_prefs(jsonb),
  public.change_my_password(text, text),
  public.my_profile()
to authenticated;
