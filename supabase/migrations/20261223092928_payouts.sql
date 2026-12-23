-- Реестр выплат и история агента (#26).
--
-- Система только ведёт учёт: деньги переводят вручную. Выплату создаёт принятие отчёта
-- админом (#25). Здесь — реестр за период, отметки «Отправлено» (по одной и пачкой) и отмена
-- ошибочной отметки у админа, «Получил» у агента, история визитов агента.

-- Реестр выплат за период: только у кого есть право вести выплаты.
create function public.payouts_register(period uuid) returns table (
  id uuid,
  assignment_id uuid,
  agent_id uuid,
  agent_name text,
  brand_name text,
  address text,
  city_name text,
  visit_at timestamptz,
  receipt_amount integer,
  check_limit integer,
  amount integer,
  status public.payout_status,
  sent_at timestamptz,
  received_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('payouts.manage') then
    raise exception 'Нет права вести выплаты' using errcode = '42501';
  end if;
  return query
  select pay.id, a.id, pay.agent_id, ag.full_name, b.name, l.address, c.name,
    coalesce(rep.visit_started_at, rep.submitted_at), rep.receipt_amount, a.check_limit,
    pay.amount, pay.status, pay.sent_at, pay.received_at
  from public.payouts pay
  join public.assignments a on a.id = pay.assignment_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  left join public.reports rep on rep.assignment_id = a.id
  left join public.profiles ag on ag.id = pay.agent_id
  where a.period_id = period
  order by ag.full_name, b.name, l.address;
end $$;

revoke execute on function public.payouts_register(uuid) from public, anon;
grant execute on function public.payouts_register(uuid) to authenticated;


-- Периоды реестра: текущий и все, где есть выплаты. Новые сверху; pending — сколько ещё
-- не отправлено (по нему экран выбирает, что открыть первым).
create function public.payout_periods() returns table (
  id uuid,
  starts_on date,
  ends_on date,
  pending integer
)
language plpgsql security definer set search_path = '' as $$
declare
  current_period public.periods;
begin
  if not public.has_permission('payouts.manage') then
    raise exception 'Нет права вести выплаты' using errcode = '42501';
  end if;
  current_period := public.ensure_period((now() at time zone 'Asia/Bishkek')::date);
  return query
  select p.id, p.starts_on, p.ends_on,
    (select count(*)::integer from public.payouts pay
     join public.assignments a on a.id = pay.assignment_id
     where a.period_id = p.id and pay.status = 'pending')
  from public.periods p
  where p.id = current_period.id
     or exists (select 1 from public.payouts pay
                join public.assignments a on a.id = pay.assignment_id where a.period_id = p.id)
  order by p.starts_on desc;
end $$;

revoke execute on function public.payout_periods() from public, anon;
grant execute on function public.payout_periods() to authenticated;


-- Отметки выплат. send: «К выплате → Отправлено» (админ, пачкой); unsend: отмена ошибочной
-- отметки «Отправлено → К выплате» (админ); receive: «Отправлено → Получено» (агент, только
-- свои). Выплаты в другом статусе пропускаются. Возвращает, сколько выплат изменилось.
create function public.mark_payouts(payouts uuid[], action text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  changed integer;
begin
  if action is null or action not in ('send', 'unsend', 'receive') then
    raise exception 'Неизвестное действие с выплатой' using errcode = '23514', hint = 'invalid_action';
  end if;
  if action in ('send', 'unsend') and not public.has_permission('payouts.manage') then
    raise exception 'Нет права вести выплаты' using errcode = '42501';
  end if;
  if action = 'receive' and not public.has_permission('reports.fill') then
    raise exception 'Подтвердить получение может только агент' using errcode = '42501';
  end if;

  update public.payouts p set
    status = case action when 'send' then 'sent' when 'unsend' then 'pending' else 'received' end::public.payout_status,
    sent_at = case action when 'send' then now() when 'unsend' then null else p.sent_at end,
    received_at = case action when 'receive' then now() else null end
  where p.id = any (coalesce(payouts, '{}'))
    and p.status = case action when 'send' then 'pending' else 'sent' end::public.payout_status
    and (action <> 'receive' or p.agent_id = auth.uid());
  get diagnostics changed = row_count;
  return changed;
end $$;

revoke execute on function public.mark_payouts(uuid[], text) from public, anon;
grant execute on function public.mark_payouts(uuid[], text) to authenticated;


-- История визитов агента: сданные отчёты с баллом и выплатой.
create function public.agent_history() returns table (
  id uuid,
  status public.assignment_status,
  brand_name text,
  address text,
  period_starts_on date,
  period_ends_on date,
  submitted_at timestamptz,
  score_points integer,
  score_max integer,
  receipt_amount integer,
  check_limit integer,
  payout_id uuid,
  payout_amount integer,
  payout_status public.payout_status,
  sent_at timestamptz,
  received_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('reports.fill') then
    raise exception 'История есть только у агента' using errcode = '42501';
  end if;
  return query
  select a.id, a.status, b.name, l.address, p.starts_on, p.ends_on, rep.submitted_at,
    -- Балл агент видит только после принятия: до этого его могут изменить проверяющие.
    case when a.status = 'approved' then rep.score_points end,
    case when a.status = 'approved' then rep.score_max end,
    rep.receipt_amount, a.check_limit, pay.id, pay.amount, pay.status, pay.sent_at, pay.received_at
  from public.assignments a
  join public.periods p on p.id = a.period_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.reports rep on rep.assignment_id = a.id
  left join public.payouts pay on pay.assignment_id = a.id
  where a.agent_id = auth.uid()
    and a.status in ('curator_review', 'admin_review', 'approved')
  order by p.starts_on desc, rep.submitted_at desc nulls last;
end $$;

revoke execute on function public.agent_history() from public, anon;
grant execute on function public.agent_history() to authenticated;
