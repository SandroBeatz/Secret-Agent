-- Схема «Тайного гостя» (#6). Поведение описано в docs/SPEC.md.
-- Права доступа (политики RLS) — в следующей миграции (#7). Здесь RLS включается
-- на всех таблицах без политик: пока политик нет, клиент не видит ничего.
-- Переходы статусов заданий — серверные функции (#16).
-- Триггеры целостности объявлены security definer: под RLS они должны видеть все
-- строки, иначе проверка «куратор в городе один» или «агент этого куратора» ошибётся.

-- ─── Перечисления ────────────────────────────────────────────────────────────

create type public.user_role as enum ('admin', 'curator', 'agent');
create type public.user_status as enum ('active', 'deactivated');
create type public.location_status as enum ('active', 'paused');
create type public.version_status as enum ('draft', 'published');
create type public.not_applicable_rule as enum ('forbidden', 'max', 'exclude');
create type public.photo_rule as enum ('none', 'optional', 'required');
create type public.assignment_status as enum (
  'planned',        -- в плане периода, агент не назначен
  'assigned',       -- назначено
  'accepted',       -- принято агентом
  'in_progress',    -- в работе
  'curator_review', -- на проверке у куратора
  'admin_review',   -- на проверке у админа
  'approved',       -- отчёт принят, дальше статус ведёт выплата
  'declined',       -- отказ агента
  'returned',       -- возвращено агенту на доработку
  'overdue',        -- просрочено
  'cancelled'       -- отменено
);
create type public.payout_status as enum ('pending', 'sent', 'received');

-- ─── Общее ───────────────────────────────────────────────────────────────────

create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ─── Справочники ─────────────────────────────────────────────────────────────

create table public.cities (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (btrim(name) <> ''),
  created_at timestamptz not null default now()
);

-- Категории (системы) вопросов: СО, СБ, СУ, СВ. Удалить нельзя, если есть вопросы
-- (внешний ключ из questions), можно только скрыть.
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (btrim(code) <> ''),
  name text not null check (btrim(name) <> ''),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ─── Пользователи и права ────────────────────────────────────────────────────

create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  role public.user_role not null,
  full_name text not null check (btrim(full_name) <> ''),
  -- Агент входит по телефону: формат +996XXXXXXXXX (E.164).
  phone text unique check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text unique,
  city_id uuid references public.cities (id) on delete restrict,
  -- Куратор агента. Город агента = город куратора (триггер ниже).
  curator_id uuid references public.profiles (id) on delete restrict,
  status public.user_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_city_by_role check (
    (role = 'admin' and city_id is null) or (role <> 'admin' and city_id is not null)
  ),
  constraint profiles_curator_by_role check (
    (role = 'agent' and curator_id is not null) or (role <> 'agent' and curator_id is null)
  ),
  constraint profiles_agent_phone check (role <> 'agent' or phone is not null)
);

create index profiles_city_idx on public.profiles (city_id);
create index profiles_curator_idx on public.profiles (curator_id);

create trigger profiles_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

create function public.profiles_check_curator() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  curator public.profiles;
begin
  if tg_op = 'UPDATE' and new.role <> old.role then
    raise exception 'Роль пользователя не меняется: заведите новый профиль' using errcode = '23514';
  end if;
  if new.role = 'agent' then
    select * into curator from public.profiles where id = new.curator_id;
    if curator.role is distinct from 'curator' then
      raise exception 'Куратор агента должен иметь роль куратора' using errcode = '23514';
    end if;
    new.city_id := curator.city_id;
    if tg_op = 'UPDATE' and new.curator_id <> old.curator_id and exists (
      select 1 from public.assignments
      where agent_id = new.id
        and status not in ('approved', 'declined', 'cancelled')
    ) then
      raise exception 'У агента есть открытые задания: сначала отмените или передайте их'
        using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.city_id is distinct from old.city_id and exists (
    select 1 from public.locations where curator_id = new.id and city_id is distinct from new.city_id
  ) then
    raise exception 'Сначала передайте локации куратора другому куратору' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger profiles_check_curator before insert or update of role, curator_id, city_id
on public.profiles for each row execute function public.profiles_check_curator();

create function public.profiles_after_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role <> 'curator' then
    return null;
  end if;
  -- Если куратор переехал в другой город, его агенты переезжают вместе с ним.
  if tg_op = 'UPDATE' and new.city_id is distinct from old.city_id then
    update public.profiles set city_id = new.city_id where curator_id = new.id;
  end if;
  -- Единственному активному куратору города достаются локации без ответственного,
  -- даже если их завели раньше куратора (SPEC, раздел 2).
  if new.status = 'active' and (
    select count(*) from public.profiles
    where role = 'curator' and status = 'active' and city_id = new.city_id
  ) = 1 then
    update public.locations set curator_id = new.id
    where city_id = new.city_id and curator_id is null;
  end if;
  return null;
end $$;

create trigger profiles_after_change after insert or update of city_id, status on public.profiles
for each row execute function public.profiles_after_change();

-- Права — набор разрешений на роль, а не проверки «role = admin» в коде.
-- Так позже добавляются управляющий заведения и админ города (SPEC, раздел 2).
create table public.permissions (
  code text primary key,
  description text not null
);

create table public.role_permissions (
  role public.user_role not null,
  permission text not null references public.permissions (code) on delete cascade,
  primary key (role, permission)
);

-- Роль текущего пользователя; null, если не вошёл или доступ отключён.
create function public.my_role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and status = 'active'
$$;

create function public.has_permission(permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.profiles p
    join public.role_permissions rp on rp.role = p.role
    where p.id = auth.uid() and p.status = 'active' and rp.permission = has_permission.permission
  )
$$;

-- ─── Опросники ───────────────────────────────────────────────────────────────

create table public.questionnaires (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  -- Если опросник создан копией другого.
  copied_from_id uuid references public.questionnaires (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Опубликованную версию менять нельзя: правка создаёт новую версию (SPEC, раздел 4).
create table public.questionnaire_versions (
  id uuid primary key default gen_random_uuid(),
  questionnaire_id uuid not null references public.questionnaires (id) on delete restrict,
  number integer not null check (number > 0),
  status public.version_status not null default 'draft',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (questionnaire_id, number),
  constraint versions_published_at check ((status = 'published') = (published_at is not null))
);

-- Черновик у опросника один.
create unique index questionnaire_versions_one_draft
on public.questionnaire_versions (questionnaire_id) where status = 'draft';

create table public.sections (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.questionnaire_versions (id) on delete cascade,
  title text not null check (btrim(title) <> ''),
  position integer not null,
  unique (version_id, id)
);

create index sections_version_idx on public.sections (version_id, position);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null,
  section_id uuid not null,
  category_id uuid not null references public.categories (id) on delete restrict,
  text text not null check (btrim(text) <> ''),
  -- Подсказки-стандарты: «Утверждённая форма приветствия: …».
  hints text[] not null default '{}',
  not_applicable public.not_applicable_rule not null default 'forbidden',
  photo public.photo_rule not null default 'none',
  -- Примечание обязательно, если выбран балл ниже этого. Null — не требуется.
  note_required_below integer,
  -- Условный вопрос: показывается, если в show_if_question_id выбран один из вариантов.
  show_if_question_id uuid,
  show_if_option_ids uuid[],
  position integer not null,
  -- Вопрос в разделе своей же версии.
  foreign key (version_id, section_id) references public.sections (version_id, id) on delete cascade,
  foreign key (version_id) references public.questionnaire_versions (id) on delete cascade,
  unique (version_id, id),
  -- Условие ссылается на вопрос той же версии.
  foreign key (version_id, show_if_question_id) references public.questions (version_id, id),
  constraint questions_show_if check (
    (show_if_question_id is null) = (show_if_option_ids is null)
    and (show_if_question_id is null or show_if_question_id <> id)
  )
);

create index questions_section_idx on public.questions (section_id, position);
create index questions_category_idx on public.questions (category_id);

-- Варианты оценки: произвольный список «балл + подпись», балл целый, может быть отрицательным.
create table public.question_options (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  points integer not null,
  label text not null default '',
  position integer not null,
  unique (question_id, id)
);

create index question_options_question_idx on public.question_options (question_id, position);

-- Запрет правки опубликованной версии и всего, что в ней лежит.
create function public.versions_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'Новая версия опросника создаётся черновиком' using errcode = '23514';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'published' then
      raise exception 'Опубликованную версию опросника нельзя удалить' using errcode = '23514';
    end if;
    return old;
  end if;
  if old.status = 'published' then
    raise exception 'Опубликованную версию опросника нельзя изменить' using errcode = '23514';
  end if;
  if new.status = 'published' then
    if not exists (select 1 from public.questions where version_id = new.id) then
      raise exception 'В версии нет вопросов' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.questions q
      where q.version_id = new.id
        and not exists (select 1 from public.question_options o where o.question_id = q.id)
    ) then
      raise exception 'У каждого вопроса должны быть варианты оценки' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.questions q
      where q.version_id = new.id and q.show_if_question_id is not null
        and (cardinality(q.show_if_option_ids) = 0 or exists (
          select 1 from unnest(q.show_if_option_ids) as c (option_id)
          where not exists (
            select 1 from public.question_options o
            where o.id = c.option_id and o.question_id = q.show_if_question_id
          )
        ))
    ) then
      raise exception 'Условие вопроса ссылается на варианты не того вопроса' using errcode = '23514';
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;

create trigger questionnaire_versions_guard before insert or update or delete
on public.questionnaire_versions for each row execute function public.versions_guard();

create function public.version_content_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  versions uuid[];
begin
  -- Проверяем и старую версию (откуда строку меняют или удаляют), и новую (куда кладут).
  if tg_table_name = 'question_options' then
    select array_agg(q.version_id) into versions from public.questions q
    where q.id in (
      case when tg_op <> 'INSERT' then old.question_id end,
      case when tg_op <> 'DELETE' then new.question_id end
    );
  else
    versions := array[
      case when tg_op <> 'INSERT' then old.version_id end,
      case when tg_op <> 'DELETE' then new.version_id end
    ];
  end if;
  -- FOR SHARE ждёт параллельную публикацию и не даёт ей пройти, пока правка не закончится.
  perform 1 from public.questionnaire_versions where id = any (versions) for share;
  if exists (
    select 1 from public.questionnaire_versions
    where id = any (versions) and status = 'published'
  ) then
    raise exception 'Опубликованную версию опросника нельзя изменить' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger sections_guard before insert or update or delete on public.sections
for each row execute function public.version_content_guard();
create trigger questions_guard before insert or update or delete on public.questions
for each row execute function public.version_content_guard();
create trigger question_options_guard before insert or update or delete on public.question_options
for each row execute function public.version_content_guard();

-- Построчные триггеры не срабатывают на TRUNCATE, поэтому он запрещён отдельно.
create function public.forbid_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Таблицу % нельзя изменить через TRUNCATE', tg_table_name using errcode = '23514';
end $$;

create trigger questionnaire_versions_no_truncate before truncate on public.questionnaire_versions
for each statement execute function public.forbid_truncate();
create trigger sections_no_truncate before truncate on public.sections
for each statement execute function public.forbid_truncate();
create trigger questions_no_truncate before truncate on public.questions
for each statement execute function public.forbid_truncate();
create trigger question_options_no_truncate before truncate on public.question_options
for each statement execute function public.forbid_truncate();

-- ─── Бренды и локации ────────────────────────────────────────────────────────

create table public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (btrim(name) <> ''),
  -- Один опросник можно назначить нескольким брендам.
  questionnaire_id uuid references public.questionnaires (id) on delete restrict,
  -- Лимит компенсации чека в сомах.
  check_limit integer not null default 2000 check (check_limit >= 0),
  -- Шаблон требований к визиту: «заказать горячее + десерт + напиток».
  visit_requirements text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- Локация = город × бренд.
create table public.locations (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities (id) on delete restrict,
  brand_id uuid not null references public.brands (id) on delete restrict,
  address text not null check (btrim(address) <> ''),
  -- Ответственный куратор из того же города (триггер ниже).
  curator_id uuid references public.profiles (id) on delete restrict,
  -- Переопределение опросника бренда.
  questionnaire_id uuid references public.questionnaires (id) on delete restrict,
  -- Переопределение лимита бренда; null — берётся с бренда.
  check_limit integer check (check_limit >= 0),
  manager_email text,
  status public.location_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index locations_city_idx on public.locations (city_id);
create index locations_curator_idx on public.locations (curator_id);
create index locations_brand_idx on public.locations (brand_id);

create trigger locations_updated_at before update on public.locations
for each row execute function public.set_updated_at();

create function public.locations_check_curator() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  only_curator uuid;
begin
  -- Если куратор в городе один, он подставляется сам (SPEC, раздел 2).
  if new.curator_id is null then
    select case when count(*) = 1 then min(id::text)::uuid end into only_curator
    from public.profiles
    where role = 'curator' and status = 'active' and city_id = new.city_id;
    new.curator_id := only_curator;
  end if;
  if new.curator_id is not null and not exists (
    select 1 from public.profiles
    where id = new.curator_id and role = 'curator' and city_id = new.city_id
      and (status = 'active' or (tg_op = 'UPDATE' and new.curator_id = old.curator_id))
  ) then
    raise exception 'Ответственный куратор локации должен быть активным куратором того же города'
      using errcode = '23514';
  end if;
  return new;
end $$;

create trigger locations_check_curator before insert or update of curator_id, city_id
on public.locations for each row execute function public.locations_check_curator();

-- ─── Периоды ─────────────────────────────────────────────────────────────────

-- Половина месяца: 1–15 и 16–последний день.
create table public.periods (
  id uuid primary key default gen_random_uuid(),
  starts_on date not null unique,
  ends_on date not null,
  -- Дедлайн сдачи отчётов. По умолчанию — конец последнего дня периода по Бишкеку.
  deadline timestamptz not null,
  created_at timestamptz not null default now(),
  constraint periods_half_month check (
    (extract(day from starts_on) = 1 and ends_on = starts_on + 14)
    or (extract(day from starts_on) = 16
        and ends_on = (date_trunc('month', starts_on) + interval '1 month - 1 day')::date)
  )
);

-- Период, в который попадает дата (по календарю Бишкека). Создаёт его, если нет.
create function public.ensure_period(day date) returns public.periods
language plpgsql security definer set search_path = '' as $$
declare
  start date;
  finish date;
  result public.periods;
begin
  if extract(day from day) <= 15 then
    start := date_trunc('month', day)::date;
    finish := start + 14;
  else
    start := (date_trunc('month', day) + interval '15 days')::date;
    finish := (date_trunc('month', day) + interval '1 month - 1 day')::date;
  end if;
  insert into public.periods (starts_on, ends_on, deadline)
  values (start, finish, ((finish + 1)::timestamp at time zone 'Asia/Bishkek'))
  on conflict (starts_on) do nothing;
  select * into result from public.periods where starts_on = start;
  return result;
end $$;

-- ─── Задания ─────────────────────────────────────────────────────────────────

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.periods (id) on delete restrict,
  location_id uuid not null references public.locations (id) on delete restrict,
  -- Куратор на этот период: копия ответственного куратора локации на момент плана.
  curator_id uuid not null references public.profiles (id) on delete restrict,
  agent_id uuid references public.profiles (id) on delete restrict,
  status public.assignment_status not null default 'planned',
  -- Версия опросника и лимит чека фиксируются при создании задания.
  questionnaire_version_id uuid not null references public.questionnaire_versions (id) on delete restrict,
  check_limit integer not null check (check_limit >= 0),
  -- Причина отказа агента или отмены.
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assignments_agent_by_status check (
    status in ('planned', 'cancelled') or agent_id is not null
  ),
  constraint assignments_reason check (
    status not in ('declined', 'cancelled') or nullif(btrim(reason), '') is not null
  )
);

-- Одна локация посещается один раз за период. Отменённое задание и отказ агента
-- не мешают назначить локацию заново.
create unique index assignments_one_per_period
on public.assignments (period_id, location_id)
where status not in ('cancelled', 'declined');

create index assignments_curator_idx on public.assignments (curator_id, period_id);
create index assignments_agent_idx on public.assignments (agent_id, period_id);
create index assignments_location_idx on public.assignments (location_id);
create index assignments_status_idx on public.assignments (status);

create trigger assignments_updated_at before update on public.assignments
for each row execute function public.set_updated_at();

-- Подставляет и проверяет куратора, агента, лимит чека и версию опросника.
-- Лимит и версия фиксируются при создании и дальше не меняются.
create function public.assignments_guard() returns trigger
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

    questionnaire := coalesce(loc.questionnaire_id, brand.questionnaire_id);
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

create trigger assignments_guard before insert or update on public.assignments
for each row execute function public.assignments_guard();

-- Требования к визиту: копия шаблона бренда плюс добавленные куратором.
create table public.assignment_requirements (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  text text not null check (btrim(text) <> ''),
  position integer not null,
  is_done boolean not null default false
);

create index assignment_requirements_assignment_idx
on public.assignment_requirements (assignment_id, position);

-- ─── Отчёты ──────────────────────────────────────────────────────────────────

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null unique references public.assignments (id) on delete restrict,
  -- Отчёт навсегда привязан к версии, по которой заполнен.
  questionnaire_version_id uuid not null references public.questionnaire_versions (id) on delete restrict,
  waiter_name text,
  visit_started_at timestamptz,
  visit_ended_at timestamptz,
  guests integer check (guests > 0),
  review text,
  -- Чек: сумма в сомах и путь к фото в закрытом хранилище.
  receipt_amount integer check (receipt_amount >= 0),
  receipt_path text,
  -- Итог считает сервер модулем src/lib/scoring.ts.
  score_points integer,
  score_max integer check (score_max >= 0),
  -- Итоги по категориям и разделам: { byCategory: {...}, bySection: {...} }.
  score_details jsonb,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reports_visit_time check (visit_ended_at is null or visit_started_at is null
    or visit_ended_at >= visit_started_at),
  constraint reports_score check ((score_points is null) = (score_max is null))
);

create index reports_version_idx on public.reports (questionnaire_version_id);

create trigger reports_updated_at before update on public.reports
for each row execute function public.set_updated_at();

create function public.reports_fill_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.questionnaire_version_id <> old.questionnaire_version_id
       or new.assignment_id <> old.assignment_id then
      raise exception 'Отчёт нельзя перенести на другое задание или версию' using errcode = '23514';
    end if;
    return new;
  end if;
  select questionnaire_version_id into new.questionnaire_version_id
  from public.assignments where id = new.assignment_id;
  if not exists (
    select 1 from public.questionnaire_versions
    where id = new.questionnaire_version_id and status = 'published'
  ) then
    raise exception 'Отчёт заполняется только по опубликованной версии опросника' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger reports_fill_version before insert or update on public.reports
for each row execute function public.reports_fill_version();

create table public.answers (
  report_id uuid not null references public.reports (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  option_id uuid,
  not_applicable boolean not null default false,
  note text,
  updated_at timestamptz not null default now(),
  primary key (report_id, question_id),
  -- Вариант принадлежит этому вопросу.
  foreign key (question_id, option_id) references public.question_options (question_id, id),
  -- В черновике может быть только примечание, но не вариант вместе с «Неприменимо».
  constraint answers_option_or_na check (not (option_id is not null and not_applicable))
);

create trigger answers_updated_at before update on public.answers
for each row execute function public.set_updated_at();

-- Вопрос ответа — из версии отчёта.
create function public.answers_check_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.reports r join public.questions q on q.version_id = r.questionnaire_version_id
    where r.id = new.report_id and q.id = new.question_id
  ) then
    raise exception 'Вопрос не из версии опросника этого отчёта' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger answers_check_version before insert or update of report_id, question_id
on public.answers for each row execute function public.answers_check_version();

-- Фото к вопросам. Сами файлы — в закрытом хранилище, здесь путь.
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  question_id uuid references public.questions (id) on delete restrict,
  storage_path text not null unique,
  created_at timestamptz not null default now()
);

create index photos_report_idx on public.photos (report_id);

-- ─── Выплаты ─────────────────────────────────────────────────────────────────

-- Агенту платится только компенсация чека: min(сумма чека, лимит). Создаётся,
-- когда админ принял отчёт (#16).
create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null unique references public.assignments (id) on delete restrict,
  agent_id uuid not null references public.profiles (id) on delete restrict,
  amount integer not null check (amount >= 0),
  status public.payout_status not null default 'pending',
  sent_at timestamptz,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payouts_dates check (
    (status = 'pending' and sent_at is null and received_at is null)
    or (status = 'sent' and sent_at is not null and received_at is null)
    or (status = 'received' and sent_at is not null and received_at is not null)
  )
);

create index payouts_agent_idx on public.payouts (agent_id);
create index payouts_status_idx on public.payouts (status);

create trigger payouts_updated_at before update on public.payouts
for each row execute function public.set_updated_at();

-- Агент и сумма выплаты берутся из задания и отчёта, а не из запроса.
create function public.payouts_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  task public.assignments;
  receipt integer;
begin
  if tg_op = 'UPDATE' and new.assignment_id <> old.assignment_id then
    raise exception 'Выплату нельзя перенести на другое задание' using errcode = '23514';
  end if;
  select * into task from public.assignments where id = new.assignment_id;
  select receipt_amount into receipt from public.reports where assignment_id = new.assignment_id;
  if receipt is null then
    raise exception 'Выплата создаётся по отчёту с суммой чека' using errcode = '23514';
  end if;
  new.agent_id := task.agent_id;
  new.amount := least(receipt, task.check_limit);
  return new;
end $$;

create trigger payouts_fill before insert or update of assignment_id, agent_id, amount
on public.payouts for each row execute function public.payouts_fill();

-- ─── Уведомления ─────────────────────────────────────────────────────────────

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Тип события: assignment_assigned, report_returned, payout_sent, …
  type text not null,
  -- Данные для текста и ссылки: { assignmentId, locationName, … }.
  payload jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- ─── Журнал действий ─────────────────────────────────────────────────────────

-- Кто, когда и что изменил в статусах, баллах и выплатах. Пишут серверные функции.
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  entity text not null,      -- assignment, report, payout, …
  entity_id uuid not null,
  action text not null,      -- status_changed, score_changed, …
  from_value text,
  to_value text,
  comment text,
  created_at timestamptz not null default now()
);

create index audit_log_entity_idx on public.audit_log (entity, entity_id, created_at);

-- Журнал только дописывается.
create function public.audit_log_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Журнал действий нельзя изменить' using errcode = '23514';
end $$;

create trigger audit_log_append_only before update or delete on public.audit_log
for each row execute function public.audit_log_append_only();
create trigger audit_log_no_truncate before truncate on public.audit_log
for each statement execute function public.forbid_truncate();

-- ─── RLS ─────────────────────────────────────────────────────────────────────

alter table public.cities enable row level security;
alter table public.categories enable row level security;
alter table public.profiles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.questionnaires enable row level security;
alter table public.questionnaire_versions enable row level security;
alter table public.sections enable row level security;
alter table public.questions enable row level security;
alter table public.question_options enable row level security;
alter table public.brands enable row level security;
alter table public.locations enable row level security;
alter table public.periods enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_requirements enable row level security;
alter table public.reports enable row level security;
alter table public.answers enable row level security;
alter table public.photos enable row level security;
alter table public.payouts enable row level security;
alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.audit_log enable row level security;

-- Служебные функции не вызываются клиентом напрямую.
revoke execute on function public.ensure_period(date) from public, anon, authenticated;

-- ─── Разрешения ──────────────────────────────────────────────────────────────

insert into public.permissions (code, description) values
  ('catalog.manage', 'Вести города, бренды, локации и категории'),
  ('questionnaires.manage', 'Создавать и публиковать опросники'),
  ('team.curators.manage', 'Добавлять и отключать кураторов'),
  ('team.agents.manage', 'Добавлять и отключать своих агентов, выпускать приглашения'),
  ('plan.manage', 'Формировать план периода'),
  ('assignments.assign', 'Назначать агентов на локации'),
  ('reports.fill', 'Заполнять и отправлять свои отчёты'),
  ('reports.review_curator', 'Проверять отчёты своих локаций'),
  ('reports.review_admin', 'Принимать отчёты после куратора'),
  ('payouts.manage', 'Вести реестр выплат'),
  ('analytics.view_all', 'Смотреть аналитику по всей сети'),
  ('analytics.view_own', 'Смотреть статистику по своим агентам'),
  ('venue_reports.manage', 'Формировать и отправлять отчёты заведениям');

insert into public.role_permissions (role, permission)
select 'admin', code from public.permissions where code <> 'reports.fill';

insert into public.role_permissions (role, permission) values
  ('curator', 'team.agents.manage'),
  ('curator', 'assignments.assign'),
  ('curator', 'reports.review_curator'),
  ('curator', 'analytics.view_own'),
  ('agent', 'reports.fill');
