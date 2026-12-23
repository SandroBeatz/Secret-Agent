-- Ежемесячные отчёты заведениям (#37). Правила — docs/SPEC.md, раздел 9.
--
-- Отчёт по локации за месяц объединяет принятые отчёты обоих периодов месяца; админ может
-- оставить один период. Пока отчёт не отправлен, данные считаются заново при каждом открытии.
-- При отправке они замораживаются в snapshot: отправленный отчёт остаётся таким, каким ушёл.
-- Имени агента в отчёте нет нигде.

create table public.venue_reports (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations (id) on delete restrict,
  -- Первое число месяца.
  month date not null check (extract(day from month) = 1),
  -- Какие периоды месяца входят. Пусто — все периоды месяца.
  period_ids uuid[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'ready', 'sent')),
  -- Что админ убрал из отчёта: ключи примечаний «задание:вопрос» («задание:review» — отзыв)
  -- и id фото.
  hidden_notes text[] not null default '{}',
  hidden_photos uuid[] not null default '{}',
  -- Резюме и рекомендации (#39 будет предлагать их через ИИ). reviewed — админ проверил текст.
  summary text,
  recommendations text,
  reviewed boolean not null default false,
  -- Показать время визитов (по умолчанию скрыто, SPEC 9).
  show_time boolean not null default false,
  -- Кому отправить: берётся из локации, можно изменить.
  manager_email text,
  snapshot jsonb,
  sent_at timestamptz,
  sent_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, month),
  -- Готовым и отправленным отчёт становится только после проверки текста админом.
  constraint venue_reports_reviewed check (status = 'draft' or reviewed),
  -- Отправлять есть куда: у готового отчёта адрес обязателен.
  constraint venue_reports_email check (
    (manager_email is null or manager_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
    and (status = 'draft' or manager_email is not null)),
  constraint venue_reports_sent check ((status = 'sent') = (snapshot is not null and sent_at is not null))
);

create trigger venue_reports_updated_at before update on public.venue_reports
for each row execute function public.set_updated_at();

-- Отправленный отчёт не меняется.
create function public.venue_reports_freeze() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'sent' then
    raise exception 'Отправленный отчёт не меняется' using errcode = '23514';
  end if;
  if new.location_id <> old.location_id or new.month <> old.month then
    raise exception 'Отчёт нельзя перенести на другую локацию или месяц' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger venue_reports_freeze before update on public.venue_reports
for each row execute function public.venue_reports_freeze();

alter table public.venue_reports enable row level security;
revoke all on public.venue_reports from anon, authenticated;
grant select on public.venue_reports to authenticated;
grant update (period_ids, status, hidden_notes, hidden_photos, summary, recommendations, reviewed,
  show_time, manager_email) on public.venue_reports to authenticated;

create policy venue_reports_admin on public.venue_reports for all to authenticated
using (public.has_permission('venue_reports.manage'))
with check (public.has_permission('venue_reports.manage') and status <> 'sent');

-- ─── Месяц ──────────────────────────────────────────────────────────────────

-- Периоды месяца.
create function public.month_periods(month date) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.id order by p.starts_on), '{}') from public.periods p
  where date_trunc('month', p.starts_on)::date = month
$$;

-- Месяцы, за которые есть задания: новые сверху.
create function public.venue_months() returns table (month date, periods integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  return query
  select date_trunc('month', p.starts_on)::date, count(*)::integer
  from public.periods p
  where p.starts_on <= (now() at time zone 'Asia/Bishkek')::date
  group by 1 order by 1 desc;
end $$;

-- Список за месяц: каждая локация с заданиями в месяце.
--   visits / planned — принятые визиты из всех заданий месяца (кроме отменённых);
--   percent          — средний процент принятых отчётов;
--   state            — waiting (ждёт визитов: есть незавершённые задания или ни одного
--                      принятого), draft, ready, sent.
create function public.venue_month(month date) returns table (
  location_id uuid,
  brand_name text,
  address text,
  city_name text,
  visits integer,
  planned integer,
  percent numeric,
  report_id uuid,
  state text,
  reviewed boolean,
  manager_email text,
  sent_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  return query
  with tasks as (
    select a.location_id,
      count(*) filter (where a.status = 'approved')::integer as visits,
      count(*)::integer as planned,
      count(*) filter (where a.status not in ('approved', 'declined', 'overdue'))::integer as open
    from public.assignments a
    where a.period_id = any (public.month_periods(venue_month.month)) and a.status <> 'cancelled'
    group by a.location_id
  ),
  scores as (
    select r.location_id, avg(r.percent) as percent
    from public.analytics_reports(public.month_periods(venue_month.month)) r group by r.location_id
  )
  select l.id, b.name, l.address, c.name, t.visits, t.planned, s.percent, v.id,
    case when v.status is not null and v.status <> 'draft' then v.status
         when t.open > 0 or t.visits = 0 then 'waiting'
         else 'draft' end,
    coalesce(v.reviewed, false),
    coalesce(v.manager_email, l.manager_email), v.sent_at
  from tasks t
  join public.locations l on l.id = t.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  left join scores s on s.location_id = l.id
  left join public.venue_reports v on v.location_id = l.id and v.month = venue_month.month
  order by c.name, b.name, l.address;
end $$;

-- Сформировать черновики: для одной локации или для всех, где визиты месяца завершены.
-- Возвращает, сколько отчётов создано.
create function public.venue_reports_generate(month date, location uuid default null)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  created integer;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  insert into public.venue_reports (location_id, month, manager_email)
  select m.location_id, venue_reports_generate.month,
    -- Неверный адрес из справочника не переносим: админ впишет верный.
    case when m.manager_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then m.manager_email end
  from public.venue_month(venue_reports_generate.month) m
  where m.report_id is null and m.visits > 0
    and (location is null and m.state = 'draft' or m.location_id = location)
  on conflict on constraint venue_reports_location_id_month_key do nothing;
  get diagnostics created = row_count;
  return created;
end $$;

-- ─── Данные отчёта ──────────────────────────────────────────────────────────

-- Данные отчёта сейчас. Без имени агента. hidden — что админ убрал (в PDF не идёт).
create function public.venue_report_live(report uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with recursive v as (
    select * from public.venue_reports where id = report
  ),
  per as (
    -- Выбранные периоды месяца; пусто — все.
    select p.id, p.starts_on, p.ends_on from public.periods p, v
    where p.id = any (public.month_periods(v.month))
      and (cardinality(v.period_ids) = 0 or p.id = any (v.period_ids))
  ),
  rep as (
    select r.*, x.visit_started_at, x.visit_ended_at, x.submitted_at, x.review, x.waiter_name,
      p.starts_on, p.ends_on
    from v, public.analytics_reports(array(select id from per)) r
    join public.reports x on x.id = r.report_id
    join public.periods p on p.id = r.period_id
    where r.location_id = v.location_id
  ),
  prev as (
    select avg(r.percent) as percent from v,
      public.analytics_reports(public.month_periods((v.month - interval '1 month')::date)) r
    where r.location_id = v.location_id
  ),
  brand as (
    select avg(r.percent) as percent from v
    join public.locations l on l.id = v.location_id,
      public.analytics_reports(array(select id from per), null, l.brand_id) r
  ),
  network as (
    select avg(r.percent) as percent from public.analytics_reports(array(select id from per)) r
  ),
  cats as (
    select c.id, c.code, c.name, avg((e.value ->> 'percent')::numeric) as percent
    from rep r, jsonb_each(coalesce(r.details -> 'byCategory', '{}')) e
    join public.categories c on c.id::text = e.key
    where e.value ->> 'percent' is not null
    group by c.id, c.code, c.name
  ),
  ans as (
    select x.lineage_id, x.question_text, x.percent, x.points, x.maximum, x.report_id
    from v, public.analytics_answers(array(select id from per), null, null, v.location_id) x
    where x.percent is not null
  ),
  qs as (
    select distinct on (a.lineage_id) a.lineage_id, a.question_text,
      avg(a.percent) over (partition by a.lineage_id) as percent
    from ans a order by a.lineage_id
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
  ),
  note as (
    select r.assignment_id::text || ':' || q.id::text as key, r.visit_started_at,
      r.submitted_at, q.text as question, sn.title as section, nullif(btrim(x.note), '') as note,
      -- Только id фото: в пути хранилища есть id агента, его в отчёт не отдаём.
      coalesce((select jsonb_agg(jsonb_build_object('id', ph.id,
          'hidden', ph.id = any (v.hidden_photos)) order by ph.created_at)
        from public.photos ph where ph.report_id = r.report_id and ph.question_id = q.id), '[]')
        as photos,
      sn.position as sp, q.position as qp
    from v, rep r
    join shown sh on sh.report_id = r.report_id
    join public.questions q on q.id = sh.question_id
    join public.sections sn on sn.id = q.section_id
    left join public.answers x on x.report_id = r.report_id and x.question_id = q.id
    where nullif(btrim(x.note), '') is not null
       or exists (select 1 from public.photos ph where ph.report_id = r.report_id and ph.question_id = q.id)
    union all
    select r.assignment_id::text || ':review', r.visit_started_at, r.submitted_at, null, null,
      btrim(r.review), '[]'::jsonb, -1, -1
    from rep r where nullif(btrim(r.review), '') is not null
  )
  select jsonb_build_object(
    'id', v.id,
    'month', v.month,
    'status', v.status,
    'location', (select jsonb_build_object('id', l.id, 'brand_name', b.name, 'address', l.address,
        'city_name', c.name)
      from public.locations l join public.brands b on b.id = l.brand_id
      join public.cities c on c.id = l.city_id where l.id = v.location_id),
    'periods', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'starts_on', p.starts_on,
        'ends_on', p.ends_on, 'selected', cardinality(v.period_ids) = 0 or p.id = any (v.period_ids))
        order by p.starts_on), '[]')
      from public.periods p where p.id = any (public.month_periods(v.month))),
    'percent', (select avg(r.percent) from rep r),
    'reports', (select count(*) from rep),
    'previous', (select percent from prev),
    'brand', (select percent from brand),
    'network', (select percent from network),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code,
        'name', c.name, 'percent', c.percent) order by c.code) from cats c), '[]'),
    'visits', coalesce((select jsonb_agg(jsonb_build_object(
        'assignment_id', r.assignment_id, 'starts_on', r.starts_on, 'ends_on', r.ends_on,
        'started_at', coalesce(r.visit_started_at, r.submitted_at), 'ended_at', r.visit_ended_at,
        'percent', r.percent) order by coalesce(r.visit_started_at, r.submitted_at)) from rep r), '[]'),
    'strengths', coalesce((select jsonb_agg(jsonb_build_object('text', q.question_text,
        'percent', q.percent) order by q.percent desc, q.question_text)
      from (select * from qs where percent >= 100 order by question_text limit 5) q), '[]'),
    'weaknesses', coalesce((select jsonb_agg(jsonb_build_object('text', q.question_text,
        'percent', q.percent) order by q.percent, q.question_text)
      from (select * from qs where percent < 100 order by percent, question_text limit 5) q), '[]'),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('key', n.key,
        'visited_at', coalesce(n.visit_started_at, n.submitted_at), 'question', n.question,
        'section', n.section, 'note', n.note, 'photos', n.photos,
        'hidden', n.key = any (v.hidden_notes))
        order by coalesce(n.visit_started_at, n.submitted_at), n.sp, n.qp) from note n), '[]'),
    'summary', v.summary,
    'recommendations', v.recommendations,
    'reviewed', v.reviewed,
    'show_time', v.show_time,
    -- Всё скрытое, и из невыбранных периодов тоже: клиент переключает по этим спискам.
    'hidden_notes', to_jsonb(v.hidden_notes),
    'hidden_photos', to_jsonb(v.hidden_photos),
    'manager_email', coalesce(v.manager_email, (select manager_email from public.locations
      where id = v.location_id)),
    'sent_at', v.sent_at
  )
  from v
$$;

-- Отчёт для экрана: отправленный — как ушёл, остальные — как сейчас.
create function public.venue_report(report uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  row public.venue_reports;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  select * into row from public.venue_reports where id = report;
  if not found then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
  end if;
  if row.status = 'sent' then
    return row.snapshot;
  end if;
  return public.venue_report_live(report);
end $$;

-- Отметить отправленным: данные замораживаются, скрытое в снимок не попадает.
-- Письмо управляющему отправит #40; до него админ отправляет PDF сам.
create function public.venue_report_mark_sent(report uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  row public.venue_reports;
  data jsonb;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  select * into row from public.venue_reports where id = report for update;
  if not found then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
  end if;
  if row.status = 'sent' then
    return row.snapshot;
  end if;
  if row.status <> 'ready' then
    raise exception 'Отправить можно только готовый отчёт' using errcode = '23514';
  end if;
  data := public.venue_report_live(report);
  data := (data - 'hidden_notes' - 'hidden_photos')
    || jsonb_build_object('status', 'sent', 'sent_at', now(),
      'notes', coalesce((
        select jsonb_agg(n.value || jsonb_build_object('photos', coalesce((
            select jsonb_agg(ph.value) from jsonb_array_elements(n.value -> 'photos') ph
            where not (ph.value ->> 'hidden')::boolean), '[]')))
        from jsonb_array_elements(data -> 'notes') n
        where not (n.value ->> 'hidden')::boolean), '[]'));
  update public.venue_reports set status = 'sent', snapshot = data, sent_at = now(),
    sent_by = auth.uid()
  where id = report;
  perform public.audit_write('venue_report', report, 'sent', null, row.manager_email);
  return data;
end $$;

-- ─── Месяц готов к отчётам ──────────────────────────────────────────────────

-- Месяц готов к отчётам: все периоды месяца закончились и все задания закрыты (принято,
-- просрочено, отказ, отмена). Тогда — одно уведомление каждому админу.
create function public.venue_month_check(month date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  month_ids uuid[] := public.month_periods(month);
begin
  if cardinality(month_ids) = 0
     or exists (select 1 from public.periods p where p.id = any (month_ids)
                  and p.ends_on >= (now() at time zone 'Asia/Bishkek')::date)
     or (select max(ends_on) from public.periods where id = any (month_ids))
          < (month + interval '1 month - 1 day')::date
     or exists (select 1 from public.assignments a where a.period_id = any (month_ids)
                  and a.status not in ('approved', 'declined', 'overdue', 'cancelled')) then
    return;
  end if;
  perform public.notify(p.id, 'venue_month_ready', jsonb_build_object('month', month),
    'venue_month_ready:' || month)
  from public.profiles p
  where p.role = 'admin' and p.status = 'active';
end $$;

-- Закрыто задание — может быть, это было последнее в месяце.
create function public.venue_month_ready() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('approved', 'declined', 'overdue', 'cancelled')
     and new.status is distinct from old.status then
    perform public.venue_month_check(
      (select date_trunc('month', p.starts_on)::date from public.periods p where p.id = new.period_id));
  end if;
  return null;
end $$;

create trigger assignments_venue_month_ready after update of status on public.assignments
for each row execute function public.venue_month_ready();

-- Всё закрыли раньше конца месяца — триггер тогда промолчал. Раз в сутки проверяем прошлый месяц.
create function public.venue_months_due() returns void
language sql security definer set search_path = '' as $$
  select public.venue_month_check(
    (date_trunc('month', (now() at time zone 'Asia/Bishkek')::date) - interval '1 month')::date)
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('venue-months-due', '15 0 * * *', 'select public.venue_months_due()');
  end if;
end $$;

revoke execute on function public.venue_month_check(date), public.venue_months_due()
  from public, anon, authenticated;
revoke execute on function public.month_periods(date), public.venue_months(), public.venue_month(date),
  public.venue_reports_generate(date, uuid), public.venue_report_live(uuid),
  public.venue_report(uuid), public.venue_report_mark_sent(uuid) from public, anon;
revoke execute on function public.venue_report_live(uuid) from authenticated;
grant execute on function public.venue_months(), public.venue_month(date),
  public.venue_reports_generate(date, uuid), public.venue_report(uuid),
  public.venue_report_mark_sent(uuid) to authenticated;
