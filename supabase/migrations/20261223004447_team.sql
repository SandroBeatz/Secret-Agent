-- Команда (#11): списки кураторов и агентов, отключение с передачей дел.

-- ─── Передача агентов между кураторами ───────────────────────────────────────
-- Обычно агенту с открытыми заданиями куратора не сменить: задания остались бы у старого.
-- Функция передачи дел (ниже) переносит и агентов, и их задания разом, поэтому на время
-- передачи проверка пропускает агентов передаваемого куратора. Флаг ставится только внутри
-- функции; через API настройки app.* не задать.

create or replace function public.profiles_check_curator() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  curator public.profiles;
begin
  if tg_op = 'UPDATE' and new.role <> old.role then
    raise exception 'Роль пользователя не меняется: заведите новый профиль' using errcode = '23514';
  end if;
  if new.role = 'agent' then
    select * into curator from public.profiles where id = new.curator_id;
    if curator.role is distinct from 'curator' then
      raise exception 'Куратор агента должен иметь роль куратора' using errcode = '23514';
    end if;
    new.city_id := curator.city_id;
    if tg_op = 'UPDATE' and new.curator_id <> old.curator_id
       and current_setting('app.team_transfer', true) is distinct from old.curator_id::text
       and exists (
         select 1 from public.assignments
         where agent_id = new.id
           and status not in ('approved', 'declined', 'cancelled')
       ) then
      raise exception 'У агента есть открытые задания: сначала отмените или передайте их'
        using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.city_id is distinct from old.city_id and exists (
    select 1 from public.locations where curator_id = new.id and city_id is distinct from new.city_id
  ) then
    raise exception 'Сначала передайте локации куратора другому куратору' using errcode = '23514';
  end if;
  return new;
end $$;

-- ─── Отключение ──────────────────────────────────────────────────────────────
-- Куратора экран отключает через deactivate_curator: дела передаются преемнику.
-- Агента в середине визита (в работе, на доработке) не отключить; его назначенные,
-- но не начатые задания возвращаются в план.

create function public.profiles_before_deactivate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'deactivated' and old.status = 'active' then
    if new.role = 'agent' and exists (
      select 1 from public.assignments where agent_id = new.id and status in ('in_progress', 'returned')
    ) then
      raise exception 'Агент сейчас выполняет задание: дождитесь сдачи отчёта'
        using errcode = '23514', hint = 'agent_busy';
    end if;
  end if;
  return new;
end $$;

create function public.profiles_after_deactivate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'agent' and new.status = 'deactivated' and old.status = 'active' then
    -- Черновики отключённого агента не должны достаться следующему.
    delete from public.reports r
    using public.assignments a
    where r.assignment_id = a.id and a.agent_id = new.id
      and a.status in ('assigned', 'accepted', 'declined');
    perform set_config('app.audit_comment', 'Агент отключён', true);
    update public.assignments
    set status = 'planned', agent_id = null, reason = null, return_comment = null, late_until = null
    where agent_id = new.id and status in ('assigned', 'accepted', 'declined');
    perform set_config('app.audit_comment', '', true);
  end if;
  return null;
end $$;

create trigger profiles_before_deactivate before update of status on public.profiles
for each row execute function public.profiles_before_deactivate();
create trigger profiles_after_deactivate after update of status on public.profiles
for each row execute function public.profiles_after_deactivate();

-- Отключить куратора и передать его агентов, открытые задания и локации преемнику
-- (активному куратору того же города). Без преемника — только если передавать нечего;
-- локации тогда остаются без куратора (или достаются единственному куратору города).
create function public.deactivate_curator(curator uuid, successor uuid default null) returns void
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
  update public.profiles set status = 'deactivated' where id = curator;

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

-- ─── Списки команды ──────────────────────────────────────────────────────────
-- Одним запросом: агент, его текущее задание, число визитов и вошёл ли он хоть раз.
-- Админ видит всех агентов, куратор — своих.

create function public.team_agents()
returns table (
  id uuid,
  full_name text,
  phone text,
  city_id uuid,
  curator_id uuid,
  status public.user_status,
  joined boolean,
  invite_expires_at timestamptz,
  task_label text,
  task_status public.assignment_status,
  visits integer
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.phone, p.city_id, p.curator_id, p.status,
    exists (select 1 from public.agent_invites i where i.agent_id = p.id and i.used_at is not null),
    (select max(i.expires_at) from public.agent_invites i
     where i.agent_id = p.id and i.used_at is null and i.revoked_at is null and i.expires_at > now()),
    t.label, t.status,
    (select count(*)::integer from public.assignments a where a.agent_id = p.id and a.status = 'approved')
  from public.profiles p
  left join lateral (
    select b.name || ' · ' || l.address as label, a.status
    from public.assignments a
    join public.locations l on l.id = a.location_id
    join public.brands b on b.id = l.brand_id
    where a.agent_id = p.id
      and a.status in ('assigned', 'accepted', 'in_progress', 'curator_review', 'admin_review',
                       'returned', 'declined', 'overdue')
    order by a.updated_at desc
    limit 1
  ) t on true
  where p.role = 'agent'
    and (public.has_permission('team.curators.manage')
         or (public.has_permission('team.agents.manage') and p.curator_id = auth.uid()))
  order by p.full_name
$$;

create function public.team_curators()
returns table (
  id uuid,
  full_name text,
  email text,
  city_id uuid,
  status public.user_status,
  joined boolean,
  agents integer
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.email, p.city_id, p.status,
    u.last_sign_in_at is not null,
    (select count(*)::integer from public.profiles a
     where a.curator_id = p.id and a.status = 'active')
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.role = 'curator' and public.has_permission('team.curators.manage')
  order by p.status, p.full_name
$$;

revoke execute on function
  public.profiles_before_deactivate(),
  public.profiles_after_deactivate(),
  public.deactivate_curator(uuid, uuid),
  public.team_agents(),
  public.team_curators()
from public, anon, authenticated;
grant execute on function
  public.deactivate_curator(uuid, uuid),
  public.team_agents(),
  public.team_curators()
to authenticated;
