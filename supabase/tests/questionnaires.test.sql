-- Опросники (#13): копия, черновик новой версии, назначение брендам, версии заданий и отчётов.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/questionnaires.test.sql (на базе с seed.sql, всё откатывается)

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

-- Содержимое версии одной строкой: разделы, вопросы, варианты и условия без id.
create function pg_temp.shape(version uuid) returns text
language sql as $$
  select string_agg(line, ' | ' order by line collate "C") from (
    select s.position || '.' || q.position || ' ' || s.title || ' / ' || q.text || ' [' ||
      q.category_id || ' ' || q.not_applicable || ' ' || q.photo || ' ' ||
      coalesce(q.note_required_below::text, '-') || ' ' || array_to_string(q.hints, ';') || '] ' ||
      (select string_agg(o.points || ':' || o.label, ',' order by o.position)
       from public.question_options o where o.question_id = q.id) ||
      coalesce(' if ' || c.text || ' in ' || (
        select string_agg(o.label, ',' order by o.label collate "C")
        from public.question_options o where o.id = any (q.show_if_option_ids)), '') as line
    from public.questions q
    join public.sections s on s.id = q.section_id
    left join public.questions c on c.id = q.show_if_question_id
    where q.version_id = version
  ) x
$$;
grant execute on function pg_temp.shape(uuid) to authenticated;

-- Опубликованная версия seed — v1 опросника «Пример: ресторан», на нём все три бренда.

-- ─── Права ───────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.create_questionnaire('Куратор')$q$, '42501');
select pg_temp.fails($q$select public.edit_questionnaire('a0000000-0000-0000-0000-000000000001')$q$, '42501');
select pg_temp.fails($q$select public.assign_questionnaire('a0000000-0000-0000-0000-000000000001',
  '{b0000000-0000-0000-0000-000000000001}')$q$, '42501');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.create_questionnaire('Агент')$q$, '42501');
reset role;
set local role anon;
select pg_temp.fails($q$select public.create_questionnaire('Гость')$q$, '42501');
reset role;

-- ─── Копия ───────────────────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

select pg_temp.fails($q$select public.create_questionnaire('  ')$q$, '23514', 'name_required');
select pg_temp.fails($q$select public.create_questionnaire('Копия', gen_random_uuid())$q$, 'P0002');

select public.create_questionnaire(' Скайберри ', 'a1000000-0000-0000-0000-000000000001',
  '{b0000000-0000-0000-0000-000000000003}') as copy \gset

select pg_temp.ok((select name = 'Скайберри' and copied_from_id = 'a0000000-0000-0000-0000-000000000001'
  from public.questionnaires where id = :'copy'), 'копия: название без пробелов и откуда скопирована');
select id as copy_v1 from public.questionnaire_versions where questionnaire_id = :'copy' \gset
select pg_temp.ok((select number = 1 and status = 'draft' from public.questionnaire_versions
  where id = :'copy_v1'), 'копия — черновик версии 1');
select pg_temp.ok(pg_temp.shape(:'copy_v1') = pg_temp.shape('a1000000-0000-0000-0000-000000000001'),
  'копия совпадает с исходной версией: разделы, вопросы, подсказки, варианты, условие');
select pg_temp.ok(not exists (
  select 1 from public.questions q where q.version_id = :'copy_v1'
    and (q.show_if_question_id is not null and not exists (
      select 1 from public.questions c where c.id = q.show_if_question_id and c.version_id = :'copy_v1'))),
  'условие копии ссылается на вопрос копии, а не исходника');
select pg_temp.ok(not exists (
  select 1 from public.questions q, unnest(q.show_if_option_ids) as c (option_id)
  where q.version_id = :'copy_v1' and not exists (
    select 1 from public.question_options o where o.id = c.option_id and o.question_id = q.show_if_question_id)),
  'варианты условия копии — варианты вопроса копии');

-- Бренд копии переходит на неё только после публикации.
select pg_temp.ok((select questionnaire_id = 'a0000000-0000-0000-0000-000000000001'
    and next_questionnaire_id = :'copy'
  from public.brands where id = 'b0000000-0000-0000-0000-000000000003'),
  'черновик: бренд остаётся на прежнем опроснике и ждёт публикации');

-- Копия правится независимо.
update public.questions set text = 'Чистота крыльца'
where version_id = :'copy_v1' and text = 'Чистота входной группы';
delete from public.question_options o using public.questions q
where o.question_id = q.id and q.version_id = :'copy_v1' and q.text = 'Подача меню' and o.points = 5;
select pg_temp.ok(exists (select 1 from public.questions
  where version_id = 'a1000000-0000-0000-0000-000000000001' and text = 'Чистота входной группы'),
  'правка копии не трогает исходник');
select pg_temp.ok((select count(*) from public.question_options
  where question_id = 'a3000000-0000-0000-0000-000000000003') = 4, 'варианты исходника на месте');

update public.questionnaire_versions set status = 'published' where id = :'copy_v1';
select pg_temp.ok((select questionnaire_id = :'copy' and next_questionnaire_id is null
  from public.brands where id = 'b0000000-0000-0000-0000-000000000003'),
  'после публикации бренд переходит на копию');
select pg_temp.ok((select questionnaire_id = 'a0000000-0000-0000-0000-000000000001'
  from public.brands where id = 'b0000000-0000-0000-0000-000000000002'), 'другой бренд не тронут');

-- Пустой опросник.
select public.create_questionnaire('С нуля') as blank \gset
select pg_temp.ok((select count(*) = 1 and bool_and(status = 'draft')
  from public.questionnaire_versions where questionnaire_id = :'blank'), 'новый опросник — пустой черновик');
select pg_temp.ok(not exists (select 1 from public.sections s join public.questionnaire_versions v
  on v.id = s.version_id where v.questionnaire_id = :'blank'), 'в новом опроснике нет разделов');

-- ─── Назначение брендам ──────────────────────────────────────────────────────

select pg_temp.fails(format($q$select public.assign_questionnaire(%L, '{b0000000-0000-0000-0000-0000000000ff}')$q$,
  :'copy'), 'P0002');
select pg_temp.fails($q$select public.assign_questionnaire(gen_random_uuid(), '{}')$q$, 'P0002');
select public.assign_questionnaire(:'copy',
  '{b0000000-0000-0000-0000-000000000001,b0000000-0000-0000-0000-000000000002}');
select pg_temp.ok((select count(*) from public.brands where questionnaire_id = :'copy') = 3,
  'опубликованный опросник назначается нескольким брендам сразу');
select public.assign_questionnaire(:'blank', '{b0000000-0000-0000-0000-000000000001}');
select pg_temp.ok((select questionnaire_id = :'copy' and next_questionnaire_id = :'blank'
  from public.brands where id = 'b0000000-0000-0000-0000-000000000001'),
  'неопубликованный опросник ждёт публикации, бренд пока на прежнем');
select public.assign_questionnaire('a0000000-0000-0000-0000-000000000001', '{b0000000-0000-0000-0000-000000000001}');
select pg_temp.ok((select questionnaire_id = 'a0000000-0000-0000-0000-000000000001' and next_questionnaire_id is null
  from public.brands where id = 'b0000000-0000-0000-0000-000000000001'),
  'назначение опубликованного отменяет ожидание другого');

-- ─── Правка опубликованного: черновик новой версии ───────────────────────────

select public.edit_questionnaire('a0000000-0000-0000-0000-000000000001') as v2 \gset
select pg_temp.ok((select number = 2 and status = 'draft' from public.questionnaire_versions where id = :'v2'),
  'правка опубликованного создаёт черновик версии 2');
select pg_temp.ok(pg_temp.shape(:'v2') = pg_temp.shape('a1000000-0000-0000-0000-000000000001'),
  'черновик начинается с содержимого опубликованной версии');
select pg_temp.ok(public.edit_questionnaire('a0000000-0000-0000-0000-000000000001') = :'v2',
  'повторная правка открывает тот же черновик');
select pg_temp.fails(format($q$select public.edit_questionnaire(%L)$q$, gen_random_uuid()), 'P0002');
select pg_temp.ok(public.edit_questionnaire(:'blank') = (select id from public.questionnaire_versions
  where questionnaire_id = :'blank'), 'у неопубликованного правится его черновик');

update public.questions set text = 'Чистота зеркал и раковин'
where version_id = :'v2' and text = 'Чистота зеркал';
select pg_temp.fails($q$update public.questions set text = 'x'
  where id = 'a3000000-0000-0000-0000-000000000006'$q$, '23514');

-- ─── Версии заданий и отчётов ────────────────────────────────────────────────
reset role;

-- Задание текущего периода, созданное после публикации v2, остаётся на v1:
-- новая версия действует со следующего периода.
update public.questionnaire_versions set status = 'published' where id = :'v2';
insert into public.locations (id, city_id, brand_id, address) values
  ('10c00000-0000-0000-0000-0000000000f1', 'c0000000-0000-0000-0000-000000000002',
   'b0000000-0000-0000-0000-000000000001', 'ул. Версионная, 2');
insert into public.assignments (period_id, location_id)
select id, '10c00000-0000-0000-0000-0000000000f1' from public.periods
where starts_on <= (now() at time zone 'Asia/Bishkek')::date
order by starts_on desc limit 1
returning questionnaire_version_id as current_version \gset
select pg_temp.ok(:'current_version' = 'a1000000-0000-0000-0000-000000000001',
  'задание текущего периода берёт версию, действовавшую на его начало');

select (public.ensure_period(((now() at time zone 'Asia/Bishkek') + interval '20 days')::date)).id as next_period \gset
insert into public.assignments (period_id, location_id)
values (:'next_period', '10c00000-0000-0000-0000-0000000000f1')
returning questionnaire_version_id as next_version \gset
select pg_temp.ok(:'next_version' = :'v2', 'задание следующего периода берёт новую версию');

-- Начатые отчёты остаются на своей версии.
insert into public.reports (assignment_id) values ((select id from public.assignments
  where location_id = '10c00000-0000-0000-0000-0000000000f1' and questionnaire_version_id <> :'v2'));
select pg_temp.ok((select r.questionnaire_version_id = 'a1000000-0000-0000-0000-000000000001'
  from public.reports r join public.assignments a on a.id = r.assignment_id
  where a.location_id = '10c00000-0000-0000-0000-0000000000f1'),
  'отчёт, начатый после публикации v2, заполняется по версии задания (v1)');
select pg_temp.ok(not exists (
  select 1 from public.reports r join public.assignments a on a.id = r.assignment_id
  where r.questionnaire_version_id <> a.questionnaire_version_id), 'отчёты на версии своего задания');
select pg_temp.fails(format($q$update public.reports set questionnaire_version_id = %L$q$, :'v2'), '23514');

-- Опубликованную версию не удалить.
select pg_temp.fails($q$delete from public.questionnaire_versions
  where id = 'a1000000-0000-0000-0000-000000000001'$q$, '23514');


-- ─── Ответы по старой версии после публикации новой ──────────────────────────

select r.id as old_report from public.reports r join public.assignments a on a.id = r.assignment_id
where a.location_id = '10c00000-0000-0000-0000-0000000000f1' \gset
insert into public.answers (report_id, question_id, option_id) values
  (:'old_report', 'a3000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000013');
select pg_temp.ok(exists (select 1 from public.answers where report_id = :'old_report'),
  'отчёт по v1 принимает ответы на вопросы v1 и после публикации v2');
select id as v2_question from public.questions where version_id = :'v2' and position = 1
  and section_id in (select id from public.sections where version_id = :'v2' and position = 1) \gset
select pg_temp.fails(format($q$insert into public.answers (report_id, question_id) values (%L, %L)$q$,
  :'old_report', :'v2_question'), '23514');

-- ─── Повторная правка после публикации: v3 из v2, а не из v1 ─────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.edit_questionnaire('a0000000-0000-0000-0000-000000000001') as v3 \gset
select pg_temp.ok((select number = 3 and status = 'draft' from public.questionnaire_versions where id = :'v3'),
  'правка после публикации v2 создаёт черновик v3');
select pg_temp.ok(pg_temp.shape(:'v3') = pg_temp.shape(:'v2'), 'v3 начинается с содержимого v2');
select pg_temp.ok(pg_temp.shape(:'v3') <> pg_temp.shape('a1000000-0000-0000-0000-000000000001'),
  'v3 не повторяет v1');
select pg_temp.ok(public.edit_questionnaire('a0000000-0000-0000-0000-000000000001') = :'v3',
  'последняя версия — черновик: правка открывает его, а не создаёт v4');
select pg_temp.ok((select count(*) from public.questionnaire_versions
  where questionnaire_id = 'a0000000-0000-0000-0000-000000000001') = 3, 'версий ровно три');

-- ─── Копия черновика с несколькими условиями ─────────────────────────────────

select public.create_questionnaire('Условия') as cond \gset
select id as cond_v1 from public.questionnaire_versions where questionnaire_id = :'cond' \gset
insert into public.sections (id, version_id, title, position) values
  ('d2000000-0000-0000-0000-000000000001', :'cond_v1', 'Зал', 1),
  ('d2000000-0000-0000-0000-000000000002', :'cond_v1', 'Кухня', 2);
insert into public.questions (id, version_id, section_id, category_id, text, not_applicable, position) values
  ('d3000000-0000-0000-0000-000000000001', :'cond_v1', 'd2000000-0000-0000-0000-000000000001',
   'ca000000-0000-0000-0000-000000000001', 'Ждали стол', 'forbidden', 1),
  ('d3000000-0000-0000-0000-000000000002', :'cond_v1', 'd2000000-0000-0000-0000-000000000001',
   'ca000000-0000-0000-0000-000000000001', 'Извинились за ожидание', 'max', 2),
  ('d3000000-0000-0000-0000-000000000003', :'cond_v1', 'd2000000-0000-0000-0000-000000000002',
   'ca000000-0000-0000-0000-000000000002', 'Предложили комплимент', 'exclude', 1),
  ('d3000000-0000-0000-0000-000000000004', :'cond_v1', 'd2000000-0000-0000-0000-000000000002',
   'ca000000-0000-0000-0000-000000000003', 'Стол протёрли', 'forbidden', 2);
insert into public.question_options (id, question_id, points, label, position) values
  ('d4000000-0000-0000-0000-000000000011', 'd3000000-0000-0000-0000-000000000001', 0, 'Нет', 1),
  ('d4000000-0000-0000-0000-000000000012', 'd3000000-0000-0000-0000-000000000001', -2, 'Да, дольше 10 минут', 2),
  ('d4000000-0000-0000-0000-000000000013', 'd3000000-0000-0000-0000-000000000001', -5, 'Да, дольше 20 минут', 3),
  ('d4000000-0000-0000-0000-000000000021', 'd3000000-0000-0000-0000-000000000002', 0, 'Нет', 1),
  ('d4000000-0000-0000-0000-000000000022', 'd3000000-0000-0000-0000-000000000002', 3, 'Да', 2),
  ('d4000000-0000-0000-0000-000000000031', 'd3000000-0000-0000-0000-000000000003', 0, 'Нет', 1),
  ('d4000000-0000-0000-0000-000000000032', 'd3000000-0000-0000-0000-000000000003', 5, 'Да', 2),
  ('d4000000-0000-0000-0000-000000000041', 'd3000000-0000-0000-0000-000000000004', 0, 'Нет', 1),
  ('d4000000-0000-0000-0000-000000000042', 'd3000000-0000-0000-0000-000000000004', 1, 'Да', 2);
-- Цепочка: 2 — если в 1 выбран отрицательный вариант (два варианта, порядок важен);
-- 3 — если во 2 «Да»; 4 — если в 1 «Нет».
update public.questions set show_if_question_id = 'd3000000-0000-0000-0000-000000000001',
  show_if_option_ids = '{d4000000-0000-0000-0000-000000000013,d4000000-0000-0000-0000-000000000012}'
where id = 'd3000000-0000-0000-0000-000000000002';
update public.questions set show_if_question_id = 'd3000000-0000-0000-0000-000000000002',
  show_if_option_ids = '{d4000000-0000-0000-0000-000000000022}'
where id = 'd3000000-0000-0000-0000-000000000003';
update public.questions set show_if_question_id = 'd3000000-0000-0000-0000-000000000001',
  show_if_option_ids = '{d4000000-0000-0000-0000-000000000011}'
where id = 'd3000000-0000-0000-0000-000000000004';

-- Копия черновика (не опубликованной версии).
select public.create_questionnaire('Условия, копия', :'cond_v1') as cond_copy \gset
select id as cond_copy_v1 from public.questionnaire_versions where questionnaire_id = :'cond_copy' \gset
select pg_temp.ok((select copied_from_id = :'cond' from public.questionnaires where id = :'cond_copy'),
  'копия черновика помнит исходный опросник');
select pg_temp.ok(pg_temp.shape(:'cond_copy_v1') = pg_temp.shape(:'cond_v1'),
  'копия черновика: все условия и отрицательные варианты на месте');
select pg_temp.ok((select count(*) from public.questions
  where version_id = :'cond_copy_v1' and show_if_question_id is not null) = 3, 'три условия скопированы');
select pg_temp.ok(not exists (
  select 1 from public.questions q
  where q.version_id = :'cond_copy_v1'
    -- Сравниваем с id исходника, а не с префиксом: случайный id может начаться с «d3».
    and (q.id in (select id from public.questions where version_id = :'cond_v1')
         or q.show_if_question_id in (select id from public.questions where version_id = :'cond_v1')
         or exists (select 1 from unnest(q.show_if_option_ids) c (o)
                    join public.question_options src on src.id = c.o
                    join public.questions sq on sq.id = src.question_id
                    where sq.version_id = :'cond_v1'))),
  'в копии нет ссылок на вопросы и варианты исходника');
-- Порядок вариантов условия сохраняется и указывает на те же по смыслу варианты.
select pg_temp.ok((
  select array_agg(o.label order by c.n) = '{"Да, дольше 20 минут","Да, дольше 10 минут"}'
    and bool_and(o.points < 0)
  from public.questions q, unnest(q.show_if_option_ids) with ordinality c (option_id, n)
  join public.question_options o on o.id = c.option_id
  where q.version_id = :'cond_copy_v1' and q.text = 'Извинились за ожидание'),
  'условие на отрицательные варианты указывает на варианты копии в прежнем порядке');
select pg_temp.ok(not exists (
  select 1 from public.questions q, unnest(q.show_if_option_ids) as c (option_id)
  where q.version_id = :'cond_copy_v1' and not exists (
    select 1 from public.question_options o where o.id = c.option_id and o.question_id = q.show_if_question_id)),
  'каждый вариант условия — вариант вопроса-условия копии');
-- Копия проходит проверки публикации, исходный черновик не тронут.
update public.questionnaire_versions set status = 'published' where id = :'cond_copy_v1';
select pg_temp.ok((select status = 'draft' from public.questionnaire_versions where id = :'cond_v1'),
  'публикация копии не публикует исходный черновик');
select pg_temp.ok((select count(*) from public.questions where version_id = :'cond_v1'
  and show_if_question_id::text like 'd3%') = 3, 'условия исходника на своих вопросах');

-- Правка опубликованной копии с условиями: черновик v2 с перенесёнными условиями.
select public.edit_questionnaire(:'cond_copy') as cond_copy_v2 \gset
select pg_temp.ok(pg_temp.shape(:'cond_copy_v2') = pg_temp.shape(:'cond_copy_v1'),
  'новая версия переносит условия');
select pg_temp.ok(not exists (
  select 1 from public.questions q
  where q.version_id = :'cond_copy_v2' and q.show_if_question_id is not null
    and not exists (select 1 from public.questions c
                    where c.id = q.show_if_question_id and c.version_id = :'cond_copy_v2')),
  'условия новой версии ссылаются на её вопросы');

-- Копия пустой версии.
select id as blank_v1 from public.questionnaire_versions where questionnaire_id = :'blank' \gset
select public.create_questionnaire('Пустая копия', :'blank_v1', null) as empty_copy \gset
select pg_temp.ok((select count(*) = 1 and bool_and(status = 'draft' and number = 1)
  from public.questionnaire_versions where questionnaire_id = :'empty_copy'), 'копия пустой версии — пустой черновик v1');
select pg_temp.ok(not exists (select 1 from public.sections s join public.questionnaire_versions v
  on v.id = s.version_id where v.questionnaire_id = :'empty_copy'), 'в копии пустой версии нет разделов');
select pg_temp.fails(format($q$update public.questionnaire_versions set status = 'published'
  where questionnaire_id = %L$q$, :'empty_copy'), '23514');

-- ─── Права: чтение черновиков и служебные функции ────────────────────────────

select pg_temp.fails(format($q$select public.copy_version_content(%L, %L)$q$, :'cond_v1', :'cond_copy_v2'),
  '42501');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(not exists (select 1 from public.questionnaire_versions where id = :'cond_v1'),
  'агент не видит черновик');
select pg_temp.ok(not exists (select 1 from public.questions where version_id = :'cond_copy_v2'),
  'агент не видит вопросы черновика новой версии');
select pg_temp.ok(exists (select 1 from public.questions where version_id = :'cond_copy_v1'),
  'агент видит вопросы опубликованной копии');
select pg_temp.fails(format($q$select public.edit_questionnaire(%L)$q$, :'cond_copy'), '42501');
select pg_temp.fails(format($q$select public.assign_questionnaire(%L, '{b0000000-0000-0000-0000-000000000001}')$q$,
  :'cond_copy'), '42501');
select pg_temp.fails(format($q$select public.create_questionnaire('Агент', %L)$q$, :'cond_v1'), '42501');
update public.brands set next_questionnaire_id = :'cond' where id = 'b0000000-0000-0000-0000-000000000001';
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(not exists (select 1 from public.sections where version_id = :'cond_v1'),
  'куратор не видит разделы черновика');
update public.brands set next_questionnaire_id = :'cond', questionnaire_id = :'cond_copy'
where id = 'b0000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.ok((select questionnaire_id = 'a0000000-0000-0000-0000-000000000001' and next_questionnaire_id is null
  from public.brands where id = 'b0000000-0000-0000-0000-000000000001'),
  'агент и куратор не меняют опросник бренда напрямую');
set local role anon;
select pg_temp.fails(format($q$select public.edit_questionnaire(%L)$q$, :'cond_copy'), '42501');
select pg_temp.fails(format($q$select public.assign_questionnaire(%L, '{}')$q$, :'cond_copy'), '42501');
select pg_temp.fails('select count(*) from public.questionnaire_versions', '42501');
reset role;

-- ─── Публикация и переход нескольких брендов ─────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
-- Капито ждёт «Условия», потом его же отдают новой копии — ждёт копию.
-- Скайберри ждёт «Условия». Нават — на опубликованном, копия ему назначена.
select public.assign_questionnaire(:'cond', '{b0000000-0000-0000-0000-000000000002,b0000000-0000-0000-0000-000000000003}');
select public.create_questionnaire('Сетевой', 'a1000000-0000-0000-0000-000000000001',
  '{b0000000-0000-0000-0000-000000000001,b0000000-0000-0000-0000-000000000002}') as net \gset
select pg_temp.ok((select next_questionnaire_id = :'net' from public.brands
  where id = 'b0000000-0000-0000-0000-000000000002'), 'новое назначение заменяет прежнее ожидание');
update public.questionnaire_versions set status = 'published' where questionnaire_id = :'net';
select pg_temp.ok((select count(*) from public.brands where questionnaire_id = :'net'
  and next_questionnaire_id is null and id in ('b0000000-0000-0000-0000-000000000001',
  'b0000000-0000-0000-0000-000000000002')) = 2, 'после публикации оба ждавших бренда на новом опроснике');
select pg_temp.ok((select questionnaire_id <> :'net' and next_questionnaire_id = :'cond'
  from public.brands where id = 'b0000000-0000-0000-0000-000000000003'),
  'бренд, ждущий другой опросник, не переходит и продолжает ждать');
-- Публикация следующей версии не трогает бренды.
select public.edit_questionnaire(:'net') as net_v2 \gset
reset role;
update public.questionnaire_versions set status = 'published' where id = :'net_v2';
select pg_temp.ok((select questionnaire_id <> :'net' and next_questionnaire_id = :'cond'
  from public.brands where id = 'b0000000-0000-0000-0000-000000000003'), 'публикация v2 не переводит чужие бренды');
update public.questionnaire_versions set status = 'published' where id = :'cond_v1';
select pg_temp.ok((select questionnaire_id = :'cond' and next_questionnaire_id is null
  from public.brands where id = 'b0000000-0000-0000-0000-000000000003'),
  'бренд переходит, когда публикуется ожидаемый им опросник');

-- Назначение бренду, уже стоящему на опроснике, ничего не меняет.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.assign_questionnaire(:'net', '{b0000000-0000-0000-0000-000000000001}');
select pg_temp.ok((select questionnaire_id = :'net' and next_questionnaire_id is null
  from public.brands where id = 'b0000000-0000-0000-0000-000000000001'), 'повторное назначение — без изменений');
select public.assign_questionnaire(:'net', null);
reset role;

-- ─── Версия задания на границе периода (полночь 16-го по Бишкеку) ────────────

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.create_questionnaire('Периоды', 'a1000000-0000-0000-0000-000000000001') as per \gset
select id as per_v1 from public.questionnaire_versions where questionnaire_id = :'per' \gset
update public.questionnaire_versions set status = 'published', published_at = '2030-01-05 12:00+06'
where id = :'per_v1';
select public.edit_questionnaire(:'per') as per_v2 \gset
-- За секунду до полуночи 16 марта по Бишкеку.
update public.questionnaire_versions set status = 'published', published_at = '2030-03-15 23:59:59+06'
where id = :'per_v2';
select public.edit_questionnaire(:'per') as per_v3 \gset
-- Ровно в полночь 16 марта по Бишкеку (15 марта 18:00 UTC).
update public.questionnaire_versions set status = 'published', published_at = '2030-03-15 18:00:00+00'
where id = :'per_v3';
reset role;
insert into public.brands (id, name, questionnaire_id) values
  ('b0000000-0000-0000-0000-0000000000e1', 'Бренд периодов', :'per');
insert into public.locations (id, city_id, brand_id, address, curator_id) values
  ('10c00000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-0000000000e1', 'ул. Граничная, 1', '20000000-0000-0000-0000-000000000001');
create temp table per_cases (day date, expected text);
insert into per_cases values
  ('2029-12-20', :'per_v1'), ('2030-01-01', :'per_v1'), ('2030-01-16', :'per_v1'),
  ('2030-02-28', :'per_v1'), ('2030-03-01', :'per_v1'), ('2030-03-16', :'per_v2'),
  ('2030-04-01', :'per_v3'), ('2030-02-15', :'per_v1');
insert into public.assignments (period_id, location_id)
select (public.ensure_period(day)).id, '10c00000-0000-0000-0000-0000000000e1' from per_cases;
select pg_temp.ok(not exists (
  select 1 from per_cases c
  join public.periods p on p.starts_on = (public.ensure_period(c.day)).starts_on
  join public.assignments a on a.period_id = p.id and a.location_id = '10c00000-0000-0000-0000-0000000000e1'
  where a.questionnaire_version_id::text <> c.expected),
  'версия задания: первая до её публикации; v2 (за секунду до полуночи 16-го) — с 16-го; v3 (в полночь) — с 1-го');
select pg_temp.ok((select count(*) from public.assignments
  where location_id = '10c00000-0000-0000-0000-0000000000e1') = 8, 'все восемь заданий созданы');

-- ─── Отмена ожидания назначением текущего опросника ──────────────────────────
-- Бренд на опубликованном «Сетевом» ждёт неопубликованный «Новый». Админ передумал и
-- снова назначает бренду «Сетевой»: последнее назначение должно действовать,
-- ожидание снимается, и публикация «Нового» бренд не переводит.

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.create_questionnaire('Новый', 'a1000000-0000-0000-0000-000000000001',
  '{b0000000-0000-0000-0000-000000000001}') as newer \gset
select pg_temp.ok((select questionnaire_id = :'net' and next_questionnaire_id = :'newer'
  from public.brands where id = 'b0000000-0000-0000-0000-000000000001'), 'бренд ждёт «Новый»');
select public.assign_questionnaire(:'net', '{b0000000-0000-0000-0000-000000000001}');
select pg_temp.ok((select questionnaire_id = :'net' and next_questionnaire_id is null
  from public.brands where id = 'b0000000-0000-0000-0000-000000000001'),
  'назначение текущего опросника снимает ожидание другого');


-- ─── Смена опросника у бренда посреди периода ────────────────────────────────
-- Как и новая версия, действует со следующего периода (SPEC, раздел 4 «Версии»).

reset role;
insert into public.brands (id, name, questionnaire_id) values
  ('b0000000-0000-0000-0000-0000000000e2', 'Бренд смены', 'a0000000-0000-0000-0000-000000000001');
insert into public.locations (id, city_id, brand_id, address, curator_id) values
  ('10c00000-0000-0000-0000-0000000000e2', 'c0000000-0000-0000-0000-000000000001',
   'b0000000-0000-0000-0000-0000000000e2', 'ул. Сменная, 3', '20000000-0000-0000-0000-000000000001');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.assign_questionnaire(:'net', '{b0000000-0000-0000-0000-0000000000e2}');
-- Вторая смена в том же периоде: в начале периода всё равно был исходный.
select public.assign_questionnaire(:'cond_copy', '{b0000000-0000-0000-0000-0000000000e2}');
reset role;
insert into public.assignments (period_id, location_id)
values ((public.ensure_period((now() at time zone 'Asia/Bishkek')::date)).id, '10c00000-0000-0000-0000-0000000000e2')
returning questionnaire_version_id as switch_now \gset
select pg_temp.ok((select questionnaire_id = 'a0000000-0000-0000-0000-000000000001'
  from public.questionnaire_versions where id = :'switch_now'),
  'задание текущего периода после двух смен — на опроснике, что был в начале периода');
insert into public.assignments (period_id, location_id)
values ((public.ensure_period(((now() at time zone 'Asia/Bishkek') + interval '20 days')::date)).id,
  '10c00000-0000-0000-0000-0000000000e2')
returning questionnaire_version_id as switch_next \gset
select pg_temp.ok((select questionnaire_id = :'cond_copy'
  from public.questionnaire_versions where id = :'switch_next'),
  'задание следующего периода — на последнем назначенном опроснике');
-- Вернули исходный в том же периоде — смены как не было.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.assign_questionnaire('a0000000-0000-0000-0000-000000000001', '{b0000000-0000-0000-0000-0000000000e2}');
reset role;
select pg_temp.ok((select questionnaire_id = 'a0000000-0000-0000-0000-000000000001'
    and previous_questionnaire_id is null and questionnaire_changed_at is null
  from public.brands where id = 'b0000000-0000-0000-0000-0000000000e2'), 'возврат исходного снимает смену');
insert into public.assignments (period_id, location_id)
values ((public.ensure_period(((now() at time zone 'Asia/Bishkek') + interval '40 days')::date)).id,
  '10c00000-0000-0000-0000-0000000000e2')
returning questionnaire_version_id as switch_back \gset
select pg_temp.ok((select questionnaire_id = 'a0000000-0000-0000-0000-000000000001'
  from public.questionnaire_versions where id = :'switch_back'), 'после возврата — исходный опросник');

rollback;

\echo questionnaires tests: ok
