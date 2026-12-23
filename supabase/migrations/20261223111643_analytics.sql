-- Расчёт показателей для аналитики (#31). Правила — в docs/SPEC.md, раздел 8.
--
-- Основа сравнения — процент от максимума: опросники у брендов разные. В расчёт входят
-- только принятые админом отчёты (задание в статусе approved). Админ видит всю сеть,
-- куратор — только свои задания.

-- ─── Один вопрос в разных версиях опросника ─────────────────────────────────

-- lineage_id общий у вопроса и его копий в следующих версиях (и в копии опросника для
-- другого бренда): так вопрос сопоставляется между версиями. Новый вопрос начинает свою линию.
alter table public.questions add column lineage_id uuid;

-- Уже созданные версии копировались без линии. Восстанавливаем её по цепочке соседних версий
-- одного опросника: вопрос продолжает линию вопроса прошлой версии с тем же разделом, текстом
-- и категорией, если совпадение однозначно в обе стороны. Иначе вопрос начинает свою линию.
alter table public.questions disable trigger questions_guard;
update public.questions set lineage_id = id;
do $$
declare
  v record;
begin
  for v in
    select cur.id, (select p.id from public.questionnaire_versions p
                    where p.questionnaire_id = cur.questionnaire_id and p.number < cur.number
                    order by p.number desc limit 1) as prev_id
    from public.questionnaire_versions cur
    order by cur.questionnaire_id, cur.number
  loop
    continue when v.prev_id is null;
    with keyed as (
      select q.id, q.version_id, q.lineage_id, s.title, q.text, q.category_id,
        count(*) over (partition by q.version_id, s.title, q.text, q.category_id) as same
      from public.questions q join public.sections s on s.id = q.section_id
      where q.version_id in (v.id, v.prev_id)
    )
    update public.questions t set lineage_id = p.lineage_id
    from keyed n join keyed p on p.version_id = v.prev_id and p.title = n.title
      and p.text = n.text and p.category_id = n.category_id
    where n.version_id = v.id and n.same = 1 and p.same = 1 and t.id = n.id;
  end loop;
end $$;
alter table public.questions enable trigger questions_guard;

alter table public.questions alter column lineage_id set not null;
create index questions_lineage_idx on public.questions (lineage_id);

create function public.questions_lineage() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.lineage_id := coalesce(new.lineage_id, new.id);
  elsif new.lineage_id is distinct from old.lineage_id then
    raise exception 'Линию вопроса изменить нельзя' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger questions_lineage before insert or update of lineage_id on public.questions
for each row execute function public.questions_lineage();

-- Копия версии сохраняет линию вопросов.
create or replace function public.copy_version_content(source uuid, target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  section_map jsonb;
  question_map jsonb;
  option_map jsonb;
begin
  select coalesce(jsonb_object_agg(id, gen_random_uuid()), '{}') into section_map
  from public.sections where version_id = source;
  select coalesce(jsonb_object_agg(id, gen_random_uuid()), '{}') into question_map
  from public.questions where version_id = source;
  select coalesce(jsonb_object_agg(o.id, gen_random_uuid()), '{}') into option_map
  from public.question_options o join public.questions q on q.id = o.question_id
  where q.version_id = source;

  insert into public.sections (id, version_id, title, position)
  select (section_map ->> id::text)::uuid, target, title, position
  from public.sections where version_id = source;

  insert into public.questions (id, version_id, section_id, category_id, text, hints,
    not_applicable, photo, note_required_below, position, lineage_id)
  select (question_map ->> id::text)::uuid, target, (section_map ->> section_id::text)::uuid,
    category_id, text, hints, not_applicable, photo, note_required_below, position, lineage_id
  from public.questions where version_id = source;

  insert into public.question_options (id, question_id, points, label, position)
  select (option_map ->> o.id::text)::uuid, (question_map ->> o.question_id::text)::uuid,
    o.points, o.label, o.position
  from public.question_options o join public.questions q on q.id = o.question_id
  where q.version_id = source;

  update public.questions t
  set show_if_question_id = (question_map ->> s.show_if_question_id::text)::uuid,
      show_if_option_ids = array(
        select (option_map ->> c.option_id::text)::uuid
        from unnest(s.show_if_option_ids) with ordinality as c (option_id, n)
        where option_map ? c.option_id::text
        order by c.n)
  from public.questions s
  where s.version_id = source and s.show_if_option_ids is not null
    and t.id = (question_map ->> s.id::text)::uuid;
end $$;

-- ─── Граница доступа и периоды ──────────────────────────────────────────────

-- null — вся сеть (админ). Куратору — его id: он видит только свои задания (локации, которые
-- за ним в периоде, и своих агентов), как и в RLS. Остальным — отказ.
create function public.analytics_scope() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.has_permission('analytics.view_all') then
    return null;
  end if;
  if public.has_permission('analytics.view_own') then
    return auth.uid();
  end if;
  raise exception 'Нет права смотреть аналитику' using errcode = '42501';
end $$;

-- Предыдущая половина месяца. null, если такого периода нет.
create function public.previous_period(period uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.periods p
  where p.ends_on = (select starts_on - 1 from public.periods where id = period)
$$;

-- ─── Принятые отчёты ─────────────────────────────────────────────────────────

-- Отчёты, которые входят в аналитику: принятые админом, в границе доступа и фильтрах.
-- percent — от 0 до 100 без округления; null, если максимум отчёта 0.
create function public.analytics_reports(
  periods uuid[],
  city uuid default null,
  brand uuid default null
) returns table (
  report_id uuid,
  assignment_id uuid,
  period_id uuid,
  location_id uuid,
  city_id uuid,
  brand_id uuid,
  agent_id uuid,
  curator_id uuid,
  version_id uuid,
  points integer,
  maximum integer,
  percent numeric,
  details jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare
  scope uuid := public.analytics_scope();
begin
  return query
  select r.id, a.id, a.period_id, l.id, l.city_id, l.brand_id, a.agent_id, a.curator_id,
    r.questionnaire_version_id, r.score_points, r.score_max,
    case when r.score_max > 0
      then least(100, greatest(0, r.score_points * 100.0 / r.score_max)) end,
    coalesce(r.score_details, '{}'::jsonb)
  from public.assignments a
  join public.reports r on r.assignment_id = a.id
  join public.locations l on l.id = a.location_id
  where a.period_id = any (periods) and a.status = 'approved' and r.score_max is not null
    and (scope is null or a.curator_id = scope)
    and (analytics_reports.city is null or l.city_id = analytics_reports.city)
    and (analytics_reports.brand is null or l.brand_id = analytics_reports.brand);
end $$;

-- Результат каждого показанного вопроса в принятых отчётах, в процентах от его максимума.
-- Скрытые условием вопросы не входят. «Неприменимо» с правилом «ставить максимум» — 100%,
-- «исключать» — не входит. Вопрос с максимумом 0 (штраф) процента не имеет: percent null.
create function public.analytics_answers(
  periods uuid[],
  city uuid default null,
  brand uuid default null,
  location uuid default null
) returns table (
  report_id uuid,
  period_id uuid,
  location_id uuid,
  question_id uuid,
  lineage_id uuid,
  category_id uuid,
  section_title text,
  question_text text,
  points integer,
  maximum integer,
  percent numeric,
  note text
)
language sql stable security definer set search_path = '' as $$
  with recursive rep as (
    select r.report_id, r.period_id, r.location_id, r.version_id
    from public.analytics_reports(periods, city, brand) r
    where location is null or r.location_id = location
  ),
  shown (report_id, question_id) as (
    select r.report_id, q.id
    from rep r join public.questions q on q.version_id = r.version_id
    where q.show_if_option_ids is null
    union
    select s.report_id, c.id
    from shown s
    join public.questions c on c.show_if_question_id = s.question_id
    join public.answers x on x.report_id = s.report_id and x.question_id = s.question_id
    where x.option_id = any (c.show_if_option_ids)
  )
  select r.report_id, r.period_id, r.location_id, q.id, q.lineage_id, q.category_id, sec.title,
    q.text,
    case when x.not_applicable then m.top else o.points end,
    m.top,
    case when m.top <= 0 then null
         when x.not_applicable then 100::numeric
         else least(100, greatest(0, o.points * 100.0 / m.top)) end,
    x.note
  from shown s
  join rep r on r.report_id = s.report_id
  join public.questions q on q.id = s.question_id
  join public.sections sec on sec.id = q.section_id
  join public.answers x on x.report_id = s.report_id and x.question_id = s.question_id
  left join public.question_options o on o.id = x.option_id
  cross join lateral (
    select greatest(0, coalesce(max(qo.points), 0)) as top
    from public.question_options qo where qo.question_id = q.id
  ) m
  where x.option_id is not null or (x.not_applicable and q.not_applicable = 'max')
$$;

-- ─── Показатели ─────────────────────────────────────────────────────────────

-- Сводка периода со сравнением с прошлым: средний балл, визиты по статусам, выплаты,
-- средние по городам, брендам и категориям. «Проседает» — средний процент локации ниже 50.
create function public.analytics_overview(
  period uuid,
  city uuid default null,
  brand uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  scope uuid := public.analytics_scope();
  prev uuid;
  result jsonb;
begin
  if not exists (select 1 from public.periods where id = period) then
    raise exception 'Период не найден' using errcode = 'P0002';
  end if;
  prev := public.previous_period(period);

  with rep as materialized (
    select * from public.analytics_reports(array_remove(array[period, prev], null), city, brand)
  ),
  location_categories as (
    -- Средний процент категории в каждой локации за период: для «проседает в N локациях».
    select r.location_id, e.key::uuid as category_id, avg((e.value ->> 'percent')::numeric) as pct
    from rep r, jsonb_each(coalesce(r.details -> 'byCategory', '{}')) e
    where r.period_id = period and e.value ->> 'percent' is not null
    group by r.location_id, e.key
  )
  select jsonb_build_object(
    'period', period,
    'previousPeriod', prev,
    'score', (
      select jsonb_build_object(
        'percent', avg(r.percent) filter (where r.period_id = period),
        'points', avg(r.points) filter (where r.period_id = period and r.percent is not null),
        'maximum', avg(r.maximum) filter (where r.period_id = period and r.percent is not null),
        'reports', count(*) filter (where r.period_id = period),
        'previous', avg(r.percent) filter (where r.period_id = prev),
        'previousReports', count(*) filter (where r.period_id = prev))
      from rep r),
    'visits', (
      select jsonb_build_object(
        'total', count(*),
        'planned', count(*) filter (where a.status = 'planned'),
        'inWork', count(*) filter (where a.status in ('assigned', 'accepted', 'in_progress')),
        'submitted', count(*) filter (where a.status in ('curator_review', 'admin_review', 'approved')),
        'curatorReview', count(*) filter (where a.status = 'curator_review'),
        'adminReview', count(*) filter (where a.status = 'admin_review'),
        'approved', count(*) filter (where a.status = 'approved'),
        'returned', count(*) filter (where a.status = 'returned'),
        'declined', count(*) filter (where a.status = 'declined'),
        'overdue', count(*) filter (where a.status = 'overdue'))
      from public.assignments a
      join public.locations l on l.id = a.location_id
      where a.period_id = period and a.status <> 'cancelled'
        and (scope is null or a.curator_id = scope)
        and (analytics_overview.city is null or l.city_id = analytics_overview.city)
        and (analytics_overview.brand is null or l.brand_id = analytics_overview.brand)),
    'payouts', (
      select jsonb_build_object('pending', count(*), 'amount', coalesce(sum(p.amount), 0))
      from public.payouts p
      join public.assignments a on a.id = p.assignment_id
      join public.locations l on l.id = a.location_id
      where a.period_id = period and p.status = 'pending'
        and (scope is null or a.curator_id = scope)
        and (analytics_overview.city is null or l.city_id = analytics_overview.city)
        and (analytics_overview.brand is null or l.brand_id = analytics_overview.brand)),
    'cities', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'percent', g.percent,
          'reports', g.reports, 'previous', g.previous) order by c.name)
      from (
        select r.city_id,
          avg(r.percent) filter (where r.period_id = period) as percent,
          count(*) filter (where r.period_id = period) as reports,
          avg(r.percent) filter (where r.period_id = prev) as previous
        from rep r group by r.city_id) g
      join public.cities c on c.id = g.city_id), '[]'),
    'brands', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'percent', g.percent,
          'reports', g.reports, 'previous', g.previous) order by b.name)
      from (
        select r.brand_id,
          avg(r.percent) filter (where r.period_id = period) as percent,
          count(*) filter (where r.period_id = period) as reports,
          avg(r.percent) filter (where r.period_id = prev) as previous
        from rep r group by r.brand_id) g
      join public.brands b on b.id = g.brand_id), '[]'),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name,
          'percent', g.percent, 'reports', g.reports, 'previous', g.previous,
          'locations', g.locations, 'low', g.low) order by c.code)
      from (
        select v.category_id,
          avg(v.percent) filter (where v.period_id = period) as percent,
          count(v.percent) filter (where v.period_id = period) as reports,
          avg(v.percent) filter (where v.period_id = prev) as previous,
          (select count(*) from location_categories w where w.category_id = v.category_id) as locations,
          (select count(*) from location_categories w
           where w.category_id = v.category_id and w.pct < 50) as low
        from (
          select r.period_id, e.key::uuid as category_id, (e.value ->> 'percent')::numeric as percent
          from rep r, jsonb_each(coalesce(r.details -> 'byCategory', '{}')) e
        ) v
        group by v.category_id) g
      join public.categories c on c.id = g.category_id), '[]')
  ) into result;
  return result;
end $$;

-- Рейтинг локаций за период: средний процент, баллы, категории и прошлый период.
-- place — место среди локаций в выборке (одинаковый процент — одно место).
create function public.analytics_locations(
  period uuid,
  city uuid default null,
  brand uuid default null
) returns table (
  location_id uuid,
  brand_name text,
  address text,
  city_name text,
  percent numeric,
  points numeric,
  maximum numeric,
  reports integer,
  previous numeric,
  categories jsonb,
  place integer
)
language sql stable security definer set search_path = '' as $$
  with prev as (select public.previous_period(period) as id),
  rep as (
    select r.* from prev, public.analytics_reports(array_remove(array[period, prev.id], null), city, brand) r
  ),
  cur as (
    select r.location_id, avg(r.percent) as percent,
      avg(r.points) filter (where r.percent is not null) as points,
      avg(r.maximum) filter (where r.percent is not null) as maximum, count(*)::integer as reports
    from rep r where r.period_id = period group by r.location_id
  ),
  cats as (
    select e.location_id, jsonb_object_agg(e.key, e.pct) as categories
    from (
      select r.location_id, e.key, avg((e.value ->> 'percent')::numeric) as pct
      from rep r, jsonb_each(coalesce(r.details -> 'byCategory', '{}')) e
      where r.period_id = period
      group by r.location_id, e.key
    ) e
    group by e.location_id
  ),
  old as (
    select r.location_id, avg(r.percent) as previous
    from rep r, prev where r.period_id = prev.id group by r.location_id
  )
  select c.location_id, b.name, l.address, ct.name, c.percent, c.points, c.maximum, c.reports,
    o.previous, coalesce(k.categories, '{}'),
    (rank() over (order by c.percent desc nulls last))::integer
  from cur c
  join public.locations l on l.id = c.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities ct on ct.id = l.city_id
  left join cats k on k.location_id = c.location_id
  left join old o on o.location_id = c.location_id
  order by c.percent desc nulls last, b.name, l.address
$$;

-- Вопросы за период, от худшего среднего: сопоставлены по линии между версиями.
-- low_locations — в скольких локациях средний процент по вопросу ниже 50.
create function public.analytics_questions(
  period uuid,
  city uuid default null,
  brand uuid default null,
  location uuid default null
) returns table (
  lineage_id uuid,
  question_text text,
  category_id uuid,
  category_code text,
  section_title text,
  percent numeric,
  previous numeric,
  answers integer,
  locations integer,
  low_locations integer
)
language sql stable security definer set search_path = '' as $$
  with prev as (select public.previous_period(period) as id),
  ans as (
    select x.* from prev,
      public.analytics_answers(array_remove(array[period, prev.id], null), city, brand, location) x
    where x.percent is not null
  ),
  latest as (
    -- Текст, категория и раздел — из последней версии, где вопрос встретился в периоде.
    select distinct on (x.lineage_id) x.lineage_id, x.question_text, x.category_id, x.section_title
    from ans x
    join public.questions q on q.id = x.question_id
    join public.questionnaire_versions v on v.id = q.version_id
    where x.period_id = period
    order by x.lineage_id, v.published_at desc nulls last, q.id
  ),
  by_location as (
    select x.lineage_id, x.location_id, avg(x.percent) as pct
    from ans x where x.period_id = period group by x.lineage_id, x.location_id
  )
  select t.lineage_id, t.question_text, t.category_id, c.code, t.section_title,
    (select avg(x.percent) from ans x where x.lineage_id = t.lineage_id and x.period_id = period),
    (select avg(x.percent) from ans x, prev where x.lineage_id = t.lineage_id and x.period_id = prev.id),
    (select count(*)::integer from ans x where x.lineage_id = t.lineage_id and x.period_id = period),
    (select count(*)::integer from by_location b where b.lineage_id = t.lineage_id),
    (select count(*)::integer from by_location b where b.lineage_id = t.lineage_id and b.pct < 50)
  from latest t
  join public.categories c on c.id = t.category_id
  order by 6 asc, 8 desc, t.question_text
$$;

-- Динамика: средний процент за последние size периодов до данного включительно.
-- Период без принятых отчётов приходит с percent null и reports 0.
create function public.analytics_trend(
  period uuid,
  city uuid default null,
  brand uuid default null,
  location uuid default null,
  size integer default 6
) returns table (
  period_id uuid,
  starts_on date,
  ends_on date,
  percent numeric,
  reports integer
)
language sql stable security definer set search_path = '' as $$
  with span as (
    select p.id, p.starts_on, p.ends_on from public.periods p
    where p.starts_on <= (select starts_on from public.periods where id = period)
    order by p.starts_on desc
    limit greatest(1, least(size, 24))
  ),
  rep as (
    select r.* from public.analytics_reports(array(select id from span), city, brand) r
    where location is null or r.location_id = location
  )
  select s.id, s.starts_on, s.ends_on, avg(r.percent),
    count(r.report_id)::integer
  from span s left join rep r on r.period_id = s.id
  group by s.id, s.starts_on, s.ends_on
  order by s.starts_on
$$;

-- Периоды для фильтра аналитики: текущий и все прошедшие, новые сверху. reports — сколько
-- принятых отчётов с баллом входит в аналитику.
create function public.analytics_periods() returns table (
  id uuid,
  starts_on date,
  ends_on date,
  reports integer
)
language plpgsql security definer set search_path = '' as $$
declare
  scope uuid := public.analytics_scope();
  current_period public.periods := public.ensure_period((now() at time zone 'Asia/Bishkek')::date);
begin
  return query
  select p.id, p.starts_on, p.ends_on,
    (select count(*)::integer from public.assignments a
     join public.reports r on r.assignment_id = a.id
     where a.period_id = p.id and a.status = 'approved' and r.score_max is not null
       and (scope is null or a.curator_id = scope))
  from public.periods p
  where p.id = current_period.id or p.starts_on < current_period.starts_on
  order by p.starts_on desc;
end $$;

revoke execute on function
  public.questions_lineage(),
  public.analytics_scope(),
  public.previous_period(uuid)
from public, anon, authenticated;

revoke execute on function
  public.analytics_reports(uuid[], uuid, uuid),
  public.analytics_answers(uuid[], uuid, uuid, uuid),
  public.analytics_overview(uuid, uuid, uuid),
  public.analytics_locations(uuid, uuid, uuid),
  public.analytics_questions(uuid, uuid, uuid, uuid),
  public.analytics_trend(uuid, uuid, uuid, uuid, integer),
  public.analytics_periods()
from public, anon;
grant execute on function
  public.analytics_reports(uuid[], uuid, uuid),
  public.analytics_answers(uuid[], uuid, uuid, uuid),
  public.analytics_overview(uuid, uuid, uuid),
  public.analytics_locations(uuid, uuid, uuid),
  public.analytics_questions(uuid, uuid, uuid, uuid),
  public.analytics_trend(uuid, uuid, uuid, uuid, integer),
  public.analytics_periods()
to authenticated;
