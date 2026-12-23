-- Конструктор опросника (#14): сохранение черновика, сломанные условия, проверки публикации.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/builder.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.fails(statement text, state text, code text default null) returns void
language plpgsql as $$
declare
  got_hint text;
begin
  begin
    execute statement;
  exception when others then
    get stacked diagnostics got_hint = pg_exception_hint;
    if sqlstate <> state or (code is not null and got_hint is distinct from code) then
      raise exception 'Ожидался код % %, получен % % («%»): %',
        state, coalesce(code, ''), sqlstate, coalesce(got_hint, ''), sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидался код %, но запрос прошёл: %', state, statement;
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text, text)
to anon, authenticated;


-- Содержимое черновика для save_version_content. Id фиксированные, чтобы проверять, что они
-- сохраняются между сохранениями.
create function pg_temp.doc(with_condition boolean default true) returns jsonb
language sql as $$
  select jsonb_build_array(
    jsonb_build_object('id', 'b5000000-0000-0000-0000-000000000001', 'title', 'Вход',
      'questions', jsonb_build_array(
        jsonb_build_object('id', 'b6000000-0000-0000-0000-000000000001',
          'category_id', 'ca000000-0000-0000-0000-000000000001', 'text', 'Есть детская комната?',
          'hints', jsonb_build_array('Первая', 'Вторая'), 'not_applicable', 'forbidden',
          'photo', 'none', 'note_required_below', null,
          'show_if_question_id', null, 'show_if_option_ids', null,
          'options', jsonb_build_array(
            jsonb_build_object('id', 'b7000000-0000-0000-0000-000000000001', 'points', 3, 'label', 'Да'),
            jsonb_build_object('id', 'b7000000-0000-0000-0000-000000000002', 'points', 0, 'label', 'Нет'))),
        jsonb_build_object('id', 'b6000000-0000-0000-0000-000000000002',
          'category_id', 'ca000000-0000-0000-0000-000000000003', 'text', 'Чисто в детской',
          'hints', '[]'::jsonb, 'not_applicable', 'exclude', 'photo', 'optional',
          'note_required_below', 2,
          'show_if_question_id', case when with_condition then 'b6000000-0000-0000-0000-000000000001' end,
          'show_if_option_ids', case when with_condition
            then jsonb_build_array('b7000000-0000-0000-0000-000000000001') end,
          'options', jsonb_build_array(
            jsonb_build_object('id', 'b7000000-0000-0000-0000-000000000003', 'points', 3, 'label', ''),
            jsonb_build_object('id', 'b7000000-0000-0000-0000-000000000004', 'points', -5, 'label', 'Грязно'))))),
    jsonb_build_object('id', 'b5000000-0000-0000-0000-000000000002', 'title', 'Зал',
      'questions', jsonb_build_array(
        jsonb_build_object('id', 'b6000000-0000-0000-0000-000000000003',
          'category_id', 'ca000000-0000-0000-0000-000000000001', 'text', 'Встретили',
          'options', jsonb_build_array(
            jsonb_build_object('id', 'b7000000-0000-0000-0000-000000000005', 'points', 5, 'label', 'Да'))))))
$$;
grant execute on function pg_temp.doc(boolean) to authenticated;

-- ─── Права ───────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select set_config('test.q', public.create_questionnaire('Конструктор')::text, true);
select set_config('test.v', (select id::text from public.questionnaire_versions
  where questionnaire_id = current_setting('test.q')::uuid), true);

set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails(format('select public.save_version_content(%L, %L)',
  current_setting('test.v'), pg_temp.doc()), '42501');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails(format('select public.save_version_content(%L, %L)',
  current_setting('test.v'), pg_temp.doc()), '42501');
reset role;
set local role anon;
select pg_temp.fails(format('select public.save_version_content(%L, %L)',
  current_setting('test.v'), '[]'), '42501');
reset role;

-- ─── Сохранение черновика ────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails(format('select public.save_version_content(%L, %L)',
  gen_random_uuid(), '[]'), 'P0002');
select pg_temp.fails(format('select public.save_version_content(%L, %L)',
  current_setting('test.v'), '{}'), '22023');

select public.save_version_content(current_setting('test.v')::uuid, pg_temp.doc());
select pg_temp.ok((select array_agg(title order by position) from public.sections
  where version_id = current_setting('test.v')::uuid) = array['Вход', 'Зал'], 'разделы по порядку');
select pg_temp.ok((select array_agg(text order by position) from public.questions
  where section_id = 'b5000000-0000-0000-0000-000000000001') = array['Есть детская комната?', 'Чисто в детской'],
  'вопросы раздела по порядку');
select pg_temp.ok((select hints = array['Первая', 'Вторая'] from public.questions
  where id = 'b6000000-0000-0000-0000-000000000001'), 'подсказки');
select pg_temp.ok((select not_applicable = 'exclude' and photo = 'optional' and note_required_below = 2
    and show_if_question_id = 'b6000000-0000-0000-0000-000000000001'
    and show_if_option_ids = array['b7000000-0000-0000-0000-000000000001'::uuid]
  from public.questions where id = 'b6000000-0000-0000-0000-000000000002'), 'правила и условие');
select pg_temp.ok((select array_agg(points order by position) from public.question_options
  where question_id = 'b6000000-0000-0000-0000-000000000002') = array[3, -5], 'варианты по порядку');
select pg_temp.ok((select not_applicable = 'forbidden' and photo = 'none' and hints = '{}'
  from public.questions where id = 'b6000000-0000-0000-0000-000000000003'), 'значения по умолчанию');

-- Пустые названия и тексты в черновике сохраняются.
select public.save_version_content(current_setting('test.v')::uuid,
  jsonb_set(jsonb_set(pg_temp.doc(), '{0,title}', '""'), '{1,questions,0,text}', '"  "'));
select pg_temp.ok((select title = '' from public.sections
  where id = 'b5000000-0000-0000-0000-000000000001'), 'пустое название раздела в черновике');

-- Перестановка: зал первым, вопрос «Встретили» переехал во «Вход», вариант удалён.
select public.save_version_content(current_setting('test.v')::uuid, jsonb_build_array(
  jsonb_build_object('id', 'b5000000-0000-0000-0000-000000000002', 'title', 'Зал', 'questions', '[]'::jsonb),
  jsonb_build_object('id', 'b5000000-0000-0000-0000-000000000001', 'title', 'Вход',
    'questions', jsonb_build_array(
      (pg_temp.doc() -> 1 -> 'questions' -> 0),
      jsonb_set(pg_temp.doc() -> 0 -> 'questions' -> 0, '{options}',
        jsonb_build_array(pg_temp.doc() -> 0 -> 'questions' -> 0 -> 'options' -> 0)),
      (pg_temp.doc() -> 0 -> 'questions' -> 1)))));
select pg_temp.ok((select array_agg(title order by position) from public.sections
  where version_id = current_setting('test.v')::uuid) = array['Зал', 'Вход'], 'разделы переставлены');
select pg_temp.ok((select section_id = 'b5000000-0000-0000-0000-000000000001' and position = 0
  from public.questions where id = 'b6000000-0000-0000-0000-000000000003'), 'вопрос переехал в другой раздел');
select pg_temp.ok((select count(*) from public.question_options
  where question_id = 'b6000000-0000-0000-0000-000000000001') = 1, 'вариант удалён');
select pg_temp.ok((select show_if_question_id = 'b6000000-0000-0000-0000-000000000001'
  from public.questions where id = 'b6000000-0000-0000-0000-000000000002'), 'условие пережило перестановку');

-- Удалили вопрос, на который ссылается условие: условие остаётся сломанным.
select public.save_version_content(current_setting('test.v')::uuid, jsonb_build_array(
  jsonb_build_object('id', 'b5000000-0000-0000-0000-000000000001', 'title', 'Вход',
    'questions', jsonb_build_array(pg_temp.doc() -> 0 -> 'questions' -> 1))));
select pg_temp.ok((select show_if_question_id is null
    and show_if_option_ids = array['b7000000-0000-0000-0000-000000000001'::uuid]
  from public.questions where id = 'b6000000-0000-0000-0000-000000000002'), 'сломанное условие сохранено');
select pg_temp.ok((select count(*) from public.sections
  where version_id = current_setting('test.v')::uuid) = 1, 'раздел удалён');
select pg_temp.ok(not exists (select 1 from public.questions
  where id in ('b6000000-0000-0000-0000-000000000001', 'b6000000-0000-0000-0000-000000000003')),
  'вопросы удалены');
select pg_temp.fails(format('update public.questionnaire_versions set status = %L where id = %L',
  'published', current_setting('test.v')), '23514', 'condition_broken');

-- Чужой вопрос (из опубликованной версии seed) не перетянуть в свой черновик.
select pg_temp.fails(format('select public.save_version_content(%L, %L)', current_setting('test.v'),
  jsonb_build_array(jsonb_build_object('id', 'b5000000-0000-0000-0000-000000000001', 'title', 'Вход',
    'questions', jsonb_build_array(jsonb_set(pg_temp.doc() -> 0 -> 'questions' -> 0, '{id}',
      to_jsonb((select id::text from public.questions
        where version_id = 'a1000000-0000-0000-0000-000000000001' limit 1))))))), '23514');
select pg_temp.ok((select count(*) from public.questions
  where version_id = 'a1000000-0000-0000-0000-000000000001' and text = 'Есть детская комната?') = 0,
  'вопрос опубликованной версии не изменён');

-- ─── Проверки публикации ─────────────────────────────────────────────────────

create function pg_temp.publish_fails(content jsonb, code text) returns void
language plpgsql as $$
begin
  perform public.save_version_content(current_setting('test.v')::uuid, content);
  perform pg_temp.fails(format('update public.questionnaire_versions set status = %L where id = %L',
    'published', current_setting('test.v')), '23514', code);
end $$;
grant execute on function pg_temp.publish_fails(jsonb, text) to authenticated;

select pg_temp.publish_fails('[]', 'no_questions');
select pg_temp.publish_fails(jsonb_set(pg_temp.doc(), '{1,title}', '" "'), 'section_invalid');
select pg_temp.publish_fails(pg_temp.doc() || jsonb_build_array(jsonb_build_object(
  'id', 'b5000000-0000-0000-0000-000000000003', 'title', 'Пустой', 'questions', '[]'::jsonb)),
  'section_invalid');
select pg_temp.publish_fails(jsonb_set(pg_temp.doc(), '{1,questions,0,text}', '""'), 'question_empty');
select pg_temp.publish_fails(jsonb_set(pg_temp.doc(), '{1,questions,0,options}', '[]'), 'no_options');
select pg_temp.publish_fails(jsonb_set(pg_temp.doc(), '{0,questions,1,show_if_option_ids}', '[]'),
  'condition_broken');
select pg_temp.publish_fails(jsonb_set(pg_temp.doc(), '{0,questions,1,show_if_option_ids}',
  '["b7000000-0000-0000-0000-000000000005"]'), 'condition_broken');
-- Круг: 1 зависит от 2, 2 — от 1.
select pg_temp.publish_fails(jsonb_set(jsonb_set(pg_temp.doc(),
  '{0,questions,0,show_if_question_id}', '"b6000000-0000-0000-0000-000000000002"'),
  '{0,questions,0,show_if_option_ids}', '["b7000000-0000-0000-0000-000000000003"]'), 'condition_cycle');
-- Круг через три вопроса.
select pg_temp.publish_fails(jsonb_set(jsonb_set(jsonb_set(jsonb_set(pg_temp.doc(),
  '{0,questions,0,show_if_question_id}', '"b6000000-0000-0000-0000-000000000003"'),
  '{0,questions,0,show_if_option_ids}', '["b7000000-0000-0000-0000-000000000005"]'),
  '{1,questions,0,show_if_question_id}', '"b6000000-0000-0000-0000-000000000002"'),
  '{1,questions,0,show_if_option_ids}', '["b7000000-0000-0000-0000-000000000003"]'), 'condition_cycle');

-- Цепочка без круга публикуется.
select public.save_version_content(current_setting('test.v')::uuid, jsonb_set(jsonb_set(pg_temp.doc(),
  '{1,questions,0,show_if_question_id}', '"b6000000-0000-0000-0000-000000000002"'),
  '{1,questions,0,show_if_option_ids}', '["b7000000-0000-0000-0000-000000000003"]'));
update public.questionnaire_versions set status = 'published' where id = current_setting('test.v')::uuid;
select pg_temp.ok((select status = 'published' from public.questionnaire_versions
  where id = current_setting('test.v')::uuid), 'исправленная версия публикуется');
select pg_temp.fails(format('select public.save_version_content(%L, %L)',
  current_setting('test.v'), pg_temp.doc()), '23514', 'published');

-- ─── Сломанное условие при прямом удалении и в копии ─────────────────────────

select set_config('test.v2', public.edit_questionnaire(current_setting('test.q')::uuid)::text, true);
select set_config('test.target', (select show_if_question_id::text from public.questions
  where version_id = current_setting('test.v2')::uuid and show_if_question_id is not null
    and text = 'Чисто в детской'), true);
delete from public.questions where id = current_setting('test.target')::uuid;
select pg_temp.ok((select show_if_question_id is null and cardinality(show_if_option_ids) = 1
  from public.questions where version_id = current_setting('test.v2')::uuid and text = 'Чисто в детской'),
  'прямое удаление вопроса оставляет условие сломанным');

select set_config('test.q3', public.create_questionnaire('Копия черновика',
  current_setting('test.v2')::uuid)::text, true);
select pg_temp.ok((select show_if_question_id is null and show_if_option_ids is not null
  from public.questions q join public.questionnaire_versions v on v.id = q.version_id
  where v.questionnaire_id = current_setting('test.q3')::uuid and q.text = 'Чисто в детской'),
  'копия переносит сломанное условие');

-- Черновик можно удалить («Отменить»), опубликованную версию — нет.
delete from public.questionnaire_versions where id = current_setting('test.v2')::uuid;
select pg_temp.ok(not exists (select 1 from public.questionnaire_versions
  where id = current_setting('test.v2')::uuid), 'черновик удалён');
select pg_temp.ok(not exists (select 1 from public.questions
  where version_id = current_setting('test.v2')::uuid), 'с черновиком удалено содержимое');
select pg_temp.fails(format('delete from public.questionnaire_versions where id = %L',
  current_setting('test.v')), '23514');

reset role;
rollback;

\echo 'builder tests: ok'
