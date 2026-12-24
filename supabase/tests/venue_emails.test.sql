-- Письма с отчётом заведению (#40): только готовый отчёт с адресом, повтор запроса не
-- создаёт второе письмо, две отправки сразу нельзя, успех отмечает отчёт отправленным,
-- сбой не отмечает, события доставки и уведомление о недоставленном письме.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/venue_emails.test.sql (на базе с seed.sql, всё откатывается)

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

grant execute on function pg_temp.ok(boolean, text) to authenticated, anon;

insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email) values
  ('ee000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001', '2021-04-01', 'ready', true, 'boss@example.com'),
  ('ee000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000002', '2021-04-01', 'draft', false, null);

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- Черновик не отправить.
do $$
begin
  perform public.venue_email_start('ee000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000009');
  raise exception 'черновик отправился';
exception when check_violation then
  perform pg_temp.ok(sqlerrm like '%готовый%', 'ошибка про готовый отчёт');
end $$;

-- Старт: запись «отправляется» на адрес управляющего; повтор того же запроса — та же запись.
select pg_temp.ok((select status = 'sending' and to_email = 'boss@example.com'
  from public.venue_email_start('ee000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001')),
  'старт отправки');
select pg_temp.ok((select id from public.venue_email_start('ee000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001'))
  = (select id from public.venue_report_emails where request = 'f0000000-0000-0000-0000-000000000001'),
  'повтор запроса — та же запись');
select pg_temp.ok((select count(*) from public.venue_report_emails) = 1, 'одна запись');

-- Второй запрос, пока первый отправляется, — отказ.
do $$
begin
  perform public.venue_email_start('ee000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000002');
  raise exception 'две отправки сразу';
exception when unique_violation then null;
end $$;

-- Сбой: запись «ошибка», отчёт не отправлен, можно отправить снова.
select public.venue_email_finish((select id from public.venue_report_emails where request = 'f0000000-0000-0000-0000-000000000001'), null, 'resend 500');
select pg_temp.ok((select status = 'failed' and error = 'resend 500' from public.venue_report_emails
  where request = 'f0000000-0000-0000-0000-000000000001'), 'сбой записан');
select pg_temp.ok((select status = 'ready' from public.venue_reports where id = 'ee000000-0000-0000-0000-000000000001'),
  'отчёт не отправлен');

-- Успех: письмо отправлено, отчёт заморожен, повторный итог ничего не меняет.
create temp table second on commit drop as
select id from public.venue_email_start('ee000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000003');
select pg_temp.ok(public.venue_email_finish((select id from second), 're_123', null) ->> 'status' = 'sent',
  'итог возвращает снимок');
select pg_temp.ok((select status = 'sent' and sent_by = '10000000-0000-0000-0000-000000000001'
  from public.venue_reports where id = 'ee000000-0000-0000-0000-000000000001'), 'отчёт отправлен');
select pg_temp.ok(public.venue_email_finish((select id from second), 're_999', null) is null, 'повторный итог');
select pg_temp.ok((select provider_id = 're_123' from public.venue_report_emails where id = (select id from second)),
  'id письма не перезаписан');

-- Клиент видит письма, но не пишет их и не вызывает событие доставки.
select pg_temp.ok((select count(*) from public.venue_report_emails) = 2, 'админ видит письма');
do $$
begin
  update public.venue_report_emails set status = 'delivered';
  raise exception 'клиент поменял статус письма';
exception when insufficient_privilege then null;
end $$;
do $$
begin
  perform public.venue_email_event('re_123', 'delivered', null);
  raise exception 'клиент вызвал событие доставки';
exception when insufficient_privilege then null;
end $$;

-- Куратор писем не видит и не отправляет.
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.venue_report_emails) = 0, 'куратор не видит письма');
do $$
begin
  perform public.venue_email_start('ee000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000004');
  raise exception 'куратор отправил';
exception when insufficient_privilege then null;
end $$;
reset role;

-- Доставка и недоставка (вызывает сервер с ключом service_role).
select public.venue_email_event('re_123', 'delivered', null);
select pg_temp.ok((select status = 'delivered' from public.venue_report_emails where provider_id = 're_123'), 'доставлено');
select public.venue_email_event('re_123', 'bounced', 'Mailbox does not exist');
select pg_temp.ok((select status = 'bounced' and error = 'Mailbox does not exist' from public.venue_report_emails
  where provider_id = 're_123'), 'не доставлено');
select pg_temp.ok((select count(*) from public.notifications where type = 'venue_email_failed'
  and payload ->> 'reason' = 'boss@example.com'
  and payload ->> 'reportId' = 'ee000000-0000-0000-0000-000000000001') >= 1, 'админы узнали о недоставке');
select public.venue_email_event('re_unknown', 'delivered', null);

-- Зависшая отправка через 10 минут не мешает новой.
insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email) values
  ('ee000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000003', '2021-04-01', 'ready', true, 'c@example.com');
insert into public.venue_report_emails (report_id, request, to_email, created_at) values
  ('ee000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000005', 'c@example.com', now() - interval '11 minutes');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok((select status = 'sending' from public.venue_email_start('ee000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000006')),
  'новая отправка после зависшей');
reset role;
select pg_temp.ok((select status = 'failed' and error = 'timeout' from public.venue_report_emails
  where request = 'f0000000-0000-0000-0000-000000000005'), 'зависшая помечена сбоем');

rollback;

-- ─── Дополнительно (tester, #40): права всех ролей, границы, журнал, события ─────────

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;
grant execute on function pg_temp.ok(boolean, text) to authenticated, anon, service_role;

-- Ожидаем отказ в правах (42501) от произвольного запроса.
create function pg_temp.denied(sql text, label text) returns void
language plpgsql as $$
begin
  execute sql;
  raise exception 'Не выполнено (прошло без отказа): %', label;
exception when insufficient_privilege then null;
end $$;
grant execute on function pg_temp.denied(text, text) to authenticated, anon, service_role;

-- Ожидаем ошибку с данным кодом.
create function pg_temp.fails(sql text, code text, label text) returns void
language plpgsql as $$
begin
  execute sql;
  raise exception 'Не выполнено (прошло без ошибки): %', label;
exception when others then
  if sqlstate <> code then
    raise exception 'Не выполнено: % (код %, %)', label, sqlstate, sqlerrm;
  end if;
end $$;
grant execute on function pg_temp.fails(text, text, text) to authenticated, anon, service_role;

insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email) values
  ('ee100000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001', '2021-05-01', 'ready', true, 'boss1@example.com'),
  ('ee100000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000002', '2021-05-01', 'ready', true, 'boss2@example.com'),
  ('ee100000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000003', '2021-05-01', 'ready', true, 'boss3@example.com'),
  ('ee100000-0000-0000-0000-000000000004', '10c00000-0000-0000-0000-000000000004', '2021-05-01', 'ready', true, 'boss4@example.com');

-- Письмо, уже отправленное (для проверок чтения чужими ролями).
insert into public.venue_report_emails (id, report_id, request, to_email, status, provider_id) values
  ('ef100000-0000-0000-0000-000000000001', 'ee100000-0000-0000-0000-000000000004',
   'f1000000-0000-0000-0000-000000000099', 'boss4@example.com', 'sent', 're_t1');

-- ── Агент, кураторы (свой город, второй того же города, другой город): ни чтения, ни отправки,
--    ни итога, ни записи напрямую.
set local role authenticated;
do $$
declare
  who uuid;
begin
  foreach who in array array['30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000004',
    '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000003']::uuid[] loop
    perform set_config('request.jwt.claim.sub', who::text, true);
    perform pg_temp.ok((select count(*) from public.venue_report_emails) = 0, 'не админ не видит письма ' || who);
    perform pg_temp.denied($q$select public.venue_email_start('ee100000-0000-0000-0000-000000000001',
      'f1000000-0000-0000-0000-000000000001')$q$, 'не админ начал отправку ' || who);
    perform pg_temp.denied($q$select public.venue_email_finish('ef100000-0000-0000-0000-000000000001',
      're_x', null)$q$, 'не админ записал итог ' || who);
    perform pg_temp.denied($q$insert into public.venue_report_emails (report_id, request, to_email)
      values ('ee100000-0000-0000-0000-000000000001', gen_random_uuid(), 'x@example.com')$q$,
      'не админ вставил письмо ' || who);
    perform pg_temp.denied($q$select public.venue_email_event('re_t1', 'bounced', 'x')$q$,
      'не админ вызвал событие ' || who);
    -- PDF писем: ни чтения, ни загрузки.
    perform pg_temp.ok((select count(*) from storage.objects where bucket_id = 'venue-pdfs') = 0,
      'не админ не видит PDF ' || who);
    perform pg_temp.denied($q$insert into storage.objects (bucket_id, name)
      values ('venue-pdfs', 'ee100000-0000-0000-0000-000000000001/f1000000-0000-0000-0000-000000000001.pdf')$q$,
      'не админ загрузил PDF ' || who);
  end loop;
end $$;
reset role;
select pg_temp.ok((select status = 'sent' and provider_id = 're_t1' from public.venue_report_emails
  where id = 'ef100000-0000-0000-0000-000000000001'), 'чужие роли ничего не поменяли');

-- ── Гость без входа: таблица и функции закрыты.
set local role anon;
select pg_temp.denied('select count(*) from public.venue_report_emails', 'гость читает письма');
select pg_temp.denied($q$select public.venue_email_start('ee100000-0000-0000-0000-000000000001',
  'f1000000-0000-0000-0000-000000000001')$q$, 'гость начал отправку');
select pg_temp.denied($q$select public.venue_email_finish('ef100000-0000-0000-0000-000000000001', 're_x', null)$q$,
  'гость записал итог');
select pg_temp.denied($q$select public.venue_email_event('re_t1', 'bounced', 'x')$q$, 'гость вызвал событие');
reset role;
select pg_temp.ok((select count(*) from public.venue_report_emails) = 1, 'гость ничего не создал');

-- ── Админ: письма напрямую не пишет, только через функции; PDF загружает и читает, но не
--    перезаписывает и не удаляет.
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.denied($q$insert into public.venue_report_emails (report_id, request, to_email)
  values ('ee100000-0000-0000-0000-000000000001', gen_random_uuid(), 'x@example.com')$q$, 'админ вставил письмо напрямую');
select pg_temp.denied($q$delete from public.venue_report_emails$q$, 'админ удалил письма');
insert into storage.objects (bucket_id, name)
values ('venue-pdfs', 'ee100000-0000-0000-0000-000000000001/f1000000-0000-0000-0000-000000000001.pdf');
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'venue-pdfs') = 1, 'админ видит PDF');
update storage.objects set name = 'x.pdf' where bucket_id = 'venue-pdfs';
-- Прямое удаление из storage.objects Supabase запрещает сам; что API не даст удалить,
-- проверяет rls.test.sql: у venue-pdfs политик на удаление и обновление нет.
reset role;
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'venue-pdfs'
  and name = 'ee100000-0000-0000-0000-000000000001/f1000000-0000-0000-0000-000000000001.pdf') = 1,
  'PDF письма не перезаписать');
select pg_temp.ok((select not public and allowed_mime_types = array['application/pdf']
  from storage.buckets where id = 'venue-pdfs'), 'бакет PDF закрытый и только для PDF');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

-- ── Старт: несуществующий отчёт, отправленный отчёт, чужой request.
select pg_temp.fails($q$select public.venue_email_start('ee1fffff-0000-0000-0000-000000000000',
  'f1000000-0000-0000-0000-000000000002')$q$, 'P0002', 'нет отчёта — not_found');

-- Адрес управляющего поменяли до отправки — письмо на новый адрес.
update public.venue_reports set manager_email = 'new.boss@example.com' where id = 'ee100000-0000-0000-0000-000000000001';
create temp table e1 on commit drop as
select * from public.venue_email_start('ee100000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000010');
grant select on e1 to authenticated;
select pg_temp.ok((select to_email = 'new.boss@example.com' and created_by = '10000000-0000-0000-0000-000000000001' from e1),
  'письмо на изменённый адрес, автор записан');

-- Тот же request для другого отчёта — отказ, письмо первого отчёта не тронуто.
select pg_temp.fails($q$select public.venue_email_start('ee100000-0000-0000-0000-000000000002',
  'f1000000-0000-0000-0000-000000000010')$q$, '22023', 'request чужого отчёта');

-- Одновременно по разным отчётам — можно (ограничение только на один отчёт).
select pg_temp.ok((select status = 'sending' from public.venue_email_start('ee100000-0000-0000-0000-000000000002',
  'f1000000-0000-0000-0000-000000000020')), 'параллельно другой отчёт');

-- Отправка, висящая 9 минут, ещё мешает новой и не помечается сбоем.
reset role;
update public.venue_report_emails set created_at = now() - interval '9 minutes 59 seconds'
where request = 'f1000000-0000-0000-0000-000000000010';
set local role authenticated;
select pg_temp.fails($q$select public.venue_email_start('ee100000-0000-0000-0000-000000000001',
  'f1000000-0000-0000-0000-000000000011')$q$, '23505', 'вторая отправка при 9:59 в пути');
reset role;
select pg_temp.ok((select status = 'sending' from public.venue_report_emails
  where request = 'f1000000-0000-0000-0000-000000000010'), 'неполные 10 минут — не сбой');

-- Зависшая отправка по одному отчёту не трогает отправку по другому.
update public.venue_report_emails set created_at = now() - interval '30 minutes'
where request = 'f1000000-0000-0000-0000-000000000020';
set local role authenticated;
select pg_temp.ok((select status = 'sending' from public.venue_email_start('ee100000-0000-0000-0000-000000000003',
  'f1000000-0000-0000-0000-000000000030')), 'отправка по третьему отчёту');
reset role;
select pg_temp.ok((select status = 'sending' from public.venue_report_emails
  where request = 'f1000000-0000-0000-0000-000000000020'), 'зависшая другого отчёта не тронута');
set local role authenticated;

-- Повтор зависшего request возвращает ту же запись (функция дошлёт письмо с тем же ключом).
select pg_temp.ok((select status = 'sending' and id = (select id from public.venue_report_emails
  where request = 'f1000000-0000-0000-0000-000000000020' and report_id = 'ee100000-0000-0000-0000-000000000002')
  from public.venue_email_start('ee100000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000020')),
  'повтор зависшего request — та же запись');

-- ── Сбой: в журнале email_failed, уведомления нет (оно только для «не дошло»).
select public.venue_email_finish((select id from e1), null, repeat('x', 600));
reset role;
select pg_temp.ok((select status = 'failed' and length(error) = 500 from public.venue_report_emails
  where id = (select id from e1)), 'сбой записан, текст обрезан до 500');
select pg_temp.ok((select count(*) from public.audit_log where entity = 'venue_report'
  and entity_id = 'ee100000-0000-0000-0000-000000000001' and action = 'email_failed'
  and to_value = 'new.boss@example.com' and actor_id = '10000000-0000-0000-0000-000000000001') = 1, 'сбой в журнале');
select pg_temp.ok((select count(*) from public.notifications where type = 'venue_email_failed'
  and payload ->> 'reportId' = 'ee100000-0000-0000-0000-000000000001') = 0, 'на сбой отправки уведомления нет');
set local role authenticated;
-- Повтор упавшего request — та же упавшая запись, новой отправки нет.
select pg_temp.ok((select status = 'failed' from public.venue_email_start('ee100000-0000-0000-0000-000000000001',
  'f1000000-0000-0000-0000-000000000010')), 'повтор упавшего request — сбой, без новой записи');

-- ── Успех в демо-режиме: id demo-…, отчёт отправлен и заморожен, в журнале кто и кому.
create temp table e2 on commit drop as
select * from public.venue_email_start('ee100000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000012');
grant select on e2 to authenticated;
select pg_temp.ok(public.venue_email_finish((select id from e2), 'demo-f1000000-0000-0000-0000-000000000012', null)
  ->> 'manager_email' = 'new.boss@example.com', 'снимок с адресом');
select pg_temp.ok((select status = 'sent' and sent_at is not null and snapshot is not null
  from public.venue_reports where id = 'ee100000-0000-0000-0000-000000000001'), 'демо: отчёт отправлен');
select pg_temp.ok((select status = 'sent' and provider_id = 'demo-f1000000-0000-0000-0000-000000000012'
  from public.venue_report_emails where id = (select id from e2)), 'демо: письмо в журнале');
select pg_temp.fails($q$update public.venue_reports set summary = 'правка' where id = 'ee100000-0000-0000-0000-000000000001'$q$,
  '23514', 'после письма админ не меняет отчёт');
reset role;
select pg_temp.fails($q$update public.venue_reports set summary = 'правка' where id = 'ee100000-0000-0000-0000-000000000001'$q$,
  '23514', 'после письма отчёт не меняется (заморозка)');
select pg_temp.ok((select count(*) from public.audit_log where entity = 'venue_report'
  and entity_id = 'ee100000-0000-0000-0000-000000000001' and action = 'email_sent'
  and to_value = 'new.boss@example.com' and actor_id = '10000000-0000-0000-0000-000000000001') = 1, 'отправка в журнале');
set local role authenticated;
-- Отправленный отчёт второй раз не отправить.
select pg_temp.fails($q$select public.venue_email_start('ee100000-0000-0000-0000-000000000001',
  'f1000000-0000-0000-0000-000000000013')$q$, '23514', 'отправленный отчёт — только готовый');
-- Повтор успешного request — та же запись «отправлено».
select pg_temp.ok((select status = 'sent' from public.venue_email_start('ee100000-0000-0000-0000-000000000001',
  'f1000000-0000-0000-0000-000000000012')), 'повтор успешного request');

-- ── Отчёт вернули в черновик, пока письмо уходило: письмо «отправлено», отчёт остаётся черновиком.
update public.venue_reports set status = 'draft' where id = 'ee100000-0000-0000-0000-000000000003';
select pg_temp.ok(public.venue_email_finish((select id from public.venue_report_emails
  where request = 'f1000000-0000-0000-0000-000000000030'), 're_t3', null) is null, 'итог без снимка');
reset role;
select pg_temp.ok((select status = 'sent' from public.venue_report_emails where provider_id = 're_t3')
  and (select status = 'draft' from public.venue_reports where id = 'ee100000-0000-0000-0000-000000000003'),
  'письмо записано, черновик не заморожен');

-- ── События доставки (service_role): только из нужных статусов, одно уведомление на недоставку,
--    только активным админам.
set local role service_role;
-- Письма нет — false (вебхук ответит 404, Resend повторит); письмо есть — true, даже если
-- событие ничего не меняет (иначе Resend повторял бы его бесконечно).
select pg_temp.ok(public.venue_email_event('re_nobody', 'delivered', null) = false, 'неизвестное письмо — false');
select pg_temp.ok(public.venue_email_event('re_nobody', 'bounced', 'x') = false, 'неизвестное письмо (bounced) — false');
select pg_temp.ok(public.venue_email_event('re_t1', 'bounced', 'Mailbox full') = true, 'не дошло — true');
select pg_temp.ok(public.venue_email_event('re_t1', 'bounced', 'Mailbox full') = true, 'повтор события — true');
select pg_temp.ok(public.venue_email_event('re_t1', 'delivered', null) = true, 'позднее «доставлено» — true');
reset role;
select pg_temp.ok((select count(*) from public.notifications where type = 'venue_email_failed'
  and payload ->> 'reportId' = 'ee100000-0000-0000-0000-000000000001') = 0, 'неизвестное письмо — без уведомлений');
select pg_temp.ok((select status = 'bounced' from public.venue_report_emails where provider_id = 're_t1'),
  'после «не дошло» «доставлено» статус не меняет');
select pg_temp.ok((select count(*) from public.notifications where type = 'venue_email_failed'
  and payload ->> 'reportId' = 'ee100000-0000-0000-0000-000000000004')
  = (select count(*) from public.profiles where role = 'admin' and status = 'active'), 'по одному уведомлению каждому админу');
select pg_temp.ok((select count(*) from public.notifications n join public.profiles p on p.id = n.user_id
  where n.type = 'venue_email_failed' and p.role <> 'admin') = 0, 'кураторам и агентам не приходит');
select pg_temp.ok((select payload ->> 'brandName' is not null and payload ->> 'address' = 'ул. Условная, 7'
  and payload ->> 'month' = '2021-05-01' from public.notifications where type = 'venue_email_failed'
  and payload ->> 'reportId' = 'ee100000-0000-0000-0000-000000000004' limit 1), 'в уведомлении заведение и месяц');
-- Упавшая отправка и отправляющаяся не становятся «доставлено».
update public.venue_report_emails set provider_id = 're_failed' where id = (select id from e1);
set local role service_role;
select public.venue_email_event('re_failed', 'delivered', null);
select public.venue_email_event('re_failed', 'bounced', 'x');
reset role;
select pg_temp.ok((select status = 'failed' from public.venue_report_emails where id = (select id from e1)),
  'событие не меняет упавшее письмо');
select pg_temp.ok((select count(*) from public.notifications where type = 'venue_email_failed'
  and payload ->> 'reportId' = 'ee100000-0000-0000-0000-000000000001') = 0, 'на упавшее письмо события нет');

select 'venue emails extra: ok';
rollback;
