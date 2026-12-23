-- Конструктор опросника (#14).
--
-- Черновик сохраняется сам по ходу правки, поэтому в нём бывают пустые названия и тексты:
-- их, как и вопросы без вариантов и условия на удалённые вопросы, ловит проверка публикации.

alter table public.sections drop constraint sections_title_check;
alter table public.questions drop constraint questions_text_check;

-- Условие на удалённый вопрос не пропадает молча: вопрос условия обнуляется, а список
-- вариантов остаётся. Такое «сломанное» условие скрывает вопрос и не даёт опубликовать версию.
alter table public.questions drop constraint questions_show_if;
alter table public.questions add constraint questions_show_if check (
  (show_if_question_id is null or show_if_option_ids is not null)
  and (show_if_question_id is null or show_if_question_id <> id)
);
alter table public.questions drop constraint questions_version_id_show_if_question_id_fkey;
alter table public.questions add constraint questions_version_id_show_if_question_id_fkey
  foreign key (version_id, show_if_question_id) references public.questions (version_id, id)
  on delete set null (show_if_question_id);

-- Проверки публикации. Подсказка (hint) говорит интерфейсу, что именно не так.
create or replace function public.versions_guard() returns trigger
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
    raise exception 'Опубликованную версию опросника нельзя изменить' using errcode = '23514',
      hint = 'published';
  end if;
  if new.status = 'published' then
    if not exists (select 1 from public.questions where version_id = new.id) then
      raise exception 'В версии нет вопросов' using errcode = '23514', hint = 'no_questions';
    end if;
    if exists (
      select 1 from public.sections s
      where s.version_id = new.id
        and (btrim(s.title, E' \t\n\r\u00a0') = ''
             or not exists (select 1 from public.questions q where q.section_id = s.id))
    ) then
      raise exception 'У раздела нет названия или вопросов' using errcode = '23514',
        hint = 'section_invalid';
    end if;
    if exists (select 1 from public.questions where version_id = new.id and btrim(text, E' \t\n\r\u00a0') = '') then
      raise exception 'У вопроса нет текста' using errcode = '23514', hint = 'question_empty';
    end if;
    if exists (
      select 1 from public.questions q
      where q.version_id = new.id
        and not exists (select 1 from public.question_options o where o.question_id = q.id)
    ) then
      raise exception 'У каждого вопроса должны быть варианты оценки' using errcode = '23514',
        hint = 'no_options';
    end if;
    if exists (
      select 1 from public.questions q
      where q.version_id = new.id and q.show_if_option_ids is not null
        and (q.show_if_question_id is null or cardinality(q.show_if_option_ids) = 0 or exists (
          select 1 from unnest(q.show_if_option_ids) as c (option_id)
          where not exists (
            select 1 from public.question_options o
            where o.id = c.option_id and o.question_id = q.show_if_question_id
          )
        ))
    ) then
      raise exception 'Условие вопроса ссылается на удалённый вопрос или варианты не того вопроса'
        using errcode = '23514', hint = 'condition_broken';
    end if;
    if exists (
      with recursive walk (start, current, path) as (
        select q.id, q.show_if_question_id, array[q.id]
        from public.questions q
        where q.version_id = new.id and q.show_if_question_id is not null
        union all
        select w.start, q.show_if_question_id, w.path || q.id
        from walk w join public.questions q on q.id = w.current
        where q.show_if_question_id is not null and not q.id = any (w.path)
      )
      select 1 from walk where current = start
    ) then
      raise exception 'Условия вопросов замкнуты в круг' using errcode = '23514',
        hint = 'condition_cycle';
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;

-- Копия переносит и сломанное условие: в копии оно останется сломанным, а не исчезнет.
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
  where s.version_id = source and s.show_if_option_ids is not null
    and t.id = (question_map ->> s.id::text)::uuid;
end $$;

-- Сохраняет черновик целиком: разделы по порядку, в них вопросы, в них варианты.
-- id задаёт интерфейс; чего нет в content, удаляется. Условие на вопрос, которого нет
-- в content, сохраняется сломанным (вопрос условия — null).
create function public.save_version_content(version uuid, content jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  current_status public.version_status;
begin
  if not public.has_permission('questionnaires.manage') then
    raise exception 'Нет права вести опросники' using errcode = '42501';
  end if;
  select status into current_status from public.questionnaire_versions
  where id = version for update;
  if not found then
    raise exception 'Версия не найдена' using errcode = 'P0002';
  end if;
  if current_status <> 'draft' then
    raise exception 'Опубликованную версию опросника нельзя изменить' using errcode = '23514',
      hint = 'published';
  end if;
  if jsonb_typeof(content) is distinct from 'array' then
    raise exception 'Содержимое версии — список разделов' using errcode = '22023';
  end if;

  -- Рабочие таблицы живут до конца вызова: в одной транзакции функцию зовут не раз.
  if to_regclass('pg_temp.new_sections') is not null then
    drop table pg_temp.new_sections, pg_temp.new_questions, pg_temp.new_options;
  end if;
  create temp table new_sections on commit drop as
  select (s ->> 'id')::uuid as id, coalesce(s ->> 'title', '') as title, (n - 1)::integer as position
  from jsonb_array_elements(content) with ordinality as e (s, n);

  create temp table new_questions on commit drop as
  select (q ->> 'id')::uuid as id, (s ->> 'id')::uuid as section_id,
    (q ->> 'category_id')::uuid as category_id, coalesce(q ->> 'text', '') as text,
    array(select jsonb_array_elements_text(coalesce(q -> 'hints', '[]'))) as hints,
    coalesce(q ->> 'not_applicable', 'forbidden')::public.not_applicable_rule as not_applicable,
    coalesce(q ->> 'photo', 'none')::public.photo_rule as photo,
    (q ->> 'note_required_below')::integer as note_required_below,
    (q ->> 'show_if_question_id')::uuid as show_if_question_id,
    case when q -> 'show_if_option_ids' is null or q -> 'show_if_option_ids' = 'null' then null
         else array(select jsonb_array_elements_text(q -> 'show_if_option_ids'))::uuid[] end
      as show_if_option_ids,
    (m - 1)::integer as position, q -> 'options' as options
  from jsonb_array_elements(content) as e (s),
    jsonb_array_elements(coalesce(s -> 'questions', '[]')) with ordinality as f (q, m);

  create temp table new_options on commit drop as
  select (o ->> 'id')::uuid as id, nq.id as question_id, (o ->> 'points')::integer as points,
    coalesce(o ->> 'label', '') as label, (k - 1)::integer as position
  from new_questions nq,
    jsonb_array_elements(coalesce(nq.options, '[]')) with ordinality as g (o, k);

  -- id из другой версии не принимаем: иначе строка чужого черновика молча поменялась бы
  -- или пропала из этого.
  if exists (select 1 from public.sections s join new_sections n on n.id = s.id
             where s.version_id <> version)
     or exists (select 1 from public.questions q join new_questions n on n.id = q.id
                where q.version_id <> version)
     or exists (select 1 from public.question_options o join new_options n on n.id = o.id
                join public.questions q on q.id = o.question_id
                where q.version_id <> version) then
    raise exception 'В черновике id из другой версии опросника' using errcode = '23514',
      hint = 'foreign_id';
  end if;

  -- Сначала снимаем условия: иначе удаление вопроса, на который они ссылаются, их сломает.
  update public.questions set show_if_question_id = null, show_if_option_ids = null
  where version_id = version and show_if_option_ids is not null;

  delete from public.question_options o using public.questions q
  where q.id = o.question_id and q.version_id = version
    and o.id not in (select id from new_options);
  delete from public.questions
  where version_id = version and id not in (select id from new_questions);
  delete from public.sections
  where version_id = version and id not in (select id from new_sections);

  insert into public.sections (id, version_id, title, position)
  select id, version, title, position from new_sections
  on conflict (id) do update set title = excluded.title, position = excluded.position
  where public.sections.version_id = version;

  insert into public.questions (id, version_id, section_id, category_id, text, hints,
    not_applicable, photo, note_required_below, position)
  select id, version, section_id, category_id, text, hints, not_applicable, photo,
    note_required_below, position
  from new_questions
  on conflict (id) do update set section_id = excluded.section_id,
    category_id = excluded.category_id, text = excluded.text, hints = excluded.hints,
    not_applicable = excluded.not_applicable, photo = excluded.photo,
    note_required_below = excluded.note_required_below, position = excluded.position
  where public.questions.version_id = version;

  insert into public.question_options (id, question_id, points, label, position)
  select id, question_id, points, label, position from new_options
  on conflict (id) do update set question_id = excluded.question_id, points = excluded.points,
    label = excluded.label, position = excluded.position
  where exists (select 1 from public.questions q
                where q.id = public.question_options.question_id and q.version_id = version);

  update public.questions t
  set show_if_question_id = case
        when nq.show_if_question_id in (select id from new_questions) then nq.show_if_question_id
      end,
      show_if_option_ids = nq.show_if_option_ids
  from new_questions nq
  where t.id = nq.id and t.version_id = version and nq.show_if_option_ids is not null;

  drop table pg_temp.new_sections, pg_temp.new_questions, pg_temp.new_options;
end $$;

revoke execute on function public.save_version_content(uuid, jsonb) from public, anon;
grant execute on function public.save_version_content(uuid, jsonb) to authenticated;
