-- Карточка локации (#33). Правила — в docs/SPEC.md, раздел 8.
--
-- Тренд, место в сети, категории и худшие вопросы карточка берёт из функций #31
-- (analytics_trend, analytics_locations, analytics_questions с фильтром по локации).
-- Здесь — то, чего там нет: разделы, отчёты, примечания и фото агентов, официанты.

-- Всё о локации за последние size периодов до данного включительно (окно тренда):
--   location  — бренд, адрес, город, опросник последнего отчёта;
--   sections  — средний процент по разделам за выбранный период (разделы сопоставлены по названию);
--   reports   — принятые отчёты окна, новые сверху: ссылка на исходный отчёт;
--   notes     — примечания и фото агентов с датой визита и официантом, новые сверху;
--   waiters   — официанты из отчётов окна: сколько визитов и средний процент.
-- Граница доступа та же, что у остальной аналитики: куратор видит только свои задания.
-- null, если в окне у локации нет принятых отчётов.
create function public.analytics_location(
  location uuid,
  period uuid,
  size integer default 6
) returns jsonb
language sql stable security definer set search_path = '' as $$
  with recursive span as (
    -- Не дальше size половин месяца по датам, даже если промежуточных периодов нет.
    select p.id from public.periods p, public.periods cur
    where cur.id = period and p.starts_on <= cur.starts_on
      -- Номер половины месяца: год × 24 + месяц × 2 + вторая половина.
      and extract(year from p.starts_on) * 24 + extract(month from p.starts_on) * 2
          + (extract(day from p.starts_on) > 15)::int
        > extract(year from cur.starts_on) * 24 + extract(month from cur.starts_on) * 2
          + (extract(day from cur.starts_on) > 15)::int - greatest(1, least(size, 24))
    order by p.starts_on desc
    limit greatest(1, least(size, 24))
  ),
  rep as (
    select r.*, nullif(btrim(x.waiter_name), '') as waiter_name,
      coalesce(x.visit_started_at, x.submitted_at) as visited_at, x.review,
      p.starts_on, p.ends_on
    from public.analytics_reports(array(select id from span)) r
    join public.reports x on x.id = r.report_id
    join public.periods p on p.id = r.period_id
    where r.location_id = location
  ),
  sec as (
    select s.title, min(s.position) as position, avg((e.value ->> 'percent')::numeric) as percent,
      count(*)::integer as reports
    from rep r, jsonb_each(coalesce(r.details -> 'bySection', '{}')) e
    join public.sections s on s.id::text = e.key
    where r.period_id = period and e.value ->> 'percent' is not null
    group by s.title
  ),
  shown (report_id, question_id) as (
    -- Только показанные вопросы, как в analytics_answers: у скрытого условием вопроса
    -- может остаться примечание или фото, но в сданном отчёте его нет.
    select r.report_id, q.id
    from rep r join public.questions q on q.version_id = r.version_id
    where q.show_if_option_ids is null
    union
    select s.report_id, c.id
    from shown s
    join public.questions c on c.show_if_question_id = s.question_id
    join public.answers x on x.report_id = s.report_id and x.question_id = s.question_id
    where x.option_id = any (c.show_if_option_ids)
  ),
  note as (
    -- Примечание к вопросу и фото к нему — одна запись; фото без примечания — тоже.
    select r.assignment_id, r.visited_at, r.waiter_name, q.id as question_id, q.text as question,
      sn.title as section, x.note,
      coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'question_id', ph.question_id,
          'storage_path', ph.storage_path) order by ph.created_at)
        from public.photos ph where ph.report_id = r.report_id and ph.question_id = q.id), '[]')
        as photos,
      sn.position as section_position, q.position as question_position
    from rep r
    join shown sh on sh.report_id = r.report_id
    join public.questions q on q.id = sh.question_id
    join public.sections sn on sn.id = q.section_id
    left join public.answers x on x.report_id = r.report_id and x.question_id = q.id
    where nullif(btrim(x.note), '') is not null
       or exists (select 1 from public.photos ph where ph.report_id = r.report_id and ph.question_id = q.id)
    union all
    -- Общий отзыв агента о визите.
    select r.assignment_id, r.visited_at, r.waiter_name, null::uuid, null::text, null::text,
      r.review, '[]'::jsonb, -1, -1
    from rep r where nullif(btrim(r.review), '') is not null
  ),
  waiter as (
    select min(r.waiter_name) as name, count(*)::integer as visits, avg(r.percent) as percent
    from rep r where r.waiter_name is not null
    group by lower(r.waiter_name)
  ),
  head as (
    select b.name as brand_name, l.address, c.name as city_name,
      (select qn.name || ' v' || v.number from rep r
        join public.questionnaire_versions v on v.id = r.version_id
        join public.questionnaires qn on qn.id = v.questionnaire_id
        order by r.starts_on desc, r.visited_at desc nulls last limit 1) as questionnaire
    from public.locations l
    join public.brands b on b.id = l.brand_id
    join public.cities c on c.id = l.city_id
    where l.id = location
  )
  select case when exists (select 1 from rep) then jsonb_build_object(
    'location', (select to_jsonb(h) from head h),
    'sections', coalesce((select jsonb_agg(jsonb_build_object('title', s.title,
        'percent', s.percent, 'reports', s.reports) order by s.position, s.title) from sec s), '[]'),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('assignment_id', r.assignment_id,
        'period_id', r.period_id, 'starts_on', r.starts_on, 'ends_on', r.ends_on,
        'visited_at', r.visited_at, 'percent', r.percent, 'waiter_name', r.waiter_name)
        order by r.starts_on desc, r.visited_at desc nulls last) from rep r), '[]'),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('assignment_id', n.assignment_id,
        'visited_at', n.visited_at, 'waiter_name', n.waiter_name, 'question_id', n.question_id,
        'question', n.question, 'section', n.section, 'note', nullif(btrim(n.note), ''),
        'photos', n.photos)
        order by n.visited_at desc nulls last, n.assignment_id, n.section_position,
          n.question_position) from note n), '[]'),
    'waiters', coalesce((select jsonb_agg(jsonb_build_object('name', w.name, 'visits', w.visits,
        'percent', w.percent) order by w.visits desc, w.name) from waiter w), '[]')
  ) end
$$;

revoke execute on function public.analytics_location(uuid, uuid, integer) from public, anon;
grant execute on function public.analytics_location(uuid, uuid, integer) to authenticated;

-- ─── Исходный отчёт из карточки ─────────────────────────────────────────────

-- Список «Приняты» по-прежнему за два месяца, но конкретный принятый отчёт (task задан)
-- админ открывает за любой срок: на него ведёт карточка локации.
create or replace function public.review_queue(task uuid default null) returns table (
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
  updated_at timestamptz,
  curator_approved_at timestamptz,
  admin_returned boolean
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
    a.return_comment, a.updated_at,
    (select max(l.created_at) from public.audit_log l
      where l.entity = 'assignment' and l.entity_id = a.id and l.action = 'status_changed'
        and l.to_value = 'admin_review'),
    coalesce((select l.from_value = 'admin_review' and l.to_value = 'curator_review'
      from public.audit_log l
      where l.entity = 'assignment' and l.entity_id = a.id and l.action = 'status_changed'
      order by l.created_at desc, l.id desc limit 1), false)
  from public.assignments a
  join public.periods p on p.id = a.period_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  join public.reports rep on rep.assignment_id = a.id
  left join public.profiles ag on ag.id = a.agent_id
  left join public.profiles cu on cu.id = a.curator_id
  where (a.status in ('curator_review', 'admin_review', 'returned')
         or (admin and a.status = 'approved'
             and (task is not null
                  or p.ends_on >= (now() at time zone 'Asia/Bishkek')::date - 62)))
    and (task is null or a.id = task)
    and (admin or a.curator_id = auth.uid())
  order by rep.submitted_at desc nulls last;
end $$;
