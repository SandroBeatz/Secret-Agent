-- Задания агента (#19): список и карточка одним запросом.
--
-- Агент видит свои задания, кроме отменённых, принятых админом и тех, от которых отказался:
-- новые (назначено), текущие (принято, в работе, на доработке), сданные на проверку и
-- просроченные. Имя куратора — чтобы написать «Айгерим увидит причину».

create function public.agent_tasks(task uuid default null) returns table (
  id uuid,
  status public.assignment_status,
  period_starts_on date,
  period_ends_on date,
  deadline timestamptz,
  brand_name text,
  address text,
  city_name text,
  check_limit integer,
  questionnaire_version_id uuid,
  questions integer,
  answered integer,
  requirements text[],
  curator_name text,
  return_comment text,
  updated_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('reports.fill') then
    raise exception 'Нет доступа к заданиям агента' using errcode = '42501';
  end if;
  return query
  select a.id, a.status, p.starts_on, p.ends_on,
    -- Срок агента: продление (48 часов после «Разрешить сдать») или дедлайн периода.
    -- На доработке и на проверке срок не действует (доработку сдают и после дедлайна).
    case when a.status in ('returned', 'curator_review', 'admin_review') then null
         else coalesce(a.late_until, p.deadline) end,
    b.name, l.address, c.name, a.check_limit, a.questionnaire_version_id,
    (select count(*)::integer from public.questions q where q.version_id = a.questionnaire_version_id),
    (select count(*)::integer from public.answers x join public.reports r on r.id = x.report_id
     where r.assignment_id = a.id and (x.option_id is not null or x.not_applicable)),
    array(select r.text from public.assignment_requirements r
          where r.assignment_id = a.id order by r.position, r.id),
    k.full_name, a.return_comment, a.updated_at
  from public.assignments a
  join public.periods p on p.id = a.period_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  left join public.profiles k on k.id = a.curator_id
  where a.agent_id = auth.uid()
    and a.status in ('assigned', 'accepted', 'in_progress', 'returned', 'curator_review',
                     'admin_review', 'overdue')
    and (task is null or a.id = task)
  order by p.starts_on, b.name, l.address;
end $$;

revoke execute on function public.agent_tasks(uuid) from public, anon;
grant execute on function public.agent_tasks(uuid) to authenticated;
