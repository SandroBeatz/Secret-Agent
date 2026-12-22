-- Приглашения агентов (#9, SPEC раздел 11 «Вход»).
--
-- Куратор выпускает агенту одноразовую ссылку на 7 дней. По ней агент задаёт имя,
-- телефон и пароль, дальше входит по телефону и паролю. В Auth у агента технический
-- email <цифры телефона>@agent.invalid: вход по телефону в Supabase требует СМС.
--
-- В базе лежит только SHA-256 от кода ссылки. Новая ссылка отменяет прежнюю.
-- Работают с приглашениями только серверная функция agent-invite (ключ service_role)
-- и функции ниже: у клиента нет прав ни на таблицы, ни на функции.

create table public.agent_invites (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.profiles (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz
);

-- У агента не больше одной действующей ссылки.
create unique index agent_invites_one_open on public.agent_invites (agent_id)
  where used_at is null and revoked_at is null;

alter table public.agent_invites enable row level security;

-- Попытки открыть или активировать ссылку: защита от перебора кодов.
create table public.invite_attempts (
  id bigint generated always as identity primary key,
  client text not null,
  at timestamptz not null default now()
);
create index invite_attempts_client_at on public.invite_attempts (client, at);

alter table public.invite_attempts enable row level security;

-- Таблицы закрыты для клиента целиком: политик нет, прав нет.
revoke all on public.agent_invites, public.invite_attempts from anon, authenticated;
grant all on public.agent_invites, public.invite_attempts to service_role;

-- Номер в формате +996XXXXXXXXX → технический email для входа.
create function public.agent_login_email(phone text) returns text
language sql immutable set search_path = '' as $$
  select substr(phone, 2) || '@agent.invalid'
$$;

-- Может ли issuer вести этого агента: его куратор или админ с правом team.agents.manage.
create function public.can_manage_agent(issuer uuid, agent uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.profiles i
    join public.role_permissions rp on rp.role = i.role and rp.permission = 'team.agents.manage'
    join public.profiles a on a.id = agent and a.role = 'agent'
    where i.id = issuer
      and i.status = 'active'
      and (i.role = 'admin' or a.curator_id = i.id)
  )
$$;

-- Выпустить ссылку. Прежняя действующая ссылка агента отменяется.
create function public.issue_agent_invite(agent uuid, issuer uuid, hash text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  expires timestamptz := now() + interval '7 days';
begin
  if not public.can_manage_agent(issuer, agent) then
    raise exception 'Нет права выпускать приглашение этому агенту' using errcode = '42501';
  end if;
  if (select status from public.profiles where id = agent) <> 'active' then
    raise exception 'Агент отключён: сначала включите его' using errcode = '23514';
  end if;
  update public.agent_invites set revoked_at = now()
  where agent_id = agent and used_at is null and revoked_at is null;
  insert into public.agent_invites (agent_id, token_hash, created_by, expires_at)
  values (agent, hash, issuer, expires);
  return expires;
end $$;

-- Что показать на экране приглашения. status: valid, expired, used, not_found.
-- Отменённая ссылка выглядит как использованная: её заменила новая.
create function public.agent_invite_info(hash text)
returns table (status text, agent_id uuid, full_name text, phone text, curator_name text, city_name text)
language sql stable security definer set search_path = '' as $$
  select
    case
      when i.used_at is not null or i.revoked_at is not null or a.status <> 'active' then 'used'
      when i.expires_at <= now() then 'expired'
      else 'valid'
    end,
    a.id, a.full_name, a.phone, c.full_name, ci.name
  from public.agent_invites i
  join public.profiles a on a.id = i.agent_id
  left join public.profiles c on c.id = a.curator_id
  left join public.cities ci on ci.id = a.city_id
  where i.token_hash = hash
  union all
  select 'not_found', null, null, null, null, null
  where not exists (select 1 from public.agent_invites where token_hash = hash)
$$;

-- Погасить ссылку и записать имя и телефон, которые ввёл агент. Атомарно: одну ссылку
-- нельзя использовать дважды, даже если два запроса пришли одновременно.
create function public.consume_agent_invite(hash text, new_name text, new_phone text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  agent uuid;
begin
  update public.agent_invites i set used_at = now()
  from public.profiles a
  where i.token_hash = hash
    and a.id = i.agent_id and a.status = 'active'
    and i.used_at is null and i.revoked_at is null and i.expires_at > now()
  returning i.agent_id into agent;
  if agent is null then
    raise exception 'Ссылка недействительна' using errcode = 'P0002';
  end if;
  update public.profiles set full_name = btrim(new_name), phone = new_phone where id = agent;
  return agent;
end $$;

-- Вернуть ссылку в строй, если пароль в Auth задать не удалось.
create function public.release_agent_invite(hash text) returns void
language sql security definer set search_path = '' as $$
  update public.agent_invites set used_at = null
  where token_hash = hash and used_at > now() - interval '5 minutes'
$$;

-- Закрыть все входы агента: после сброса пароля по новой ссылке старые сессии не нужны.
-- Уже выданный токен доступа доживёт до конца срока (до часа), обновить его не выйдет.
create function public.revoke_agent_sessions(agent uuid) returns void
language sql security definer set search_path = '' as $$
  delete from auth.sessions where user_id = agent
$$;

-- Учесть обращение и сказать, не превышен ли лимит: 20 обращений за 15 минут с одного адреса.
create function public.note_invite_attempt(who text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.invite_attempts where at < now() - interval '1 day';
  if (select count(*) from public.invite_attempts
      where client = who and at > now() - interval '15 minutes') >= 20 then
    return false;
  end if;
  insert into public.invite_attempts (client) values (who);
  return true;
end $$;

-- Только для сервера: клиент эти функции не вызывает.
revoke execute on function
  public.agent_login_email(text),
  public.can_manage_agent(uuid, uuid),
  public.issue_agent_invite(uuid, uuid, text),
  public.agent_invite_info(text),
  public.consume_agent_invite(text, text, text),
  public.release_agent_invite(text),
  public.revoke_agent_sessions(uuid),
  public.note_invite_attempt(text)
from public, anon, authenticated;
grant execute on function
  public.agent_login_email(text),
  public.can_manage_agent(uuid, uuid),
  public.issue_agent_invite(uuid, uuid, text),
  public.agent_invite_info(text),
  public.consume_agent_invite(text, text, text),
  public.release_agent_invite(text),
  public.revoke_agent_sessions(uuid),
  public.note_invite_attempt(text)
to service_role;
