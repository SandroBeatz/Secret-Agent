-- Опросники (#13): копия, черновик новой версии, назначение брендам.
--
-- Версии уже устроены в схеме: опубликованную не изменить, задание берёт версию,
-- опубликованную до начала своего периода, отчёт — версию задания. Здесь — действия админа.

-- Бренд, назначенный опроснику, у которого ещё нет опубликованной версии, переходит на него
-- при первой публикации. До этого бренд остаётся на прежнем опроснике.
alter table public.brands
  add column next_questionnaire_id uuid references public.questionnaires (id) on delete set null;

create function public.brands_follow_publish() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'published' and old.status = 'draft' then
    update public.brands
    set questionnaire_id = new.questionnaire_id, next_questionnaire_id = null
    where next_questionnaire_id = new.questionnaire_id;
  end if;
  return null;
end $$;

create trigger questionnaire_versions_brands after update of status
on public.questionnaire_versions for each row execute function public.brands_follow_publish();

-- Переносит разделы, вопросы, варианты и условия из одной версии в другую (черновик).
-- Условия показа ссылаются на вопросы и варианты своей версии, поэтому id сопоставляются.
create function public.copy_version_content(source uuid, target uuid) returns void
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

  -- Условия ставятся после вставки всех вопросов: они ссылаются на вопросы той же версии.
  insert into public.questions (id, version_id, section_id, category_id, text, hints,
    not_applicable, photo, note_required_below, position)
  select (question_map ->> id::text)::uuid, target, (section_map ->> section_id::text)::uuid,
    category_id, text, hints, not_applicable, photo, note_required_below, position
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
  where s.version_id = source and s.show_if_question_id is not null
    and t.id = (question_map ->> s.id::text)::uuid;
end $$;

-- Назначить опросник брендам. Опубликованный действует сразу (новые задания возьмут его
-- версию), неопубликованный — после первой публикации. Снять бренд нельзя: его переводят,
-- назначая другой опросник.
create function public.assign_questionnaire(questionnaire uuid, brand_ids uuid[]) returns void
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
    update public.brands set questionnaire_id = questionnaire, next_questionnaire_id = null
    where id = any (brand_ids) and questionnaire_id is distinct from questionnaire;
  else
    update public.brands set next_questionnaire_id = questionnaire
    where id = any (brand_ids) and questionnaire_id is distinct from questionnaire;
  end if;
end $$;

-- Новый опросник: пустой или копией версии другого. Создаётся черновиком версии 1.
create function public.create_questionnaire(
  name text, source_version uuid default null, brand_ids uuid[] default '{}'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  source public.questionnaire_versions;
  created uuid;
  draft uuid;
begin
  if not public.has_permission('questionnaires.manage') then
    raise exception 'Нет права вести опросники' using errcode = '42501';
  end if;
  if btrim(coalesce(name, '')) = '' then
    raise exception 'Введите название опросника' using errcode = '23514', hint = 'name_required';
  end if;
  if source_version is not null then
    select * into source from public.questionnaire_versions where id = source_version;
    if source.id is null then
      raise exception 'Версия для копии не найдена' using errcode = 'P0002';
    end if;
  end if;

  insert into public.questionnaires (name, copied_from_id)
  values (btrim(name), source.questionnaire_id)
  returning id into created;
  insert into public.questionnaire_versions (questionnaire_id, number)
  values (created, 1)
  returning id into draft;
  if source.id is not null then
    perform public.copy_version_content(source.id, draft);
  end if;
  perform public.assign_questionnaire(created, coalesce(brand_ids, '{}'));
  return created;
end $$;

-- Правка опросника: черновик есть — он и правится; нет — создаётся новая версия
-- с содержимым последней опубликованной. Возвращает id черновика.
create function public.edit_questionnaire(questionnaire uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  draft uuid;
  latest public.questionnaire_versions;
begin
  if not public.has_permission('questionnaires.manage') then
    raise exception 'Нет права вести опросники' using errcode = '42501';
  end if;
  -- Два одновременных нажатия «Редактировать» не создадут два черновика.
  perform 1 from public.questionnaires where id = questionnaire for update;
  if not found then
    raise exception 'Опросник не найден' using errcode = 'P0002';
  end if;
  select id into draft from public.questionnaire_versions
  where questionnaire_id = questionnaire and status = 'draft';
  if draft is not null then
    return draft;
  end if;
  select * into latest from public.questionnaire_versions
  where questionnaire_id = questionnaire
  order by number desc limit 1;
  insert into public.questionnaire_versions (questionnaire_id, number)
  values (questionnaire, coalesce(latest.number, 0) + 1)
  returning id into draft;
  if latest.id is not null then
    perform public.copy_version_content(latest.id, draft);
  end if;
  return draft;
end $$;

revoke execute on function
  public.brands_follow_publish(),
  public.copy_version_content(uuid, uuid),
  public.assign_questionnaire(uuid, uuid[]),
  public.create_questionnaire(text, uuid, uuid[]),
  public.edit_questionnaire(uuid)
from public, anon, authenticated;
grant execute on function
  public.assign_questionnaire(uuid, uuid[]),
  public.create_questionnaire(text, uuid, uuid[]),
  public.edit_questionnaire(uuid)
to authenticated;
