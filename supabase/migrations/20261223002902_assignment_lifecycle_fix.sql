-- Исправления по проверке #16.
-- 1. Черновик отчёта не переходит к новому агенту: при отказе, снятии и смене агента он удаляется.
-- 2. Права проверяются без дыры на NULL (задание без агента).
-- 3. Повтор запроса узнаётся только у того же автора.
-- 4. Отменить можно только до сдачи отчёта: сданный отчёт остаётся у куратора.
-- 5. Комментарий возврата хранится в задании: его видят агент и куратор, а не только журнал.
-- 6. После просрочки «Разрешить сдать» возвращает прежний статус и даёт новый срок, а не снимает его навсегда.

alter table public.assignments
  add column return_comment text,
  add column overdue_from public.assignment_status,
  add column late_until timestamptz;

update public.assignments set late_until = now() + interval '48 hours' where late_allowed;
alter table public.assignments drop column late_allowed;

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
      allowed_from := '{planned,assigned,accepted,declined}'; allowed := is_curator or is_admin;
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
      allowed_from := '{planned,assigned,accepted,in_progress,declined,overdue}';
      allowed := is_admin; target := 'cancelled';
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
    overdue_from = case when action = 'reopen' then null else overdue_from end,
    late_until = case
      when action = 'reopen' then now() + interval '48 hours'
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

create or replace function public.expire_overdue_assignments() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  perform set_config('app.audit_comment', 'Срок сдачи прошёл', true);
  update public.assignments a set status = 'overdue', overdue_from = a.status
  from public.periods p
  where p.id = a.period_id and coalesce(a.late_until, p.deadline) < now()
    and a.status in ('assigned', 'accepted', 'in_progress');
  get diagnostics n = row_count;
  perform set_config('app.audit_comment', '', true);
  return n;
end $$;

revoke execute on function
  public.change_assignment(uuid, text, text, uuid, uuid),
  public.expire_overdue_assignments()
from public, anon, authenticated;
grant execute on function public.change_assignment(uuid, text, text, uuid, uuid) to authenticated;
grant execute on function public.expire_overdue_assignments() to service_role;
