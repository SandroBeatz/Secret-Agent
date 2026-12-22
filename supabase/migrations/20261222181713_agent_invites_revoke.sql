-- Отключение агента отменяет его действующую ссылку-приглашение (#9).
-- Иначе после повторного включения старая ссылка снова заработала бы, даже если агента
-- отключали как раз из-за того, что ссылка попала не в те руки.
create function public.agent_invites_revoke_on_deactivate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'agent' and new.status = 'deactivated' and old.status = 'active' then
    update public.agent_invites set revoked_at = now()
    where agent_id = new.id and used_at is null and revoked_at is null;
  end if;
  return null;
end $$;

revoke execute on function public.agent_invites_revoke_on_deactivate() from public, anon, authenticated;

create trigger profiles_revoke_agent_invites after update of status on public.profiles
for each row execute function public.agent_invites_revoke_on_deactivate();
