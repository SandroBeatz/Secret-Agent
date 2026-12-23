-- Статистика агентов (#34) и ответы для выгрузки аналитики в Excel (#35).
-- Правила — в docs/SPEC.md, раздел 8.

-- ─── Статистика агентов ─────────────────────────────────────────────────────

-- По каждому агенту за всё время:
--   visits      — принятые отчёты;
--   overdue     — сколько раз задание агента уходило в просрочку (срыв сроков), по журналу;
--   declined    — сколько раз агент отказывался от задания, по журналу;
--   submitted   — сданные отчёты (хоть раз отправленные на проверку);
--   returned    — из них возвращённые на доработку хотя бы раз;
--   percent     — средний процент принятых отчётов;
--   compared    — принятые отчёты, которые есть с чем сравнить: в той же локации есть
--                 принятые отчёты других агентов;
--   bias        — насколько агент в среднем ставит выше (+) или ниже (−) других агентов
--                 в тех же локациях, в процентных пунктах;
--   label       — 'generous' (щедрый) или 'strict' (строгий), если compared не меньше
--                 min_visits и |bias| не меньше gap. Иначе null.
-- Админ видит всех агентов, куратор — только своих. Агенту — отказ: метки ему не видны.
create function public.analytics_agents(
  min_visits integer default 3,
  gap numeric default 10
) returns table (
  agent_id uuid,
  full_name text,
  city_id uuid,
  curator_id uuid,
  visits integer,
  overdue integer,
  declined integer,
  submitted integer,
  returned integer,
  percent numeric,
  compared integer,
  bias numeric,
  label text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  scope uuid := public.analytics_scope();
begin
  return query
  with agents as (
    select p.id, p.full_name, p.city_id, p.curator_id
    from public.profiles p
    where p.role = 'agent' and (scope is null or p.curator_id = scope)
  ),
  -- Все принятые отчёты с баллом: для сравнения нужны и чужие агенты.
  rep as (
    select r.id as report_id, a.agent_id, a.location_id,
      least(100, greatest(0, r.score_points * 100.0 / r.score_max)) as pct
    from public.assignments a
    join public.reports r on r.assignment_id = a.id
    where a.status = 'approved' and r.score_max > 0 and a.agent_id is not null
  ),
  loc as (
    select x.location_id, x.agent_id, sum(x.pct) as total, count(*) as n
    from rep x group by x.location_id, x.agent_id
  ),
  -- Отклонение отчёта от среднего других агентов в той же локации.
  diff as (
    select x.agent_id,
      x.pct - (sum(o.total) / sum(o.n)) as d
    from rep x
    join loc o on o.location_id = x.location_id and o.agent_id <> x.agent_id
    group by x.report_id, x.agent_id, x.pct
  ),
  dev as (
    select d.agent_id, count(*)::integer as compared, avg(d.d) as bias
    from diff d group by d.agent_id
  ),
  -- Срывы и отказы — по журналу, а не по текущему статусу: просрочку потом переназначают,
  -- разрешают сдать или снимают с отключённого агента, но срыв за агентом остаётся.
  -- Агент события — тот, кто стоял на задании в момент перехода.
  events as (
    select l.to_value as kind,
      case
        when prior.found then prior.agent
        when later.found then later.agent
        else a.agent_id::text
      end as agent
    from public.audit_log l
    join public.assignments a on a.id = l.entity_id
    left join lateral (
      select true as found, b.to_value as agent from public.audit_log b
      where b.entity = 'assignment' and b.entity_id = l.entity_id
        and b.action = 'agent_changed' and b.id < l.id
      order by b.id desc limit 1
    ) prior on true
    left join lateral (
      select true as found, f.from_value as agent from public.audit_log f
      where f.entity = 'assignment' and f.entity_id = l.entity_id
        and f.action = 'agent_changed' and f.id > l.id
      order by f.id limit 1
    ) later on true
    where l.entity = 'assignment' and l.action = 'status_changed'
      and l.to_value in ('overdue', 'declined')
  ),
  tasks as (
    select e.agent::uuid as agent_id,
      count(*) filter (where e.kind = 'overdue')::integer as overdue,
      count(*) filter (where e.kind = 'declined')::integer as declined
    from events e where e.agent is not null group by e.agent
  ),
  sent as (
    select a.agent_id, count(*)::integer as submitted,
      count(*) filter (where exists (
        select 1 from public.report_returns rr where rr.report_id = r.id))::integer as returned
    from public.assignments a
    join public.reports r on r.assignment_id = a.id
    where r.submitted_at is not null and a.agent_id is not null
    group by a.agent_id
  )
  select g.id, g.full_name, g.city_id, g.curator_id,
    -- Визиты — все принятые отчёты, и с максимумом 0 тоже: процента у них нет, а визит был.
    (select count(*)::integer from public.assignments a
      join public.reports r on r.assignment_id = a.id
      where a.agent_id = g.id and a.status = 'approved'),
    coalesce(t.overdue, 0), coalesce(t.declined, 0),
    coalesce(s.submitted, 0), coalesce(s.returned, 0),
    (select avg(x.pct) from rep x where x.agent_id = g.id),
    coalesce(v.compared, 0), v.bias,
    case when coalesce(v.compared, 0) >= min_visits and v.bias >= gap then 'generous'
         when coalesce(v.compared, 0) >= min_visits and v.bias <= -gap then 'strict' end
  from agents g
  left join tasks t on t.agent_id = g.id
  left join sent s on s.agent_id = g.id
  left join dev v on v.agent_id = g.id
  order by g.full_name;
end $$;

revoke execute on function public.analytics_agents(integer, numeric) from public, anon;
grant execute on function public.analytics_agents(integer, numeric) to authenticated;

-- ─── Ответы для выгрузки ────────────────────────────────────────────────────

-- Ответы принятых отчётов периода с учётом фильтров: те же правила, что у показателей
-- (только показанные вопросы, «Неприменимо» по правилу вопроса). Строка — ответ.
create function public.analytics_export_answers(
  period uuid,
  city uuid default null,
  brand uuid default null
) returns table (
  visited_at timestamptz,
  city_name text,
  brand_name text,
  address text,
  section_title text,
  category_code text,
  question_text text,
  points integer,
  maximum integer,
  percent numeric,
  note text
)
language sql stable security definer set search_path = '' as $$
  select coalesce(r.visit_started_at, r.submitted_at), c.name, b.name, l.address,
    x.section_title, cat.code, x.question_text, x.points, x.maximum, x.percent, x.note
  from public.analytics_answers(array[period], city, brand) x
  join public.reports r on r.id = x.report_id
  join public.locations l on l.id = x.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  join public.questions q on q.id = x.question_id
  join public.sections s on s.id = q.section_id
  left join public.categories cat on cat.id = x.category_id
  order by c.name, b.name, l.address, coalesce(r.visit_started_at, r.submitted_at), s.position,
    q.position
$$;

revoke execute on function public.analytics_export_answers(uuid, uuid, uuid) from public, anon;
grant execute on function public.analytics_export_answers(uuid, uuid, uuid) to authenticated;
