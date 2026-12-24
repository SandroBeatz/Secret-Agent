-- Отметки времени во время визита (#43): агент нажимает «Сел за стол», «Принесли меню» и т. д.,
-- приложение считает минуты между парой отметок и предлагает вариант вопроса на время.

-- ─── Отметки в отчёте ───────────────────────────────────────────────────────

-- Объект {отметка: ISO-время}. Ключи — только из списка, значения — строки.
create function public.valid_time_marks(marks jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(marks) = 'object'
    and not exists (
      select 1 from jsonb_each(marks) as m (key, value)
      where m.key not in ('seated', 'menu', 'order', 'drinks', 'bill')
        or jsonb_typeof(m.value) <> 'string'
        or length(m.value #>> '{}') > 64)
$$;

-- Проверку зовут роли, которые пишут отчёт: агент и сервер.
grant execute on function public.valid_time_marks(jsonb) to authenticated, service_role;

alter table public.reports
  add column time_marks jsonb not null default '{}'
    constraint reports_time_marks_valid check (public.valid_time_marks(time_marks));

-- Пишет агент, пока может править отчёт (политика reports_update: agent_can_edit). После
-- сдачи отметки не меняются так же, как остальные поля отчёта.
grant update (time_marks) on public.reports to authenticated;

-- ─── Вопрос на время в опроснике ────────────────────────────────────────────

-- {"from": отметка, "to": отметка, "steps": [{"max_minutes": N, "points": P}, ...]}.
-- Минуты ≤ max_minutes первого подходящего шага — предлагается вариант с баллом P,
-- иначе — вариант с наименьшим баллом.
create function public.valid_question_timer(timer jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select timer is null or (
    jsonb_typeof(timer) = 'object'
    and timer ->> 'from' in ('seated', 'menu', 'order', 'drinks', 'bill')
    and timer ->> 'to' in ('seated', 'menu', 'order', 'drinks', 'bill')
    and timer ->> 'from' <> timer ->> 'to'
    and jsonb_typeof(timer -> 'steps') = 'array'
    and not exists (
      select 1 from jsonb_array_elements(timer -> 'steps') as s (step)
      where jsonb_typeof(s.step) <> 'object'
        or jsonb_typeof(s.step -> 'max_minutes') is distinct from 'number'
        or jsonb_typeof(s.step -> 'points') is distinct from 'number'))
$$;

grant execute on function public.valid_question_timer(jsonb) to authenticated, service_role;

alter table public.questions
  add column timer jsonb
    constraint questions_timer_valid check (public.valid_question_timer(timer));

-- Копия версии переносит и связь вопроса с отметками.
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
    not_applicable, photo, note_required_below, position, lineage_id, timer)
  select (question_map ->> id::text)::uuid, target, (section_map ->> section_id::text)::uuid,
    category_id, text, hints, not_applicable, photo, note_required_below, position, lineage_id,
    timer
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

-- Черновик сохраняет и связь вопроса с отметками (q -> 'timer', null — нет связи).
create or replace function public.save_version_content(version uuid, content jsonb) returns void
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
    nullif(q -> 'timer', 'null'::jsonb) as timer,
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
    not_applicable, photo, note_required_below, position, timer)
  select id, version, section_id, category_id, text, hints, not_applicable, photo,
    note_required_below, position, timer
  from new_questions
  on conflict (id) do update set section_id = excluded.section_id,
    category_id = excluded.category_id, text = excluded.text, hints = excluded.hints,
    not_applicable = excluded.not_applicable, photo = excluded.photo,
    note_required_below = excluded.note_required_below, position = excluded.position,
    timer = excluded.timer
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

-- Публикация проверяет и вопросы на время: правила те же, что в конструкторе.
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
    -- Вопрос на время по отметкам (#43): шаги есть, идут по возрастанию минут, баллы шагов —
    -- среди вариантов вопроса. Совпадение отметок ловит проверка колонки.
    if exists (
      select 1 from public.questions q
      where q.version_id = new.id and q.timer is not null
        and (jsonb_array_length(coalesce(q.timer -> 'steps', '[]')) = 0
          or exists (
            select 1 from jsonb_array_elements(q.timer -> 'steps') with ordinality s (step, n)
            where coalesce((s.step ->> 'max_minutes')::numeric, 0) <= 0
              or not exists (select 1 from public.question_options o
                             where o.question_id = q.id
                               and o.points::numeric = (s.step ->> 'points')::numeric)
              or (s.n > 1 and (s.step ->> 'max_minutes')::numeric <=
                  ((q.timer -> 'steps' -> (s.n::int - 2)) ->> 'max_minutes')::numeric)))
    ) then
      raise exception 'У вопроса на время неверные шаги' using errcode = '23514',
        hint = 'timer_invalid';
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;
