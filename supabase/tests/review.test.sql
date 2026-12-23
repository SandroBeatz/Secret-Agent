-- Проверка отчёта куратором и доработка (#24): возврат со снимком, очередь, история.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/review.test.sql (на базе с seed.sql, всё откатывается)

begin;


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

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to authenticated;
select set_config('app.submit_checked', 'on', true);

-- Задание 1 seed: агент 30…01, куратор 20…01.
create temp table t on commit drop as
select a.id as t1, a.questionnaire_version_id as v from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000001';
create temp table q on commit drop as
select q.id, q.position, (select o.id from public.question_options o where o.question_id = q.id order by o.position limit 1) as o1
from public.questions q where q.version_id = (select v from t) order by q.position limit 2;
create temp table req on commit drop as select gen_random_uuid() as r1;
grant select on t, q, req to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select public.change_assignment((select t1 from t), 'accept');
select public.change_assignment((select t1 from t), 'start');
insert into public.reports (assignment_id, review, receipt_amount) values ((select t1 from t), 'Хорошо', 1500);
insert into public.answers (report_id, question_id, option_id)
select r.id, q.id, q.o1 from public.reports r, q where r.assignment_id = (select t1 from t);
select public.change_assignment((select t1 from t), 'submit');

-- Агент не видит очередь проверки и не возвращает.
select pg_temp.fails($q$select * from public.review_queue()$q$, '42501');
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Нет')$q$, '42501');

-- Куратор видит отчёт в очереди.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 and min(returns) = 0 from public.review_queue()
  where id = (select t1 from t) and status = 'curator_review'), 'отчёт в очереди куратора');
-- Без комментария не вернуть.
select pg_temp.fails($q$select public.return_report((select t1 from t), '  ')$q$, '23514');
-- Возврат с отмеченными вопросами; чужой вопрос отбрасывается.
select pg_temp.ok(public.return_report((select t1 from t), 'Уточните время',
  array[(select id from q limit 1), gen_random_uuid()], (select r1 from req)) = 'returned', 'возвращён');
-- Повтор того же запроса — без второго возврата.
select public.return_report((select t1 from t), 'Уточните время', '{}', (select r1 from req));
select pg_temp.ok((select count(*) = 1 from public.report_returns), 'один возврат');
select pg_temp.ok((select cardinality(question_ids) = 1 and jsonb_typeof(answers) = 'object'
  and (select count(*) from jsonb_object_keys(answers)) = 2 from public.report_returns),
  'отмечен один вопрос, снимок двух ответов');
select pg_temp.ok((select count(*) = 1 and min(returns) = 1 and min(status::text) = 'returned'
  from public.review_queue() where id = (select t1 from t)), 'в очереди — возвращён');
select pg_temp.ok((select count(*) >= 4 from public.assignment_history((select t1 from t))), 'история видна');

-- Агент видит возврат и правит ответ.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.report_returns), 'агент видит возврат');
select pg_temp.fails($q$select * from public.assignment_history((select t1 from t))$q$, '42501');
update public.answers set note = 'Исправил' where question_id = (select id from q limit 1);

-- Другой агент и куратор другого города ничего не видят.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.report_returns), 'чужой агент не видит возврат');
select pg_temp.fails($q$select * from public.assignment_history((select t1 from t))$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id = (select t1 from t)),
  'второй куратор не видит отчёт в очереди');
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Нет')$q$, '42501');

-- Напрямую возврат не создать.
select pg_temp.fails($q$insert into public.report_returns (report_id, comment)
  select id, 'x' from public.reports$q$, '42501');

-- Админ видит очередь всех кураторов.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 from public.review_queue() where id = (select t1 from t)),
  'админ видит отчёт');
select pg_temp.ok((select count(*) = 1 from public.report_returns), 'админ видит возврат');
reset role;

-- ─── Повторный возврат, повтор запроса, чужой статус, роли ────────────────────

-- Вопрос другой версии того же опросника: его отметка отбрасывается.
insert into public.questionnaire_versions (id, questionnaire_id, number)
select 'a1000000-0000-0000-0000-0000000000f2', v.questionnaire_id, 2
from public.questionnaire_versions v where v.id = (select v from t);
select public.copy_version_content((select v from t), 'a1000000-0000-0000-0000-0000000000f2');
create temp table extra on commit drop as
select gen_random_uuid() as r2, gen_random_uuid() as r3,
  (select id from public.questions where version_id = 'a1000000-0000-0000-0000-0000000000f2'
   order by position limit 1) as foreign_q,
  (select a.id from public.assignments a
   where a.location_id = '10c00000-0000-0000-0000-000000000003') as t3;
grant select on extra to authenticated, anon;
grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text) to anon;
grant select on t, req to anon;

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
-- Уже на доработке: второй возврат невозможен (ни с новым запросом, ни без него).
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Ещё раз')$q$, '23514');
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Ещё раз', '{}', (select r3 from extra))$q$, '23514');
select pg_temp.ok((select count(*) = 1 from public.report_returns), 'на доработке — второй возврат не создан');
-- Одобрить, пока отчёт на доработке, нельзя.
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'curator_approve')$q$, '23514');
reset role;

-- Агент добавил фото и сдал снова (сдаёт сервер: submit_report).
insert into public.photos (report_id, question_id, storage_path)
select r.id, (select id from q order by id desc limit 1), 'test/review-photo-1.jpg'
from public.reports r where r.assignment_id = (select t1 from t);
select public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  gen_random_uuid(), 3, 6, '{}');
select set_config('request.jwt.claims', '', true);

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 1 and min(status::text) = 'curator_review' and min(returns) = 1
  from public.review_queue() where id = (select t1 from t)), 'сдан снова: у куратора, один возврат');
-- Повтор первого запроса после повторной сдачи: отчёт не возвращается, возврат не создаётся.
select public.return_report((select t1 from t), 'Уточните время', '{}', (select r1 from req));
select pg_temp.ok((select status = 'curator_review' from public.assignments where id = (select t1 from t)),
  'старый запрос не возвращает снова');
select pg_temp.ok((select count(*) = 1 from public.report_returns), 'старый запрос не создаёт возврат');

-- Второй возврат: повторы вопроса, вопрос другой версии, пробелы в комментарии.
select pg_temp.ok(public.return_report((select t1 from t), '  Фото не того зала  ',
  array[(select id from q order by id limit 1), (select id from q order by id limit 1),
        (select id from q order by id desc limit 1), (select foreign_q from extra)],
  (select r2 from extra)) = 'returned', 'второй возврат');
-- Повтор второго запроса.
select pg_temp.ok(public.return_report((select t1 from t), 'Фото не того зала', '{}',
  (select r2 from extra)) = 'returned', 'повтор второго запроса — тот же статус');
select pg_temp.ok((select count(*) = 2 from public.report_returns), 'два возврата — два снимка');
select pg_temp.ok((select comment = 'Фото не того зала'
    and question_ids @> array(select id from q) and cardinality(question_ids) = 2
    and not ((select foreign_q from extra) = any (question_ids))
  from public.report_returns where request_id = (select r2 from extra)),
  'второй возврат: два вопроса этой версии без повторов, комментарий без пробелов');
-- Первый снимок — ответы на момент первого возврата, второй — после правки агента.
select pg_temp.ok((select answers -> (select id::text from q order by position limit 1) ->> 'note' is null
    and cardinality(photo_ids) = 0
  from public.report_returns where request_id = (select r1 from req)), 'первый снимок не изменился');
select pg_temp.ok((select answers -> (select id::text from q order by position limit 1) ->> 'note' = 'Исправил'
    and cardinality(photo_ids) = 1
    and returned_by = '20000000-0000-0000-0000-000000000001'
  from public.report_returns where request_id = (select r2 from extra)), 'второй снимок: правка и фото');
select pg_temp.ok((select count(*) = 1 and min(returns) = 2 and min(status::text) = 'returned'
  from public.review_queue() where id = (select t1 from t)), 'в очереди два возврата');
select pg_temp.ok((select count(*) = 2 from public.assignment_history((select t1 from t))
  where to_value = 'returned' and actor_name = 'Куратор Бишкек Первый'), 'в истории оба возврата');
select pg_temp.ok((select count(*) = 1 from public.assignment_history((select t1 from t))
  where to_value = 'returned' and comment = 'Фото не того зала'), 'в истории комментарий второго возврата');
select pg_temp.ok((select return_comment = 'Фото не того зала' from public.assignments
  where id = (select t1 from t)), 'комментарий возврата у задания');

-- Агент задания видит оба возврата, но не меняет и не удаляет их.
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) = 2 from public.report_returns), 'агент видит оба возврата');
select pg_temp.fails($q$update public.report_returns set comment = 'x'$q$, '42501');
select pg_temp.fails($q$delete from public.report_returns$q$, '42501');
select pg_temp.fails($q$select * from public.review_queue((select t1 from t))$q$, '42501');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'curator_approve')$q$, '42501');

-- Куратор другого города: ни очереди, ни возвратов, ни истории, ни действий.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id = (select t1 from t)),
  'куратор Оша не видит отчёт в очереди');
select pg_temp.ok((select count(*) = 0 from public.review_queue((select t1 from t))),
  'куратор Оша не получает отчёт по id');
select pg_temp.ok((select count(*) = 0 from public.report_returns), 'куратор Оша не видит возвраты');
select pg_temp.fails($q$select * from public.assignment_history((select t1 from t))$q$, '42501');
-- Второй куратор того же города тоже не видит возвраты и историю.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.ok((select count(*) = 0 from public.report_returns), 'второй куратор не видит возвраты');
select pg_temp.fails($q$select * from public.assignment_history((select t1 from t))$q$, '42501');
reset role;

-- Без входа: ни очереди, ни возврата, ни истории, ни таблицы возвратов.
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.fails($q$select * from public.review_queue()$q$, '42501');
select pg_temp.fails($q$select public.return_report((select t1 from t), 'x')$q$, '42501');
select pg_temp.fails($q$select * from public.assignment_history((select t1 from t))$q$, '42501');
select pg_temp.fails($q$select * from public.report_returns$q$, '42501');
reset role;

-- Сдан в третий раз — куратор одобряет: дальше у админа, вернуть куратор уже не может.
select public.submit_report((select t1 from t), '30000000-0000-0000-0000-000000000001',
  gen_random_uuid(), 6, 6, '{}');
select set_config('request.jwt.claims', '', true);
set local role authenticated;
-- Чужой куратор не одобряет.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'curator_approve')$q$, '42501');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.change_assignment((select t1 from t), 'curator_approve') = 'admin_review',
  'куратор одобрил');
select pg_temp.fails($q$select public.change_assignment((select t1 from t), 'curator_approve')$q$, '23514');
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Поздно')$q$, '23514');
select pg_temp.ok((select count(*) = 1 and min(status::text) = 'admin_review'
  from public.review_queue() where id = (select t1 from t)), 'в очереди — у админа');
select pg_temp.ok((select count(*) = 2 from public.report_returns), 'неудачный возврат не оставил снимка');

-- Админ принимает; принятый отчёт уходит из очереди, но возвраты куратору видны.
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Поздно')$q$, '23514');
select public.change_assignment((select t1 from t), 'admin_approve');
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select public.return_report((select t1 from t), 'Поздно')$q$, '23514');
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id = (select t1 from t)),
  'принятый отчёт ушёл из очереди');
select pg_temp.ok((select count(*) = 2 from public.report_returns), 'куратор видит возвраты принятого');

-- Несданное задание своего куратора не вернуть.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select public.return_report((select t3 from extra), 'Рано')$q$, '23514');
select pg_temp.ok((select count(*) = 0 from public.review_queue() where id = (select t3 from extra)),
  'несданное не в очереди');
reset role;

-- ─── Номер запроса, уже ушедший на другое действие ───────────────────────────
-- Второе задание первого куратора (локация 2) сдано агентом 2.
create temp table t2 on commit drop as
select a.id as t2, gen_random_uuid() as ra from public.assignments a
where a.location_id = '10c00000-0000-0000-0000-000000000002';
grant select on t2 to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment((select t2 from t2), 'assign', null, '30000000-0000-0000-0000-000000000002');
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000002';
select public.change_assignment((select t2 from t2), 'accept');
select public.change_assignment((select t2 from t2), 'start');
insert into public.reports (assignment_id, receipt_amount) values ((select t2 from t2), 1500);
reset role;
select public.submit_report((select t2 from t2), '30000000-0000-0000-0000-000000000002',
  gen_random_uuid(), 1, 6, '{}');
select set_config('request.jwt.claims', '', true);
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
-- Одобрение прошло, ответ потерялся; «Вернуть» с тем же номером не возвращает и не пишет снимок.
select public.change_assignment((select t2 from t2), 'curator_approve', null, null, (select ra from t2));
select pg_temp.ok(public.return_report((select t2 from t2), 'Вернуть', '{}', (select ra from t2)) = 'admin_review',
  'тот же номер после одобрения: статус одобрения');
select pg_temp.ok((select count(*) = 0 from public.report_returns rr join public.reports r on r.id = rr.report_id
  where r.assignment_id = (select t2 from t2)), 'после одобрения снимок не записан');
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select public.change_assignment((select t2 from t2), 'admin_return', 'Пусть куратор посмотрит ещё раз');
-- Номер запроса первого возврата (другое задание) пришёл снова: возврат этого задания
-- всё равно должен записать свой снимок, иначе агент не увидит отмеченные вопросы.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok(public.return_report((select t2 from t2), 'Нет фото чека', '{}', (select r1 from req)) = 'returned',
  'второе задание возвращено');
select pg_temp.ok((select count(*) = 1 from public.report_returns rr join public.reports r on r.id = rr.report_id
  where r.assignment_id = (select t2 from t2)), 'возврат второго задания со своим снимком');
reset role;

rollback;

\echo review tests: ok
