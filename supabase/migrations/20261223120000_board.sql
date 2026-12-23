-- Доска периода и назначение агентов (#18).
--
-- change_assignment: куратор переназначает просроченное задание (новый агент получает
-- 48 часов) и может отменить задание с причиной. Остальное — как в assignment_lifecycle_fix.

create or replace function public.change_assignment(
  assignment uuid,
  action text,
  comment text default null,
  agent uuid default null,
  request uuid default null
) returns public.assignment_status
language plpgsql security definer set search_path = '' as $$
declare
  task public.assignments;
  me uuid := auth.uid();
  note text := nullif(btrim(comment), '');
  deadline timestamptz;
  is_agent boolean;
  is_curator boolean;
  is_admin boolean;
  allowed_from public.assignment_status[];
  allowed boolean;
  target public.assignment_status;
begin
  if public.my_role() is null then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;

  select * into task from public.assignments where id = assignment for update;
  if task.id is null then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  -- Тот же запрос того же человека уже выполнен (ответ потерялся в дороге): ничего не меняем.
  if request is not null and exists (
    select 1 from public.audit_log l
    where l.request_id = request and l.entity_id = assignment and l.actor_id = me
  ) then
    return task.status;
  end if;

  is_agent := coalesce(task.agent_id = me, false) and public.has_permission('reports.fill');
  is_curator := coalesce(task.curator_id = me, false)
    and (public.has_permission('assignments.assign') or public.has_permission('reports.review_curator'));
  is_admin := public.has_permission('plan.manage');

  case action
    when 'assign' then
      -- Просроченное тоже можно отдать другому агенту: он получает 48 часов (#18).
      allowed_from := '{planned,assigned,accepted,declined,overdue}'; allowed := is_curator or is_admin;
      target := 'assigned';
    when 'unassign' then
      allowed_from := '{assigned,accepted,declined}'; allowed := is_curator or is_admin;
      target := 'planned';
    when 'accept' then
      allowed_from := '{assigned}'; allowed := is_agent; target := 'accepted';
    when 'decline' then
      allowed_from := '{assigned,accepted}'; allowed := is_agent; target := 'declined';
    when 'start' then
      allowed_from := '{accepted}'; allowed := is_agent; target := 'in_progress';
    when 'submit' then
      allowed_from := '{in_progress,returned}'; allowed := is_agent; target := 'curator_review';
    when 'curator_approve' then
      allowed_from := '{curator_review}';
      allowed := (is_curator and public.has_permission('reports.review_curator'))
        or public.has_permission('reports.review_admin');
      target := 'admin_review';
    when 'curator_return' then
      allowed_from := '{curator_review}';
      allowed := (is_curator and public.has_permission('reports.review_curator'))
        or public.has_permission('reports.review_admin');
      target := 'returned';
    when 'admin_approve' then
      allowed_from := '{admin_review}'; allowed := public.has_permission('reports.review_admin');
      target := 'approved';
    when 'admin_return' then
      allowed_from := '{admin_review}'; allowed := public.has_permission('reports.review_admin');
      target := 'curator_review';
    when 'reopen' then
      -- Возвращаем статус, из которого задание просрочилось; начатый отчёт — значит, в работе.
      allowed_from := '{overdue}'; allowed := is_curator or is_admin;
      target := case
        when exists (select 1 from public.reports r where r.assignment_id = task.id) then 'in_progress'
        else coalesce(task.overdue_from, 'assigned') end;
    when 'cancel' then
      -- Сданный отчёт не отменяется: куратор уже видел его и должен видеть дальше.
      -- Отменяет админ или куратор задания (доска периода, #18), всегда с причиной.
      allowed_from := '{planned,assigned,accepted,in_progress,declined,overdue}';
      allowed := is_admin or is_curator; target := 'cancelled';
    else
      raise exception 'Неизвестное действие %', action using errcode = '22023';
  end case;

  if not coalesce(allowed, false) then
    raise exception 'Нет права на действие % с этим заданием', action using errcode = '42501';
  end if;
  if not task.status = any (allowed_from) then
    raise exception 'Из статуса % действие % невозможно', task.status, action
      using errcode = '23514', hint = 'invalid_transition';
  end if;
  if action in ('decline', 'curator_return', 'admin_return', 'cancel') and note is null then
    raise exception 'Нужен комментарий' using errcode = '23514', hint = 'comment_required';
  end if;
  if action = 'assign' and agent is null then
    raise exception 'Не выбран агент' using errcode = '23514', hint = 'agent_required';
  end if;
  if action in ('accept', 'start', 'submit') and task.status <> 'returned' then
    select coalesce(task.late_until, p.deadline) into deadline
    from public.periods p where p.id = task.period_id;
    if deadline < now() then
      raise exception 'Срок сдачи прошёл' using errcode = '23514', hint = 'deadline_passed';
    end if;
  end if;
  if action = 'submit' and not exists (select 1 from public.reports r where r.assignment_id = task.id) then
    raise exception 'Отчёт ещё не начат' using errcode = '23514', hint = 'invalid_transition';
  end if;

  -- Агент отказался, снят или заменён: его черновик (ответы, фото) не должен достаться другому.
  if action in ('decline', 'unassign')
     or (action = 'assign' and agent is distinct from task.agent_id) then
    delete from public.reports where assignment_id = task.id;
  end if;

  perform set_config('app.audit_comment', coalesce(note, ''), true);
  perform set_config('app.audit_request', coalesce(request::text, ''), true);

  update public.assignments set
    status = target,
    agent_id = case action when 'assign' then agent when 'unassign' then null else agent_id end,
    reason = case
      when action in ('decline', 'cancel') then note
      when action in ('assign', 'unassign') then null
      else reason end,
    return_comment = case
      when action in ('curator_return', 'admin_return') then note
      when action in ('assign', 'unassign') then null
      else return_comment end,
    overdue_from = case when action in ('reopen', 'assign') then null else overdue_from end,
    late_until = case
      when action = 'reopen' then now() + interval '48 hours'
      -- Новый агент после дедлайна периода (просрочка, отказ после переназначения,
      -- смена агента после «Разрешить сдать») получает свои 48 часов, иначе не сможет принять.
      when action = 'assign' and (task.status = 'overdue'
        or (select p.deadline from public.periods p where p.id = task.period_id) < now())
        then now() + interval '48 hours'
      when action in ('assign', 'unassign') then null
      else late_until end
  where id = task.id;

  if action = 'submit' then
    update public.reports set submitted_at = now() where assignment_id = task.id;
  end if;

  perform set_config('app.audit_comment', '', true);
  perform set_config('app.audit_request', '', true);
  return target;
end $$;


-- Периоды для доски: текущий (создаётся, если нет; идёт первым) и те, где у куратора есть
-- задания: с прошлого месяца или с незакрытыми заданиями (просрочка, переназначенное после
-- дедлайна, отказ, отчёт у куратора). Дальше — новые сверху. overdue — сколько в периоде
-- просроченных заданий: экран показывает их плашкой, даже открыв другой период.
create function public.board_periods() returns table (
  id uuid,
  starts_on date,
  ends_on date,
  deadline timestamptz,
  overdue integer
)
language plpgsql security definer set search_path = '' as $$
declare
  current_period public.periods;
  admin boolean := public.has_permission('plan.manage');
begin
  if not (public.has_permission('assignments.assign') or admin) then
    raise exception 'Нет права вести доску' using errcode = '42501';
  end if;
  current_period := public.ensure_period((now() at time zone 'Asia/Bishkek')::date);
  return query
  select p.id, p.starts_on, p.ends_on, p.deadline,
    (select count(*)::integer from public.assignments a
     where a.period_id = p.id and a.status = 'overdue' and (admin or a.curator_id = auth.uid()))
  from public.periods p
  where p.id = current_period.id
     or exists (
       select 1 from public.assignments a
       where a.period_id = p.id and a.status <> 'cancelled'
         and (admin or a.curator_id = auth.uid())
         and (p.starts_on >= current_period.starts_on - 31
              or a.status not in ('admin_review', 'approved')))
  -- Текущий период первым: его доска открывается по умолчанию.
  order by p.id = current_period.id desc, p.starts_on desc;
end $$;

revoke execute on function public.board_periods() from public, anon;
grant execute on function public.board_periods() to authenticated;

-- Карточки доски: задания куратора (админу — все) за период. Прогресс черновика считается
-- без показа ответов; балл, чек и фото — только когда отчёт сдан (куратор видит его).
create function public.board_tasks(period uuid) returns table (
  id uuid,
  status public.assignment_status,
  location_id uuid,
  brand_name text,
  address text,
  city_name text,
  curator_id uuid,
  agent_id uuid,
  agent_name text,
  reason text,
  return_comment text,
  late_until timestamptz,
  check_limit integer,
  requirements text[],
  questions integer,
  answered integer,
  score_points integer,
  score_max integer,
  receipt_amount integer,
  photos integer,
  updated_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  admin boolean := public.has_permission('plan.manage');
begin
  if not (public.has_permission('assignments.assign') or admin) then
    raise exception 'Нет права вести доску' using errcode = '42501';
  end if;
  return query
  select a.id, a.status, a.location_id, b.name, l.address, c.name, a.curator_id,
    a.agent_id, ag.full_name, a.reason, a.return_comment, a.late_until, a.check_limit,
    array(select r.text from public.assignment_requirements r
          where r.assignment_id = a.id order by r.position, r.id),
    (select count(*)::integer from public.questions q where q.version_id = a.questionnaire_version_id),
    (select count(*)::integer from public.answers x
     where x.report_id = rep.id and (x.option_id is not null or x.not_applicable)),
    case when shown then rep.score_points end,
    case when shown then rep.score_max end,
    case when shown then rep.receipt_amount end,
    case when shown then (select count(*)::integer from public.photos f where f.report_id = rep.id) end,
    a.updated_at
  from public.assignments a
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  left join public.profiles ag on ag.id = a.agent_id
  left join public.reports rep on rep.assignment_id = a.id
  cross join lateral (
    select a.status in ('curator_review', 'admin_review', 'approved', 'returned') as shown
  ) s
  where a.period_id = period and a.status <> 'cancelled'
    and (admin or a.curator_id = auth.uid())
  order by b.name, l.address;
end $$;

revoke execute on function public.board_tasks(uuid) from public, anon;
grant execute on function public.board_tasks(uuid) to authenticated;

-- Агенты для назначения: активные агенты куратора задания. Сколько у каждого заданий
-- сейчас (не сданных) и когда был в этой локации раньше — правило «каждый раз новая
-- локация» мягкое, экран только предупреждает.
create function public.board_agents(assignment uuid) returns table (
  id uuid,
  full_name text,
  phone text,
  active_tasks integer,
  last_visit_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  task public.assignments;
begin
  select * into task from public.assignments a where a.id = assignment;
  if task.id is null
     or not (public.has_permission('plan.manage')
             or (public.has_permission('assignments.assign') and task.curator_id = auth.uid())) then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  return query
  select p.id, p.full_name, p.phone,
    (select count(*)::integer from public.assignments x
     where x.agent_id = p.id and x.id <> task.id
       and x.status in ('assigned', 'accepted', 'in_progress', 'returned')),
    (select max(coalesce(r.visit_started_at, r.submitted_at, x.updated_at))
     from public.assignments x
     left join public.reports r on r.assignment_id = x.id
     where x.agent_id = p.id and x.location_id = task.location_id and x.id <> task.id
       -- Начатый визит считается, даже если задание потом просрочили или отменили.
       and (x.status in ('curator_review', 'admin_review', 'approved', 'returned', 'in_progress')
            or r.visit_started_at is not null))
  from public.profiles p
  where p.role = 'agent' and p.status = 'active' and p.curator_id = task.curator_id
  order by p.full_name;
end $$;

revoke execute on function public.board_agents(uuid) from public, anon;
grant execute on function public.board_agents(uuid) to authenticated;

-- Требования к визиту целиком, одним действием: при сбое прежние остаются. Править может
-- тот, кто ведёт план, или куратор задания, пока агент не взялся (can_plan_assignment).
create function public.set_requirements(assignment uuid, requirements text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_plan_assignment(assignment) then
    raise exception 'Требования этого задания менять нельзя' using errcode = '42501';
  end if;
  delete from public.assignment_requirements where assignment_id = assignment;
  insert into public.assignment_requirements (assignment_id, text, position)
  select assignment, btrim(r.text, E' \t\n\r\u00a0'), r.n - 1
  from unnest(requirements) with ordinality as r (text, n)
  where btrim(r.text, E' \t\n\r\u00a0') <> '';
end $$;

revoke execute on function public.set_requirements(uuid, text[]) from public, anon;
grant execute on function public.set_requirements(uuid, text[]) to authenticated;
