-- План периода (#17).
--
-- Черновик плана видит только админ: это строки plan_items поверх значений по умолчанию
-- (все активные локации, куратор локации, требования из шаблона бренда). Задания
-- кураторы получают при отправке: send_plan создаёт и обновляет их по черновику.
-- План можно поправить и отправить снова — уходят только изменённые строки.

alter table public.periods add column plan_sent_at timestamptz;

-- Периоды пишут только функции ниже (дедлайн проверяется в set_period_deadline).
drop policy periods_insert on public.periods;
drop policy periods_update on public.periods;
revoke insert, update on public.periods from authenticated;

create table public.plan_items (
  period_id uuid not null references public.periods (id) on delete cascade,
  location_id uuid not null references public.locations (id) on delete cascade,
  included boolean not null,
  -- Куратор на этот период; null — ответственный куратор локации.
  curator_id uuid references public.profiles (id) on delete restrict,
  -- Требования к визиту, заданные админом; null — не менял: новому заданию шаблон бренда,
  -- у отправленного остаются его требования (с добавками куратора).
  requirements text[],
  -- Строка изменена после последней отправки: при отправке она перепишет задание.
  changed boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (period_id, location_id)
);

create index plan_items_curator_idx on public.plan_items (curator_id);

-- Любая запись админа помечает строку изменённой: экран пишет только то, что админ
-- поменял (в том числе вернул в план отменённое с прежними значениями). Снимает
-- пометку только send_plan.
create function public.plan_items_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or current_user = 'authenticated' or (
    new.included, new.curator_id, new.requirements
  ) is distinct from (old.included, old.curator_id, old.requirements) then
    new.changed := true;
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger plan_items_touch before insert or update on public.plan_items
for each row execute function public.plan_items_touch();

alter table public.plan_items enable row level security;
revoke truncate on public.plan_items from authenticated;
grant select, insert, update, delete on public.plan_items to authenticated;
create policy plan_items_all on public.plan_items for all to authenticated
  using ((select public.has_permission('plan.manage')))
  with check ((select public.has_permission('plan.manage')));

-- Текущий и следующий периоды; создаются, если их ещё нет.
create function public.plan_periods() returns setof public.periods
language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Bishkek')::date;
  current_period public.periods;
begin
  if not public.has_permission('plan.manage') then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  current_period := public.ensure_period(today);
  return next current_period;
  return next public.ensure_period(current_period.ends_on + 1);
end $$;

revoke execute on function public.plan_periods() from public, anon;
grant execute on function public.plan_periods() to authenticated;

-- Дедлайн — конец выбранного дня по Бишкеку, не раньше первого дня периода.
create function public.set_period_deadline(period uuid, day date) returns public.periods
language plpgsql security definer set search_path = '' as $$
declare
  result public.periods;
begin
  if not public.has_permission('plan.manage') then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  select * into result from public.periods where id = period for update;
  if not found then
    raise exception 'Период не найден' using errcode = 'P0002';
  end if;
  if day is null or day < result.starts_on then
    raise exception 'Дедлайн не раньше начала периода' using errcode = '23514',
      hint = 'deadline_early';
  end if;
  update public.periods
  set deadline = (day + 1)::timestamp at time zone 'Asia/Bishkek'
  where id = period
  returning * into result;
  return result;
end $$;

revoke execute on function public.set_period_deadline(uuid, date) from public, anon;
grant execute on function public.set_period_deadline(uuid, date) to authenticated;

-- Строки экрана плана: каждая локация с тем, что выбрано в черновике, тем, что уже
-- отправлено (задание), и прошлым визитом. Только для админа.
create function public.plan_rows(period uuid) returns table (
  location_id uuid,
  city_id uuid,
  city_name text,
  brand_name text,
  address text,
  location_active boolean,
  location_curator_id uuid,
  has_questionnaire boolean,
  check_limit integer,
  template text[],
  item_included boolean,
  item_curator_id uuid,
  item_requirements text[],
  item_changed boolean,
  assignment_id uuid,
  assignment_status public.assignment_status,
  assignment_curator_id uuid,
  assignment_requirements text[],
  -- Задание этого периода отменено, а нового нет.
  cancelled boolean,
  last_visit_at timestamptz,
  last_score_points integer,
  last_score_max integer
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('plan.manage') then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  return query
  select l.id, l.city_id, c.name, b.name, l.address, l.status = 'active', l.curator_id,
    exists (
      select 1 from public.questionnaire_versions v
      where v.questionnaire_id = coalesce(l.questionnaire_id, b.questionnaire_id)
        and v.status = 'published'
    ),
    coalesce(l.check_limit, b.check_limit), b.visit_requirements,
    i.included, i.curator_id, i.requirements, i.changed,
    a.id, a.status, a.curator_id,
    case when a.id is not null then array(
      select r.text from public.assignment_requirements r
      where r.assignment_id = a.id order by r.position, r.id
    ) end,
    a.id is null and exists (
      select 1 from public.assignments x
      where x.period_id = period and x.location_id = l.id and x.status = 'cancelled'
    ),
    last.visited_at, last.score_points, last.score_max
  from public.locations l
  join public.cities c on c.id = l.city_id
  join public.brands b on b.id = l.brand_id
  left join public.plan_items i on i.period_id = period and i.location_id = l.id
  left join public.assignments a on a.period_id = period and a.location_id = l.id
    and a.status <> 'cancelled'
  left join lateral (
    -- Прошлый визит: последний сданный отчёт в более ранних периодах.
    select coalesce(r.visit_started_at, r.submitted_at) as visited_at, r.score_points, r.score_max
    from public.assignments pa
    join public.periods pp on pp.id = pa.period_id
    join public.reports r on r.assignment_id = pa.id
    where pa.location_id = l.id
      and pp.starts_on < (select starts_on from public.periods where id = period)
      and pa.status in ('curator_review', 'admin_review', 'approved')
    order by pp.starts_on desc, coalesce(r.visit_started_at, r.submitted_at) desc nulls last
    limit 1
  ) last on true
  order by c.name, b.name, l.address;
end $$;

revoke execute on function public.plan_rows(uuid) from public, anon;
grant execute on function public.plan_rows(uuid) to authenticated;

-- Куратор на период: есть, активен и из города локации.
create function public.plan_check_curator(curator uuid, city uuid, address text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if curator is null then
    raise exception 'У локации «%» нет куратора', address using errcode = '23514',
      hint = 'no_curator';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = curator and role = 'curator' and status = 'active' and city_id = city
  ) then
    raise exception 'Куратор локации «%» отключён или из другого города', address
      using errcode = '23514', hint = 'curator_inactive';
  end if;
end $$;

revoke execute on function public.plan_check_curator(uuid, uuid, text) from public, anon, authenticated;

-- Отправить план кураторам. Для каждой локации берётся строка черновика, а без неё —
-- значения по умолчанию. Новые задания создаются; у отправленных раньше меняется только
-- то, что правили после прошлой отправки, и только пока агент не назначен (куратор,
-- исключение из плана) или не взялся за задание (требования). Требования переписываются,
-- только если админ задал их сам (requirements не null): добавленное куратором иначе
-- остаётся. Отменённое задание заново создаётся, лишь если админ вернул локацию в план.
-- Кураторы получают уведомление. Ошибки 23514 с подсказкой: no_curator, curator_inactive,
-- no_questionnaire, assignment_started.
create function public.send_plan(period uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  target public.periods;
  row record;
  curator uuid;
  task uuid;
  sent integer := 0;
  touched uuid[] := '{}';
  processed uuid[] := '{}';
begin
  if not public.has_permission('plan.manage') then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  select * into target from public.periods where id = period for update;
  if not found then
    raise exception 'Период не найден' using errcode = 'P0002';
  end if;
  -- Сохранение черновика во время отправки ждёт её конца и остаётся неотправленной правкой.
  perform 1 from public.plan_items i where i.period_id = period for update;

  for row in
    select l.id as location_id, l.address, l.city_id, l.curator_id as location_curator,
      coalesce(i.included, l.status = 'active') as included,
      i.location_id is not null as has_item, coalesce(i.changed, true) as changed,
      i.curator_id as item_curator, i.requirements as item_requirements,
      b.visit_requirements as template,
      a.id as assignment_id, a.status as assignment_status,
      a.curator_id as assignment_curator,
      exists (
        select 1 from public.assignments x
        where x.period_id = period and x.location_id = l.id and x.status = 'cancelled'
      ) as cancelled,
      exists (
        select 1 from public.questionnaire_versions v
        where v.questionnaire_id = coalesce(l.questionnaire_id, b.questionnaire_id)
          and v.status = 'published'
      ) as has_questionnaire
    from public.locations l
    join public.brands b on b.id = l.brand_id
    left join public.plan_items i on i.period_id = period and i.location_id = l.id
    -- Отказ агента место занимает: куратор переназначает то же задание.
    left join public.assignments a on a.period_id = period and a.location_id = l.id
      and a.status <> 'cancelled'
    order by l.id
  loop
    if row.has_item then
      processed := processed || row.location_id;
    end if;
    curator := coalesce(row.item_curator, row.location_curator);

    if row.assignment_id is null then
      continue when not row.included;
      -- Отменённое задание не возвращается само: только если админ снова включил локацию.
      continue when row.cancelled and not (row.has_item and row.changed);
      perform public.plan_check_curator(curator, row.city_id, row.address);
      if not row.has_questionnaire then
        raise exception 'У локации «%» нет опубликованного опросника', row.address
          using errcode = '23514', hint = 'no_questionnaire';
      end if;
      insert into public.assignments (period_id, location_id, curator_id, status)
      values (period, row.location_id, curator, 'planned')
      returning id into task;
      insert into public.assignment_requirements (assignment_id, text, position)
      select task, r.text, r.n - 1
      from unnest(coalesce(row.item_requirements, row.template)) with ordinality as r (text, n)
      where btrim(r.text) <> '';
      touched := touched || curator;
      sent := sent + 1;
      continue;
    end if;

    -- Задание уже отправлено: трогаем, только если строку правили после отправки.
    continue when not (row.has_item and row.changed);

    if not row.included then
      if row.assignment_status <> 'planned' then
        raise exception 'Локацию «%» уже назначили агенту: снимите задание на доске', row.address
          using errcode = '23514', hint = 'assignment_started';
      end if;
      perform public.audit_write('assignment', row.assignment_id, 'removed_from_plan',
        row.assignment_curator::text, null);
      delete from public.assignments where id = row.assignment_id;
      touched := touched || row.assignment_curator;
      sent := sent + 1;
      continue;
    end if;

    if curator is distinct from row.assignment_curator then
      if row.assignment_status <> 'planned' then
        raise exception 'Локацию «%» уже назначили агенту: куратора меняют на доске', row.address
          using errcode = '23514', hint = 'assignment_started';
      end if;
      perform public.plan_check_curator(curator, row.city_id, row.address);
      update public.assignments set curator_id = curator where id = row.assignment_id;
      perform public.audit_write('assignment', row.assignment_id, 'curator_changed',
        row.assignment_curator::text, curator::text);
      touched := touched || row.assignment_curator || curator;
    end if;

    if row.item_requirements is not null and row.item_requirements is distinct from array(
      select r.text from public.assignment_requirements r
      where r.assignment_id = row.assignment_id order by r.position, r.id
    ) then
      if row.assignment_status not in ('planned', 'assigned') then
        raise exception 'Агент уже взялся за задание в «%»: требования не изменить', row.address
          using errcode = '23514', hint = 'assignment_started';
      end if;
      delete from public.assignment_requirements where assignment_id = row.assignment_id;
      insert into public.assignment_requirements (assignment_id, text, position)
      select row.assignment_id, r.text, r.n - 1
      from unnest(row.item_requirements) with ordinality as r (text, n)
      where btrim(r.text) <> '';
      touched := touched || curator;
    end if;
    sent := sent + 1;
  end loop;

  update public.plan_items i set changed = false
  where i.period_id = period and i.location_id = any (processed);
  update public.periods set plan_sent_at = now() where id = period;

  -- «Новый план периода» (SPEC, раздел 10) — каждому куратору, чьи задания изменились.
  insert into public.notifications (user_id, type, payload)
  select distinct c, 'plan_sent', jsonb_build_object(
    'periodId', period, 'startsOn', target.starts_on, 'endsOn', target.ends_on)
  from unnest(touched) as c
  where c is not null;

  return sent;
end $$;

revoke execute on function public.send_plan(uuid) from public, anon;
grant execute on function public.send_plan(uuid) to authenticated;
