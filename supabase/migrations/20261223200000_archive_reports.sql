-- Архивные отчёты из Excel (#36): разовая загрузка, чтобы тренды были видны с первого дня.
-- Архивное задание сразу принято, агента у него нет (имена из архива в систему не переносим),
-- выплат и уведомлений оно не создаёт: эти триггеры срабатывают только на смену статуса,
-- а архивное задание вставляется уже принятым.

alter table public.assignments add column archived boolean not null default false;

alter table public.assignments drop constraint assignments_agent_by_status;
alter table public.assignments add constraint assignments_agent_by_status check (
  status in ('planned', 'cancelled') or agent_id is not null or archived
);
-- Архивное задание — только принятое.
alter table public.assignments add constraint assignments_archived check (
  not archived or status = 'approved'
);

/**
 * Загрузить один архивный отчёт. Балл считает скрипт загрузки модулем src/lib/scoring.ts,
 * как сервер при отправке. Повторная загрузка того же визита (локация и период) отклоняется
 * ограничением «одна локация — один раз за период».
 */
create or replace function public.archive_import(
  location uuid,
  version uuid,
  visited_on date,
  started_at timestamptz,
  ended_at timestamptz,
  guests integer,
  waiter text,
  answers jsonb,
  points integer,
  maximum integer,
  details jsonb
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  task uuid;
  report uuid;
  item jsonb;
begin
  if not public.has_permission('reports.review_admin') then
    raise exception 'Загружать архив может только админ' using errcode = '42501';
  end if;
  insert into public.assignments (period_id, location_id, status, agent_id, questionnaire_version_id, archived)
  values ((public.ensure_period(visited_on)).id, location, 'approved', null, version, true)
  returning id into task;
  insert into public.reports (assignment_id, questionnaire_version_id, waiter_name, visit_started_at,
    visit_ended_at, guests, score_points, score_max, score_details, submitted_at)
  values (task, version, nullif(btrim(waiter), ''), started_at, ended_at, guests, points, maximum,
    details, coalesce(ended_at, started_at, visited_on::timestamp at time zone 'Asia/Bishkek'))
  returning id into report;
  for item in select * from jsonb_array_elements(answers) loop
    insert into public.answers (report_id, question_id, option_id, not_applicable, note)
    values (report, (item ->> 'question_id')::uuid, (item ->> 'option_id')::uuid,
      coalesce((item ->> 'not_applicable')::boolean, false), nullif(btrim(item ->> 'note'), ''));
  end loop;
  return report;
end;
$$;

revoke execute on function public.archive_import(uuid, uuid, date, timestamptz, timestamptz, integer, text, jsonb, integer, integer, jsonb) from public, anon;
grant execute on function public.archive_import(uuid, uuid, date, timestamptz, timestamptz, integer, text, jsonb, integer, integer, jsonb) to authenticated;
