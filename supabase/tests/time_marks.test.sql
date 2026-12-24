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

rollback;

\echo 'time marks tests: ok'
