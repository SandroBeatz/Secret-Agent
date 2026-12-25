-- Отключение агента с отказом (#71).
-- Задания отключённого агента возвращаются в план (team_fix). Отказ ограничение
-- assignments_one_per_period не занимает, поэтому на ту же локацию в том же периоде
-- уже может быть другое задание. Вернуть такой отказ в план нельзя: ограничение
-- сработает и отключение упадёт целиком. Такой отказ отменяется: локацию в периоде
-- уже закрывает другое задание, в плане и на доске видно его. Причина отказа остаётся
-- в задании, а сам отказ — в журнале, так что статистика отказов агента не меняется.
-- Из нескольких отказов агента на одну локацию в периоде в план возвращается последний.
-- Остальные задания отключаемого агента обрабатываются как раньше.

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

    perform set_config('app.audit_comment',
      'Агент отключён: локацию в периоде уже закрывает другое задание', true);
    update public.assignments d
    set status = 'cancelled', agent_id = null, return_comment = null,
      late_until = null, overdue_from = null
    where d.agent_id = new.id and d.status = 'declined'
      and (
        -- Другое задание занимает локацию в периоде (в том числе задание этого же
        -- агента, которое сейчас вернётся в план).
        exists (
          select 1 from public.assignments x
          where x.period_id = d.period_id and x.location_id = d.location_id
            and x.id <> d.id and x.status not in ('cancelled', 'declined')
        )
        -- Более поздний отказ этого агента на ту же локацию вернётся в план вместо этого.
        or exists (
          select 1 from public.assignments y
          where y.agent_id = new.id and y.status = 'declined'
            and y.period_id = d.period_id and y.location_id = d.location_id
            and (y.created_at, y.id) > (d.created_at, d.id)
        )
      );

    perform set_config('app.audit_comment', 'Агент отключён', true);
    update public.assignments
    set status = 'planned', agent_id = null, reason = null, return_comment = null,
      late_until = null, overdue_from = null
    where agent_id = new.id and status in ('assigned', 'accepted', 'declined', 'overdue');
    perform set_config('app.audit_comment', '', true);
  end if;
  return null;
end $$;

revoke execute on function public.profiles_after_deactivate() from public, anon, authenticated;
