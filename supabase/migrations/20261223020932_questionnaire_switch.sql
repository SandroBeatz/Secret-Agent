-- Опросники (#13), правки после проверки:
--   • смена опросника у бренда действует со следующего периода, как и новая версия:
--     задания периода, начавшегося до смены, берут прежний опросник;
--   • назначение бренду опросника, на котором он уже стоит, отменяет ожидание другого.

alter table public.brands
  add column previous_questionnaire_id uuid references public.questionnaires (id) on delete set null,
  add column questionnaire_changed_at timestamptz;

-- Начало периода (полумесяца по Бишкеку), в который попадает момент.
create function public.period_start_at(moment timestamptz) returns timestamptz
language sql immutable set search_path = '' as $$
  select (case when extract(day from (moment at time zone 'Asia/Bishkek')) < 16
               then date_trunc('month', moment at time zone 'Asia/Bishkek')
               else date_trunc('month', moment at time zone 'Asia/Bishkek') + interval '15 days'
          end) at time zone 'Asia/Bishkek'
$$;

-- Запоминает, какой опросник был у бренда в начале текущего периода.
create function public.brands_track_questionnaire() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.questionnaire_id is not distinct from old.questionnaire_id then
    return new;
  end if;
  -- Уже меняли в этом периоде: в начале периода был тот, что записан раньше.
  if old.questionnaire_changed_at is null
     or old.questionnaire_changed_at < public.period_start_at(now()) then
    new.previous_questionnaire_id := old.questionnaire_id;
  end if;
  new.questionnaire_changed_at := now();
  -- Вернули прежний — смены как не было.
  if new.questionnaire_id is not distinct from new.previous_questionnaire_id then
    new.previous_questionnaire_id := null;
    new.questionnaire_changed_at := null;
  end if;
  return new;
end $$;

create trigger brands_track_questionnaire before update of questionnaire_id on public.brands
for each row execute function public.brands_track_questionnaire();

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
    questionnaire := coalesce(loc.questionnaire_id,
      case when brand.previous_questionnaire_id is not null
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

create or replace function public.assign_questionnaire(questionnaire uuid, brand_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  published boolean;
begin
  if not public.has_permission('questionnaires.manage') then
    raise exception 'Нет права вести опросники' using errcode = '42501';
  end if;
  if not exists (select 1 from public.questionnaires where id = questionnaire) then
    raise exception 'Опросник не найден' using errcode = 'P0002';
  end if;
  if exists (select 1 from unnest(brand_ids) b (id)
             where not exists (select 1 from public.brands where brands.id = b.id)) then
    raise exception 'Бренд не найден' using errcode = 'P0002';
  end if;
  published := exists (select 1 from public.questionnaire_versions
                       where questionnaire_id = questionnaire and status = 'published');
  if published then
    -- И бренды, что уже на нём, но ждали другой опросник: ожидание отменяется.
    update public.brands set questionnaire_id = questionnaire, next_questionnaire_id = null
    where id = any (brand_ids)
      and (questionnaire_id is distinct from questionnaire or next_questionnaire_id is not null);
  else
    update public.brands set next_questionnaire_id = questionnaire
    where id = any (brand_ids) and questionnaire_id is distinct from questionnaire;
  end if;
end $$;

revoke execute on function public.brands_track_questionnaire() from public, anon, authenticated;
