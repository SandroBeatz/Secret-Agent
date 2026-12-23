-- Отправка отчёта (#23).
--
-- Агент отправляет отчёт через функцию submit-report: она проверяет полноту и считает балл
-- модулем src/lib/scoring.ts, затем вызывает submit_report. Здесь в одной транзакции:
-- переход «в работе / на доработке → у куратора» от имени агента (права, срок и повтор
-- запроса проверяет change_assignment) и запись балла. Вызвать может только service_role:
-- агент не подставит свой балл.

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
  result := public.change_assignment(assignment, 'submit', null, null, request);
  update public.reports
  set score_points = points, score_max = maximum, score_details = details
  where assignment_id = assignment;
  return result;
end $$;

revoke execute on function public.submit_report(uuid, uuid, uuid, integer, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.submit_report(uuid, uuid, uuid, integer, integer, jsonb)
  to service_role;
