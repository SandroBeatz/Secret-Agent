-- Дополнение к agent_invites (#9) по итогам проверки.

-- 1. Если пароль в Auth задать не удалось, ссылка возвращается в строй вместе с прежними
--    именем и телефоном агента: иначе профиль и вход по телефону расходятся.
alter table public.agent_invites
  add column previous_full_name text,
  add column previous_phone text;

create or replace function public.consume_agent_invite(hash text, new_name text, new_phone text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  agent uuid;
begin
  update public.agent_invites i
  set used_at = now(), previous_full_name = a.full_name, previous_phone = a.phone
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

create or replace function public.release_agent_invite(hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  invite public.agent_invites;
begin
  update public.agent_invites set used_at = null
  where token_hash = hash and used_at > now() - interval '5 minutes' and revoked_at is null
  returning * into invite;
  if invite.id is not null and invite.previous_phone is not null then
    update public.profiles
    set full_name = invite.previous_full_name, phone = invite.previous_phone
    where id = invite.agent_id;
  end if;
end $$;

-- 2. Два одновременных выпуска одному агенту (двойной клик) не падают: второй ждёт первого.
create or replace function public.issue_agent_invite(agent uuid, issuer uuid, hash text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  expires timestamptz := now() + interval '7 days';
begin
  if not public.can_manage_agent(issuer, agent) then
    raise exception 'Нет права выпускать приглашение этому агенту' using errcode = '42501';
  end if;
  perform 1 from public.profiles where id = agent for update;
  if (select status from public.profiles where id = agent) <> 'active' then
    raise exception 'Агент отключён: сначала включите его' using errcode = '23514';
  end if;
  update public.agent_invites set revoked_at = now()
  where agent_id = agent and used_at is null and revoked_at is null;
  insert into public.agent_invites (agent_id, token_hash, created_by, expires_at)
  values (agent, hash, issuer, expires);
  return expires;
end $$;

-- 3. Кто может заводить агентов: активный куратор с правом team.agents.manage.
--    Агенту нужен куратор, поэтому заводит его куратор, а не админ.
create function public.can_create_agent(issuer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles i
    join public.role_permissions rp on rp.role = i.role and rp.permission = 'team.agents.manage'
    where i.id = issuer and i.status = 'active' and i.role = 'curator'
  )
$$;

-- 4. Лимит обращений: по адресу и по коду ссылки (его не подделать). Старые записи
--    чистятся по индексу на время.
create index invite_attempts_at on public.invite_attempts (at);

create or replace function public.note_invite_attempt(who text, max_attempts int default 20)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.invite_attempts where at < now() - interval '1 day';
  if (select count(*) from public.invite_attempts
      where client = who and at > now() - interval '15 minutes') >= max_attempts then
    return false;
  end if;
  insert into public.invite_attempts (client) values (who);
  return true;
end $$;
drop function public.note_invite_attempt(text);

revoke execute on function
  public.can_create_agent(uuid),
  public.note_invite_attempt(text, int)
from public, anon, authenticated;
grant execute on function
  public.can_create_agent(uuid),
  public.note_invite_attempt(text, int)
to service_role;
