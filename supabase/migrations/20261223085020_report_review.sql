-- Проверка отчёта куратором и доработка агентом (#24).
--
-- Возврат на доработку: комментарий, отмеченные вопросы и снимок ответов на момент возврата.
-- По снимку куратор видит, что агент изменил после возврата. Возвращает return_report:
-- переход «у куратора → на доработке» (права и статус проверяет change_assignment) и запись
-- возврата в одной транзакции.

create table public.report_returns (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  -- Запрос куратора: повтор после обрыва не создаёт второй возврат.
  request_id uuid,
  comment text not null check (btrim(comment) <> ''),
  question_ids uuid[] not null default '{}',
  -- Ответы на момент возврата: { "<вопрос>": { option_id, not_applicable, note } }.
  answers jsonb not null default '{}',
  -- Фото на момент возврата: id.
  photo_ids uuid[] not null default '{}',
  returned_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index report_returns_report_idx on public.report_returns (report_id, created_at);
-- Повтор ищется по отчёту и запросу, как в change_assignment — по заданию и запросу.
create unique index report_returns_request_idx on public.report_returns (report_id, request_id);

alter table public.report_returns enable row level security;
revoke all on public.report_returns from anon, authenticated;
grant select on public.report_returns to authenticated;
create policy report_returns_read on public.report_returns for select to authenticated
  using (public.can_see_report(public.report_assignment(report_id)));

create function public.return_report(
  assignment uuid,
  comment text,
  questions uuid[] default '{}',
  request uuid default null
) returns public.assignment_status
language plpgsql security definer set search_path = '' as $$
declare
  result public.assignment_status;
  report public.reports;
begin
  -- Права, статус «у куратора» и обязательный комментарий проверяет change_assignment.
  result := public.change_assignment(assignment, 'curator_return', comment, null, request);
  -- Повтор запроса: возврат уже записан. Статус не «на доработке» — этот номер запроса уже
  -- ушёл на другое действие (например, одобрение), и снимок писать нельзя.
  select * into report from public.reports where assignment_id = assignment;
  if result <> 'returned'
     or (request is not null and exists (select 1 from public.report_returns r
                                         where r.report_id = report.id and r.request_id = request)) then
    return result;
  end if;
  insert into public.report_returns (report_id, request_id, comment, question_ids, answers, photo_ids, returned_by)
  values (
    report.id,
    request,
    btrim(comment),
    -- Только вопросы версии этого отчёта, без повторов.
    array(select distinct q.id from public.questions q
          where q.version_id = report.questionnaire_version_id and q.id = any (coalesce(questions, '{}'))),
    coalesce((select jsonb_object_agg(x.question_id, jsonb_build_object(
        'option_id', x.option_id, 'not_applicable', x.not_applicable, 'note', x.note))
      from public.answers x where x.report_id = report.id), '{}'),
    array(select f.id from public.photos f where f.report_id = report.id),
    auth.uid()
  );
  return result;
end $$;

revoke execute on function public.return_report(uuid, text, uuid[], uuid) from public, anon;
grant execute on function public.return_report(uuid, text, uuid[], uuid) to authenticated;

-- Приложение возвращает только через return_report: без снимка «что изменилось» не посчитать.


-- Очередь проверки: отчёты у куратора, у админа и на доработке. Куратор — свои задания,
-- админ — все. resubmitted — сдан снова после возврата.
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
  updated_at timestamptz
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
    a.return_comment, a.updated_at
  from public.assignments a
  join public.periods p on p.id = a.period_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  join public.reports rep on rep.assignment_id = a.id
  left join public.profiles ag on ag.id = a.agent_id
  left join public.profiles cu on cu.id = a.curator_id
  where a.status in ('curator_review', 'admin_review', 'returned')
    and (task is null or a.id = task)
    and (admin or a.curator_id = auth.uid())
  order by rep.submitted_at desc nulls last;
end $$;

revoke execute on function public.review_queue(uuid) from public, anon;
grant execute on function public.review_queue(uuid) to authenticated;


-- История задания для экрана проверки: кто, когда, что сделал, комментарий.
create function public.assignment_history(task uuid) returns table (
  created_at timestamptz,
  actor_name text,
  from_value text,
  to_value text,
  comment text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- Только проверяющим: в журнале имена и причины отказа прежних агентов.
  if not ((public.has_permission('reports.review_curator') or public.has_permission('reports.review_admin'))
          and public.can_see_report(task)) then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  return query
  select l.created_at, pr.full_name, l.from_value, l.to_value, l.comment
  from public.audit_log l
  left join public.profiles pr on pr.id = l.actor_id
  where l.entity = 'assignment' and l.entity_id = task and l.action = 'status_changed'
  order by l.created_at, l.id;
end $$;

revoke execute on function public.assignment_history(uuid) from public, anon;
grant execute on function public.assignment_history(uuid) to authenticated;
