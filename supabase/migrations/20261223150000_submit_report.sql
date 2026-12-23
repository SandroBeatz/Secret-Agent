-- Отправка отчёта (#23).
--
-- Агент отправляет отчёт через функцию submit-report: она проверяет полноту и считает балл
-- модулем src/lib/scoring.ts, затем вызывает submit_report. Здесь в одной транзакции:
-- переход «в работе / на доработке → у куратора» от имени агента (права, срок и повтор
-- запроса проверяет change_assignment) и запись балла. Вызвать может только service_role:
-- агент не подставит свой балл. Напрямую change_assignment('submit') больше не сдаёт:
-- без отметки app.submit_checked, которую ставит только submit_report, — отказ.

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
  -- Сдаёт только сервер (submit-report → submit_report): он проверил полноту и посчитал балл.
  if action = 'submit' and coalesce(current_setting('app.submit_checked', true), '') <> 'on' then
    raise exception 'Отчёт отправляется через проверку на сервере' using errcode = '42501';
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

create function public.submit_report(
  assignment uuid,
  actor uuid,
  request uuid,
  points integer,
  maximum integer,
  details jsonb
) returns public.assignment_status
language plpgsql security definer set search_path = '' as $$
declare
  result public.assignment_status;
begin
  -- change_assignment и журнал видят агента, а не service_role.
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', actor, 'role', 'authenticated')::text, true);
  perform set_config('app.submit_checked', 'on', true);
  result := public.change_assignment(assignment, 'submit', null, null, request);
  perform set_config('app.submit_checked', '', true);
  update public.reports
  set score_points = points, score_max = maximum, score_details = details
  where assignment_id = assignment;
  return result;
end $$;

revoke execute on function public.submit_report(uuid, uuid, uuid, integer, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.submit_report(uuid, uuid, uuid, integer, integer, jsonb)
  to service_role;
