-- Отметки времени во время визита (#43): отметки в отчёте агента, вопрос на время в опроснике.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/time_marks.test.sql (на базе с seed.sql, всё откатывается)

begin;

-- Сдача отчёта идёт через сервер (#23); здесь проверяем сами переходы.
select set_config('app.submit_checked', 'on', true);

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.fails(statement text, state text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then
      raise exception 'Ожидался код %, получен % («%»): %', state, sqlstate, sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидался код %, но запрос прошёл: %', state, statement;
end $$;

-- Отметки отчёта под правами postgres: правда о базе, а не то, что видно роли.
create function pg_temp.marks_of(task uuid) returns jsonb
language sql security definer as $$
  select time_marks from public.reports where assignment_id = task
$$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text),
  pg_temp.marks_of(uuid) to authenticated;

-- Задание 1 seed: агент 30…01, «назначено».
create temp table t on commit drop as
select id as t1 from public.assignments where location_id = '10c00000-0000-0000-0000-000000000001';
grant select on t to authenticated;

-- ─── Отметки в отчёте ───────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, waiter_name, guests)
values ((select t1 from t), 'Айбек', 2);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) = '{}', 'по умолчанию отметок нет');

update public.reports set time_marks = '{"seated": "2026-12-24T08:02:00.000Z", "menu": "2026-12-24T08:09:00.000Z"}'
where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ->> 'menu' = '2026-12-24T08:09:00.000Z',
  'агент пишет отметки в свой отчёт в работе');

-- Неверный ключ, не строка, не объект — отказ.
select pg_temp.fails($q$update public.reports set time_marks = '{"lunch": "2026-12-24T08:00:00Z"}'
  where assignment_id = (select t1 from t)$q$, '23514');
select pg_temp.fails($q$update public.reports set time_marks = '{"menu": 5}'
  where assignment_id = (select t1 from t)$q$, '23514');
select pg_temp.fails($q$update public.reports set time_marks = '[]'
  where assignment_id = (select t1 from t)$q$, '23514');
select pg_temp.fails($q$update public.reports set time_marks = null
  where assignment_id = (select t1 from t)$q$, '23502');

-- Чужой агент не правит отметки (строки не видно — обновлять нечего).
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
update public.reports set time_marks = '{"bill": "2026-12-24T09:00:00Z"}'
where assignment_id = (select t1 from t);
select pg_temp.ok(not (pg_temp.marks_of((select t1 from t)) ? 'bill'), 'чужой агент не правит отметки');

-- Куратор тоже не правит.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ? 'menu', 'куратор не правит отметки');

-- После сдачи отметки не меняются, куратор их видит.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'submit') = 'curator_review', 'отчёт сдан');
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ? 'menu', 'после сдачи отметки не меняются');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select time_marks ->> 'seated' from public.reports
  where assignment_id = (select t1 from t)) = '2026-12-24T08:02:00.000Z', 'куратор видит отметки');

-- Пока отчёт у куратора, никто другой отметки не пишет: второй куратор того же города,
-- куратор другого города, админ. Проверяем по базе, а не по ответу запроса.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ? 'menu', 'второй куратор города не правит отметки');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
select pg_temp.ok((select count(*) = 0 from public.reports where assignment_id = (select t1 from t)),
  'куратор другого города отметок не видит');
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ? 'menu', 'куратор другого города не правит отметки');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ? 'menu', 'админ не правит отметки');
-- Чужой агент не видит отметки.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.reports where assignment_id = (select t1 from t)),
  'чужой агент не видит отчёт с отметками');
reset role;
-- Гость без входа: ни читать, ни писать.
grant execute on function pg_temp.fails(text, text) to anon;
set local role anon;
select pg_temp.fails($q$select time_marks from public.reports$q$, '42501');
select pg_temp.fails($q$update public.reports set time_marks = '{}'$q$, '42501');
reset role;

-- Возврат на доработку: агент снова правит отметки; повторная сдача их не трогает и балл
-- берёт из переданного сервером, а не из отметок.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.return_report((select t1 from t), 'Уточните время подачи меню') = 'returned',
  'отчёт возвращён');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
update public.reports
set time_marks = '{"seated": "2026-12-24T08:02:00.000Z", "menu": "2026-12-24T08:30:00.000Z"}'
where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ->> 'menu' = '2026-12-24T08:30:00.000Z',
  'после возврата агент правит отметки');
-- Админ и куратор не правят и после возврата.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ? 'menu', 'после возврата правит только агент');
reset role;

select public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  gen_random_uuid(), 4, 9, '{}');
select set_config('request.jwt.claims', '', true);
select pg_temp.ok((select score_points = 4 and score_max = 9
    and time_marks ->> 'menu' = '2026-12-24T08:30:00.000Z'
  from public.reports where assignment_id = (select t1 from t)),
  'сдача пишет переданный балл и не трогает отметки');

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
update public.reports set time_marks = '{}' where assignment_id = (select t1 from t);
select pg_temp.ok(pg_temp.marks_of((select t1 from t)) ? 'menu', 'после повторной сдачи отметки не меняются');
reset role;

-- ─── Вопрос на время ────────────────────────────────────────────────────────

create function pg_temp.doc(timer jsonb) returns jsonb
language sql as $$
  select jsonb_build_array(
    jsonb_build_object('id', 'b5000000-0000-0000-0000-000000000043', 'title', 'Подача',
      'questions', jsonb_build_array(
        jsonb_build_object('id', 'b6000000-0000-0000-0000-000000000043',
          'category_id', 'ca000000-0000-0000-0000-000000000001', 'text', 'Меню подали через',
          'timer', timer,
          'options', jsonb_build_array(
            jsonb_build_object('id', 'b7000000-0000-0000-0000-000000000043', 'points', 3, 'label', 'До 5 мин'),
            jsonb_build_object('id', 'b7000000-0000-0000-0000-000000000044', 'points', 0, 'label', 'Дольше'))))))
$$;
grant execute on function pg_temp.doc(jsonb) to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select set_config('test.q', public.create_questionnaire('Отметки')::text, true);
select set_config('test.v', (select id::text from public.questionnaire_versions
  where questionnaire_id = current_setting('test.q')::uuid), true);

select public.save_version_content(current_setting('test.v')::uuid,
  pg_temp.doc('{"from": "seated", "to": "menu", "steps": [{"max_minutes": 5, "points": 3}]}'));
select pg_temp.ok((select timer = '{"from": "seated", "to": "menu", "steps": [{"max_minutes": 5, "points": 3}]}'
  from public.questions where id = 'b6000000-0000-0000-0000-000000000043'), 'timer сохранён');

-- Неверная связь: одинаковые отметки, неизвестная отметка, шаги не список.
select pg_temp.fails(format('select public.save_version_content(%L, %L)', current_setting('test.v'),
  pg_temp.doc('{"from": "menu", "to": "menu", "steps": []}')), '23514');
select pg_temp.fails(format('select public.save_version_content(%L, %L)', current_setting('test.v'),
  pg_temp.doc('{"from": "lunch", "to": "menu", "steps": []}')), '23514');
select pg_temp.fails(format('select public.save_version_content(%L, %L)', current_setting('test.v'),
  pg_temp.doc('{"from": "seated", "to": "menu", "steps": {}}')), '23514');
select pg_temp.fails(format('select public.save_version_content(%L, %L)', current_setting('test.v'),
  pg_temp.doc('{"from": "seated", "to": "menu", "steps": [{"max_minutes": "5", "points": 3}]}')), '23514');

-- null снимает связь, затем вернём её.
select public.save_version_content(current_setting('test.v')::uuid, pg_temp.doc('null'));
select pg_temp.ok((select timer is null from public.questions
  where id = 'b6000000-0000-0000-0000-000000000043'), 'связь снята');
select public.save_version_content(current_setting('test.v')::uuid,
  pg_temp.doc('{"from": "seated", "to": "menu", "steps": [{"max_minutes": 5, "points": 3}]}'));

-- Публикация и новая версия: связь копируется.
update public.questionnaire_versions set status = 'published' where id = current_setting('test.v')::uuid;
select set_config('test.v2', public.edit_questionnaire(current_setting('test.q')::uuid)::text, true);
select pg_temp.ok(current_setting('test.v2') <> current_setting('test.v'), 'новый черновик');
select pg_temp.ok((select timer ->> 'from' = 'seated' and timer ->> 'to' = 'menu'
    and timer -> 'steps' -> 0 ->> 'max_minutes' = '5'
  from public.questions where version_id = current_setting('test.v2')::uuid),
  'timer скопирован в новую версию');
select pg_temp.ok((select timer = '{"from": "seated", "to": "menu", "steps": [{"max_minutes": 5, "points": 3}]}'::jsonb
  from public.questions where version_id = current_setting('test.v2')::uuid),
  'timer скопирован целиком');

-- Опубликованная версия: связь не меняется ни через конструктор, ни прямой записью.
select pg_temp.fails(format('select public.save_version_content(%L, %L)', current_setting('test.v'),
  pg_temp.doc('null')), '23514');
select pg_temp.fails(format($q$update public.questions set timer = null where id = %L$q$,
  'b6000000-0000-0000-0000-000000000043'), '23514');

-- Правка связи в новом черновике не трогает опубликованную версию.
update public.questions
set timer = '{"from": "seated", "to": "bill", "steps": [{"max_minutes": 30, "points": 3}]}'
where version_id = current_setting('test.v2')::uuid;
select pg_temp.ok((select timer ->> 'to' = 'menu' from public.questions
  where id = 'b6000000-0000-0000-0000-000000000043'), 'опубликованная версия не изменилась');

-- Куратор и агент связь не правят: ни конструктором, ни прямой записью в черновик.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails(format('select public.save_version_content(%L, %L)', current_setting('test.v2'),
  '[]'), '42501');
update public.questions set timer = null where version_id = current_setting('test.v2')::uuid;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
update public.questions set timer = null where version_id = current_setting('test.v2')::uuid;
reset role;
select pg_temp.ok((select timer ->> 'to' = 'bill' from public.questions
  where version_id = current_setting('test.v2')::uuid), 'куратор и агент не правят связь');


-- Публикация проверяет шаги вопроса на время на сервере, а не только в конструкторе.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select set_config('test.pq', public.create_questionnaire('Шаги')::text, true);
select set_config('test.pv', (select id::text from public.questionnaire_versions
  where questionnaire_id = current_setting('test.pq')::uuid), true);
create function pg_temp.timer_version(steps jsonb) returns void language sql as $f$
  select public.save_version_content(current_setting('test.pv')::uuid, jsonb_build_array(jsonb_build_object(
    'id', 'b4300000-0000-0000-0000-000000000001', 'title', 'Подача', 'questions', jsonb_build_array(jsonb_build_object(
      'id', 'b4300000-0000-0000-0000-000000000002', 'category_id', 'ca000000-0000-0000-0000-000000000001',
      'text', 'Меню подали через',
      'timer', jsonb_build_object('from', 'seated', 'to', 'menu', 'steps', steps),
      'options', jsonb_build_array(
        jsonb_build_object('id', 'b4300000-0000-0000-0000-000000000003', 'points', 3, 'label', 'Быстро'),
        jsonb_build_object('id', 'b4300000-0000-0000-0000-000000000004', 'points', 0, 'label', 'Долго')))))))
$f$;
select pg_temp.timer_version('[]');
select pg_temp.fails(format('update public.questionnaire_versions set status = %L where id = %L',
  'published', current_setting('test.pv')), '23514');
select pg_temp.timer_version('[{"max_minutes":10,"points":3},{"max_minutes":5,"points":0}]');
select pg_temp.fails(format('update public.questionnaire_versions set status = %L where id = %L',
  'published', current_setting('test.pv')), '23514');
select pg_temp.timer_version('[{"max_minutes":10,"points":7}]');
select pg_temp.fails(format('update public.questionnaire_versions set status = %L where id = %L',
  'published', current_setting('test.pv')), '23514');
select pg_temp.timer_version('[{"max_minutes":5,"points":3},{"max_minutes":10,"points":0}]');
update public.questionnaire_versions set status = 'published' where id = current_setting('test.pv')::uuid;
reset role;
select pg_temp.ok((select status = 'published' from public.questionnaire_versions
  where id = current_setting('test.pv')::uuid), 'верные шаги публикуются, неверные нет');

rollback;

\echo 'time marks tests: ok'
