-- Фото визита вместо фото к вопросу. Правила — в docs/SPEC.md, разделы 6.3 и 6.4.
--
-- Опросник только напоминает, где нужно фото: «Никогда», «При низком балле», «Всегда».
-- Агент загружает фото на шаге «Чек и отзыв», без выбора вопроса, не больше 15 на отчёт.
-- Старые фото с вопросом остаются: триггер photos_check_question по-прежнему проверяет,
-- что такой вопрос из версии отчёта.

-- «Желательно» стало «При низком балле». Данные не пересчитываются: у опубликованных
-- версий правило просто начинает значить новое.
alter type public.photo_rule rename value 'optional' to 'low_score';

-- Не больше 15 фото на отчёт. Повтор отправки после обрыва (upsert по тому же id)
-- проходит и на лимите: строка уже есть, вставки не будет.
create function public.photos_check_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.photos where id = new.id) then
    return new;
  end if;
  -- Триггер срабатывает раньше RLS. Тот, кто не может править отчёт, не должен узнать,
  -- сколько в нём фото, и не должен блокировать чужую строку: решает политика photos_insert.
  -- Без пользователя (сервисный ключ, SQL-редактор) лимит проверяется всегда.
  if (select auth.uid()) is not null
     and not public.agent_can_edit(public.report_assignment(new.report_id)) then
    return new;
  end if;
  -- Две вставки одновременно не обойдут лимит: ждут друг друга на строке отчёта.
  perform 1 from public.reports where id = new.report_id for update;
  if (select count(*) from public.photos where report_id = new.report_id) >= 15 then
    -- hint photo_limit: по нему приложение отличает лимит от других отказов (тот же 23514
    -- у photos_check_question).
    raise exception 'К отчёту можно приложить не больше 15 фото'
      using errcode = '23514', hint = 'photo_limit';
  end if;
  return new;
end $$;
revoke execute on function public.photos_check_limit() from public, anon, authenticated;

create trigger photos_check_limit before insert on public.photos
for each row execute function public.photos_check_limit();

comment on column public.photos.question_id is
  'Вопрос, к которому агент приложил фото в старом опроснике. У фото визита — null.';

-- ─── Где видны фото визита ───────────────────────────────────────────────────

-- Карточка локации: фото визита — отдельная запись визита (вопроса и примечания нет).
-- Тело — из 20261223134819_location_card.sql, добавлена последняя ветка note.
create or replace function public.analytics_location(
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
    union all
    -- Фото визита без вопроса: без вопроса и без примечания, после вопросов визита.
    select r.assignment_id, r.visited_at, r.waiter_name, null::uuid, null::text, null::text,
      null::text,
      (select jsonb_agg(jsonb_build_object('id', ph.id, 'question_id', null,
          'storage_path', ph.storage_path) order by ph.created_at)
        from public.photos ph where ph.report_id = r.report_id and ph.question_id is null),
      2147483647, 2147483647
    from rep r
    where exists (select 1 from public.photos ph
      where ph.report_id = r.report_id and ph.question_id is null)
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

-- Отчёт заведению: фото визита — запись «задание:photos»; её и каждое фото можно скрыть.
-- Тело — из 20261224071952_city_admin_access.sql, добавлена последняя ветка note.
create or replace function public.venue_report_live(report uuid) returns jsonb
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
      public.network_reports(array(select id from per), l.brand_id) r
  ),
  network as (
    select avg(r.percent) as percent from public.network_reports(array(select id from per)) r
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
    union all
    -- Фото визита без вопроса: одна запись на визит, без вопроса и примечания.
    select r.assignment_id::text || ':photos', r.visit_started_at, r.submitted_at, null, null,
      null,
      (select jsonb_agg(jsonb_build_object('id', ph.id,
          'hidden', ph.id = any (v.hidden_photos)) order by ph.created_at)
        from public.photos ph where ph.report_id = r.report_id and ph.question_id is null),
      2147483647, 2147483647
    from v, rep r
    where exists (select 1 from public.photos ph
      where ph.report_id = r.report_id and ph.question_id is null)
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

revoke execute on function public.venue_report_live(uuid) from public, anon, authenticated;
