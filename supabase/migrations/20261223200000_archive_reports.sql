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

-- Проверка задания: всё как в questionnaire_switch, кроме выбора опросника для архива.
create or replace function public.assignments_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  loc public.locations;
  brand public.brands;
  period public.periods;
  period_start timestamptz;
  questionnaire uuid;
  expected_limit integer;
begin
  if tg_op = 'UPDATE' then
    if new.period_id <> old.period_id or new.location_id <> old.location_id then
      raise exception 'Задание нельзя перенести на другой период или локацию: отмените его и создайте новое'
        using errcode = '23514';
    end if;
    if new.questionnaire_version_id <> old.questionnaire_version_id
       or new.check_limit <> old.check_limit then
      raise exception 'Версия опросника и лимит чека фиксируются при создании задания'
        using errcode = '23514';
    end if;
  end if;

  select * into loc from public.locations where id = new.location_id;

  if tg_op = 'INSERT' then
    select * into brand from public.brands where id = loc.brand_id;
    select * into period from public.periods where id = new.period_id;

    new.curator_id := coalesce(new.curator_id, loc.curator_id);
    if new.curator_id is null then
      raise exception 'У локации нет ответственного куратора' using errcode = '23502';
    end if;

    expected_limit := coalesce(loc.check_limit, brand.check_limit);
    if new.check_limit is not null and new.check_limit <> expected_limit then
      raise exception 'Лимит чека берётся с локации или бренда' using errcode = '23514';
    end if;
    new.check_limit := expected_limit;

    -- Смена опросника у бренда, как и новая версия, действует со следующего периода:
    -- период, начавшийся до смены, остаётся на прежнем опроснике.
    -- Архивное задание (#36) — на текущем опроснике: правило «со следующего периода» к прошлому
    -- не относится, иначе архив бренда, сменившего опросник, не загрузить.
    questionnaire := coalesce(loc.questionnaire_id,
      case when new.archived then brand.questionnaire_id
           when brand.previous_questionnaire_id is not null
             and brand.questionnaire_changed_at >= period.starts_on::timestamp at time zone 'Asia/Bishkek'
           then brand.previous_questionnaire_id
           else brand.questionnaire_id end);
    if new.questionnaire_version_id is null then
      -- Новая версия вступает в силу со следующего периода: берём последнюю версию,
      -- опубликованную до начала периода, а если таких нет — первую опубликованную.
      period_start := period.starts_on::timestamp at time zone 'Asia/Bishkek';
      select v.id into new.questionnaire_version_id
      from public.questionnaire_versions v
      where v.questionnaire_id = questionnaire and v.status = 'published'
      order by (v.published_at < period_start) desc,
        case when v.published_at < period_start then -v.number else v.number end
      limit 1;
      if new.questionnaire_version_id is null then
        raise exception 'Для локации нет опубликованного опросника' using errcode = '23502';
      end if;
    elsif not exists (
      select 1 from public.questionnaire_versions v
      where v.id = new.questionnaire_version_id
        and v.questionnaire_id = questionnaire and v.status = 'published'
    ) then
      raise exception 'Задание создаётся только на опубликованной версии опросника локации'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' or new.curator_id <> old.curator_id then
    if not exists (
      select 1 from public.profiles
      where id = new.curator_id and role = 'curator' and status = 'active' and city_id = loc.city_id
    ) then
      raise exception 'Куратор задания должен быть активным куратором города локации'
        using errcode = '23514';
    end if;
  end if;

  if new.agent_id is not null and (
    tg_op = 'INSERT' or new.agent_id is distinct from old.agent_id or new.curator_id <> old.curator_id
  ) then
    if not exists (
      select 1 from public.profiles
      where id = new.agent_id and role = 'agent' and curator_id = new.curator_id
    ) then
      raise exception 'Агент задания должен быть агентом куратора задания' using errcode = '23514';
    end if;
    if (tg_op = 'INSERT' or new.agent_id is distinct from old.agent_id) and not exists (
      select 1 from public.profiles where id = new.agent_id and status = 'active'
    ) then
      raise exception 'Агент отключён' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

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
