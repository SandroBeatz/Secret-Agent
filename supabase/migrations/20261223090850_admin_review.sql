-- Финальная проверка отчёта админом (#25).
--
-- Принять: change_assignment('admin_approve'), выплата агенту создаётся сама (триггер ниже,
-- сумму считает payouts_fill: меньшее из чека и лимита). Вернуть куратору:
-- change_assignment('admin_return') с комментарием. Очередь review_queue отдаёт админу и
-- принятые отчёты, а обеим ролям — когда куратор одобрил и вернул ли отчёт админ.

create function public.assignments_payout() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Сумма чека есть у любого отправленного отчёта (проверка при отправке). Без неё выплату
  -- не посчитать — такое задание не через приложение, его выплату заводят вручную.
  if new.status = 'approved' and old.status is distinct from 'approved'
     and exists (select 1 from public.reports r
                 where r.assignment_id = new.id and r.receipt_amount is not null) then
    insert into public.payouts (assignment_id, agent_id, amount)
    values (new.id, new.agent_id, 0)
    on conflict (assignment_id) do nothing;
  end if;
  return null;
end $$;

revoke execute on function public.assignments_payout() from public, anon, authenticated;

create trigger assignments_payout after update of status on public.assignments
for each row execute function public.assignments_payout();

drop function public.review_queue(uuid);

create function public.review_queue(task uuid default null) returns table (
  id uuid,
  status public.assignment_status,
  brand_name text,
  address text,
  city_name text,
  agent_name text,
  curator_name text,
  period_starts_on date,
  period_ends_on date,
  submitted_at timestamptz,
  score_points integer,
  score_max integer,
  receipt_amount integer,
  check_limit integer,
  returns integer,
  return_comment text,
  updated_at timestamptz,
  -- Когда куратор одобрил (последний переход «у куратора → у админа»).
  curator_approved_at timestamptz,
  -- Последняя смена статуса — возврат админом куратору.
  admin_returned boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  admin boolean := public.has_permission('reports.review_admin');
begin
  if not (admin or public.has_permission('reports.review_curator')) then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  return query
  select a.id, a.status, b.name, l.address, c.name, ag.full_name, cu.full_name,
    p.starts_on, p.ends_on, rep.submitted_at, rep.score_points, rep.score_max,
    rep.receipt_amount, a.check_limit,
    (select count(*)::integer from public.report_returns rr where rr.report_id = rep.id),
    a.return_comment, a.updated_at,
    (select max(l.created_at) from public.audit_log l
      where l.entity = 'assignment' and l.entity_id = a.id and l.action = 'status_changed'
        and l.to_value = 'admin_review'),
    coalesce((select l.from_value = 'admin_review' and l.to_value = 'curator_review'
      from public.audit_log l
      where l.entity = 'assignment' and l.entity_id = a.id and l.action = 'status_changed'
      order by l.created_at desc, l.id desc limit 1), false)
  from public.assignments a
  join public.periods p on p.id = a.period_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  join public.reports rep on rep.assignment_id = a.id
  left join public.profiles ag on ag.id = a.agent_id
  left join public.profiles cu on cu.id = a.curator_id
  -- Принятые видит только админ: это его вкладка «Приняты». Только за последние два месяца,
  -- чтобы список не рос без конца; старые — в реестре выплат и аналитике.
  where (a.status in ('curator_review', 'admin_review', 'returned')
         or (admin and a.status = 'approved' and p.ends_on >= (now() at time zone 'Asia/Bishkek')::date - 62))
    and (task is null or a.id = task)
    and (admin or a.curator_id = auth.uid())
  order by rep.submitted_at desc nulls last;
end $$;

revoke execute on function public.review_queue(uuid) from public, anon;
grant execute on function public.review_queue(uuid) to authenticated;
