-- Команда (#11), правки после проверки:
--   • куратора через API отключают только deactivate_curator: иначе агенты и задания
--     остались бы у отключённого;
--   • агента не включить, пока его куратор отключён;
--   • просроченный начатый визит тоже «в середине визита»: такого агента не отключить,
--     а просроченные неначатые задания при отключении возвращаются в план;
--   • задания агента блокируются до проверки: агент не успеет начать визит, пока его отключают;
--   • team_curators отдаёт число открытых заданий: экран знает, нужен ли преемник.

create or replace function public.profiles_before_deactivate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  curator_status public.user_status;
begin
  if new.status = 'deactivated' and old.status = 'active' then
    -- Админ из приложения (роль authenticated) не отключает куратора обычным обновлением:
    -- дела надо передать. Остальным такое обновление закроют права на profiles.
    if new.role = 'curator' and current_setting('role', true) = 'authenticated'
       and public.has_permission('team.curators.manage')
       and current_setting('app.team_deactivate', true) is distinct from new.id::text then
      raise exception 'Куратора отключают с передачей дел'
        using errcode = '23514', hint = 'use_deactivate_curator';
    end if;
    if new.role = 'agent' then
      -- Ждём, пока закончится начатое изменение заданий агента (например, «начать визит»).
      perform 1 from public.assignments
      where agent_id = new.id and status not in ('approved', 'cancelled')
      for update;
      if exists (
        select 1 from public.assignments a
        where a.agent_id = new.id
          and (a.status in ('in_progress', 'returned')
               or (a.status = 'overdue' and (
                     a.overdue_from in ('in_progress', 'returned')
                     or exists (select 1 from public.reports r where r.assignment_id = a.id))))
      ) then
        raise exception 'Агент сейчас выполняет задание: дождитесь сдачи отчёта'
          using errcode = '23514', hint = 'agent_busy';
      end if;
    end if;
  end if;

  if new.status = 'active' and old.status = 'deactivated' and new.role = 'agent' then
    select status into curator_status from public.profiles where id = new.curator_id;
    if curator_status is distinct from 'active' then
      raise exception 'Куратор агента отключён: сначала передайте агента другому куратору'
        using errcode = '23514', hint = 'curator_inactive';
    end if;
  end if;
  return new;
end $$;

create or replace function public.profiles_after_deactivate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'agent' and new.status = 'deactivated' and old.status = 'active' then
    -- Черновики отключённого агента не должны достаться следующему. Начатые визиты
    -- сюда не попадают: с ними агента не отключить (см. profiles_before_deactivate).
    delete from public.reports r
    using public.assignments a
    where r.assignment_id = a.id and a.agent_id = new.id
      and a.status in ('assigned', 'accepted', 'declined', 'overdue');
    perform set_config('app.audit_comment', 'Агент отключён', true);
    update public.assignments
    set status = 'planned', agent_id = null, reason = null, return_comment = null,
      late_until = null, overdue_from = null
    where agent_id = new.id and status in ('assigned', 'accepted', 'declined', 'overdue');
    perform set_config('app.audit_comment', '', true);
  end if;
  return null;
end $$;

create or replace function public.deactivate_curator(curator uuid, successor uuid default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  who public.profiles;
begin
  if not public.has_permission('team.curators.manage') then
    raise exception 'Нет права отключать кураторов' using errcode = '42501';
  end if;
  select * into who from public.profiles where id = curator for update;
  if who.id is null or who.role <> 'curator' then
    raise exception 'Куратор не найден' using errcode = 'P0002';
  end if;
  if who.status <> 'active' then
    raise exception 'Куратор уже отключён' using errcode = '23514', hint = 'already_deactivated';
  end if;
  if successor is not null and not exists (
    select 1 from public.profiles
    where id = successor and id <> curator and role = 'curator' and status = 'active'
      and city_id = who.city_id
  ) then
    raise exception 'Передать дела можно только активному куратору того же города'
      using errcode = '23514', hint = 'successor_invalid';
  end if;

  if successor is null and (
    exists (select 1 from public.profiles where curator_id = curator and status = 'active')
    or exists (select 1 from public.assignments
               where curator_id = curator and status not in ('approved', 'cancelled'))
  ) then
    raise exception 'Сначала выберите, кому передать агентов и задания куратора'
      using errcode = '23514', hint = 'successor_required';
  end if;

  -- Сначала отключаем: иначе единственный куратор города тут же получил бы локации обратно.
  perform set_config('app.team_deactivate', curator::text, true);
  update public.profiles set status = 'deactivated' where id = curator;
  perform set_config('app.team_deactivate', '', true);

  if successor is not null then
    perform set_config('app.team_transfer', curator::text, true);
    -- Отключённые агенты тоже переходят: иначе у них остался бы отключённый куратор.
    update public.profiles set curator_id = successor where curator_id = curator;
    update public.assignments set curator_id = successor
    where curator_id = curator and status not in ('approved', 'cancelled');
    update public.locations set curator_id = successor where curator_id = curator;
    perform set_config('app.team_transfer', '', true);
  else
    update public.locations set curator_id = null where curator_id = curator;
  end if;
end $$;

drop function public.team_curators();

create function public.team_curators()
returns table (
  id uuid,
  full_name text,
  email text,
  city_id uuid,
  status public.user_status,
  joined boolean,
  agents integer,
  open_tasks integer
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.email, p.city_id, p.status,
    u.last_sign_in_at is not null,
    (select count(*)::integer from public.profiles a
     where a.curator_id = p.id and a.status = 'active'),
    (select count(*)::integer from public.assignments t
     where t.curator_id = p.id and t.status not in ('approved', 'cancelled'))
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.role = 'curator' and public.has_permission('team.curators.manage')
  order by p.status, p.full_name
$$;

revoke execute on function
  public.profiles_before_deactivate(),
  public.profiles_after_deactivate(),
  public.team_curators()
from public, anon, authenticated;
revoke execute on function public.deactivate_curator(uuid, uuid) from public, anon;
grant execute on function public.deactivate_curator(uuid, uuid), public.team_curators()
to authenticated;
