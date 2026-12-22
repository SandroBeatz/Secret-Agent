-- release_agent_invite (#9): профиль возвращается всегда, а ссылка снова открывается,
-- только если агенту за это время не выпустили новую (иначе уникальный индекс
-- agent_invites_one_open уронил бы весь откат вместе с профилем).
create or replace function public.release_agent_invite(hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  invite public.agent_invites;
begin
  select * into invite from public.agent_invites
  where token_hash = hash and used_at > now() - interval '5 minutes'
  for update;
  if invite.id is null then
    return;
  end if;
  if invite.previous_phone is not null then
    update public.profiles
    set full_name = invite.previous_full_name, phone = invite.previous_phone
    where id = invite.agent_id;
  end if;
  if invite.revoked_at is null and not exists (
    select 1 from public.agent_invites
    where agent_id = invite.agent_id and id <> invite.id and used_at is null and revoked_at is null
  ) then
    update public.agent_invites set used_at = null where id = invite.id;
  end if;
end $$;
