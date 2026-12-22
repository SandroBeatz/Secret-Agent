-- Жизненный цикл задания и журнал действий (#16).
--
-- Статусы меняет только функция change_assignment: прямой update у клиента отозван
-- (миграция rls). Для каждого действия задано, из каких статусов оно возможно и кто
-- его делает. Журнал пишут триггеры, поэтому в него попадает любое изменение статуса,
-- агента, баллов и выплаты, в том числе от сервера (просрочка).
--
--   действие         из статусов                              кто
--   assign           planned, assigned, accepted, declined    куратор задания, админ
--   unassign         assigned, accepted, declined             куратор задания, админ
--   accept           assigned                                 агент задания
--   decline*         assigned, accepted                       агент задания
--   start            accepted                                 агент задания
--   submit           in_progress, returned                    агент задания
--   curator_approve  curator_review                           куратор задания, админ
--   curator_return*  curator_review                           куратор задания, админ
--   admin_approve    admin_review                             админ
--   admin_return*    admin_review                             админ
--   reopen           overdue                                  куратор задания, админ
--   cancel*          все, кроме approved и cancelled          админ
--   (* — нужен комментарий или причина)
--
-- Просрочка: после дедлайна периода задания в статусах assigned, accepted и in_progress
-- становятся overdue (expire_overdue_assignments, раз в 10 минут). Возвращённое на
-- доработку не просрочивается: его вернули уже после проверки. Сдать просроченное
-- агент может только после reopen: куратор или админ разрешает сдачу с опозданием.

-- ─── Журнал ──────────────────────────────────────────────────────────────────

-- Один запрос клиента (повтор при плохой связи) применяется один раз.
alter table public.audit_log add column request_id uuid;
create unique index audit_log_request on public.audit_log (request_id, entity_id, action)
where request_id is not null;

-- Комментарий и id запроса передаются триггерам через настройки транзакции.
create function public.audit_context(out note text, out request uuid)
language sql stable set search_path = '' as $$
  select nullif(current_setting('app.audit_comment', true), ''),
         nullif(current_setting('app.audit_request', true), '')::uuid
$$;

create function public.audit_write(entity text, entity_id uuid, action text, from_value text, to_value text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  ctx record;
begin
  select * into ctx from public.audit_context();
  insert into public.audit_log (actor_id, entity, entity_id, action, from_value, to_value, comment, request_id)
  values (auth.uid(), entity, entity_id, action, from_value, to_value, ctx.note, ctx.request);
end $$;

create function public.audit_assignments() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.audit_write('assignment', new.id, 'created', null, new.status::text);
    return null;
  end if;
  if new.status is distinct from old.status then
    perform public.audit_write('assignment', new.id, 'status_changed', old.status::text, new.status::text);
  end if;
  if new.agent_id is distinct from old.agent_id then
    perform public.audit_write('assignment', new.id, 'agent_changed', old.agent_id::text, new.agent_id::text);
  end if;
  return null;
end $$;

create trigger assignments_audit after insert or update of status, agent_id on public.assignments
for each row execute function public.audit_assignments();

create function public.audit_reports() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.score_points is distinct from old.score_points or new.score_max is distinct from old.score_max then
    perform public.audit_write('report', new.id, 'score_changed',
      old.score_points || '/' || old.score_max, new.score_points || '/' || new.score_max);
  end if;
  return null;
end $$;

create trigger reports_audit after update of score_points, score_max on public.reports
for each row execute function public.audit_reports();

create function public.audit_payouts() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.audit_write('payout', new.id, 'created', null, new.amount::text);
    return null;
  end if;
  if new.status is distinct from old.status then
    perform public.audit_write('payout', new.id, 'status_changed', old.status::text, new.status::text);
  end if;
  if new.amount is distinct from old.amount then
    perform public.audit_write('payout', new.id, 'amount_changed', old.amount::text, new.amount::text);
  end if;
  return null;
end $$;

create trigger payouts_audit after insert or update of status, amount on public.payouts
for each row execute function public.audit_payouts();

-- ─── Переходы ────────────────────────────────────────────────────────────────

-- Куратор или админ разрешил сдать просроченное задание.
alter table public.assignments add column late_allowed boolean not null default false;

-- Ошибки для клиента: sqlstate 23514 и код в hint (invalid_transition, comment_required,
-- deadline_passed, agent_required); 42501 — нет права; P0002 — задание не найдено.
create function public.change_assignment(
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
  -- Тот же запрос уже выполнен (ответ потерялся в дороге): ничего не меняем.
  if request is not null and exists (
    select 1 from public.audit_log l where l.request_id = request and l.entity_id = assignment
  ) then
    return task.status;
  end if;

  is_agent := task.agent_id = me and public.has_permission('reports.fill');
  is_curator := task.curator_id = me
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
      allowed_from := '{overdue}'; allowed := is_curator or is_admin;
      target := case when exists (select 1 from public.reports r where r.assignment_id = task.id)
                     then 'in_progress' else 'accepted' end;
    when 'cancel' then
      allowed_from := '{planned,assigned,accepted,in_progress,curator_review,admin_review,declined,returned,overdue}';
      allowed := is_admin; target := 'cancelled';
    else
      raise exception 'Неизвестное действие %', action using errcode = '22023';
  end case;

  if not allowed then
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
  if action in ('accept', 'start', 'submit') and task.status <> 'returned' and not task.late_allowed then
    select p.deadline into deadline from public.periods p where p.id = task.period_id;
    if deadline < now() then
      raise exception 'Срок сдачи прошёл' using errcode = '23514', hint = 'deadline_passed';
    end if;
  end if;
  if action = 'submit' and not exists (select 1 from public.reports r where r.assignment_id = task.id) then
    raise exception 'Отчёт ещё не начат' using errcode = '23514', hint = 'invalid_transition';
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
    late_allowed = case action when 'reopen' then true when 'assign' then false else late_allowed end
  where id = task.id;

  if action = 'submit' then
    update public.reports set submitted_at = now() where assignment_id = task.id;
  end if;

  perform set_config('app.audit_comment', '', true);
  perform set_config('app.audit_request', '', true);
  return target;
end $$;

-- ─── Просрочка ───────────────────────────────────────────────────────────────

create function public.expire_overdue_assignments() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  perform set_config('app.audit_comment', 'Срок сдачи прошёл', true);
  update public.assignments a set status = 'overdue'
  from public.periods p
  where p.id = a.period_id and p.deadline < now()
    and a.status in ('assigned', 'accepted', 'in_progress') and not a.late_allowed;
  get diagnostics n = row_count;
  perform set_config('app.audit_comment', '', true);
  return n;
end $$;

-- Расписание: если в базе есть pg_cron (в Supabase есть), раз в 10 минут.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('expire-overdue-assignments', '*/10 * * * *',
      'select public.expire_overdue_assignments()');
  end if;
end $$;

-- ─── Права на функции ────────────────────────────────────────────────────────

revoke execute on function
  public.audit_context(),
  public.audit_write(text, uuid, text, text, text),
  public.audit_assignments(),
  public.audit_reports(),
  public.audit_payouts(),
  public.change_assignment(uuid, text, text, uuid, uuid),
  public.expire_overdue_assignments()
from public, anon, authenticated;

grant execute on function public.change_assignment(uuid, text, text, uuid, uuid) to authenticated;
grant execute on function public.expire_overdue_assignments() to service_role;
