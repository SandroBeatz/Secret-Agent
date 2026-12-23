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
