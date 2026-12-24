-- Письма с отчётом заведению (#40). Отправляет функция send-venue-report через Resend;
-- здесь — учёт: кому, кто и когда отправил, статус доставки. Одно письмо на запрос
-- (повтор с тем же request ничего не отправляет второй раз), одновременно — одна отправка
-- на отчёт. Успешное письмо отмечает отчёт отправленным (venue_report_mark_sent).

create table public.venue_report_emails (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.venue_reports (id) on delete cascade,
  request uuid not null unique,
  to_email text not null,
  status text not null default 'sending'
    check (status in ('sending', 'sent', 'delivered', 'bounced', 'failed')),
  provider_id text unique,
  error text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index venue_report_emails_one_sending
on public.venue_report_emails (report_id) where status = 'sending';
create index venue_report_emails_report on public.venue_report_emails (report_id, created_at desc);

create trigger venue_report_emails_updated_at before update on public.venue_report_emails
for each row execute function public.set_updated_at();

alter table public.venue_report_emails enable row level security;
create policy venue_report_emails_read on public.venue_report_emails for select to authenticated
  using (public.has_permission('venue_reports.manage'));
revoke all on public.venue_report_emails from anon, authenticated;
grant select on public.venue_report_emails to authenticated;

-- PDF для письма: браузер собирает файл и кладёт сюда, функция отправки его читает.
-- Путь: <id отчёта>/<request>.pdf.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('venue-pdfs', 'venue-pdfs', false, 31457280, array['application/pdf'])
on conflict (id) do nothing;

create policy venue_pdfs_read on storage.objects for select to authenticated
  using (bucket_id = 'venue-pdfs' and public.has_permission('venue_reports.manage'));
create policy venue_pdfs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'venue-pdfs' and public.has_permission('venue_reports.manage'));

/**
 * Начать отправку. Тот же request — та же запись (двойное нажатие, повтор после обрыва).
 * Отправка, которая висит больше 10 минут, считается сорванной.
 */
create or replace function public.venue_email_start(report uuid, request uuid)
returns public.venue_report_emails
language plpgsql security definer set search_path = '' as $$
declare
  row public.venue_reports;
  email public.venue_report_emails;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  select * into email from public.venue_report_emails e where e.request = venue_email_start.request;
  if found then
    if email.report_id <> report then
      raise exception 'Запрос относится к другому отчёту' using errcode = '22023';
    end if;
    return email;
  end if;
  select * into row from public.venue_reports r where r.id = report for update;
  if not found then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
  end if;
  if row.status <> 'ready' then
    raise exception 'Отправить можно только готовый отчёт' using errcode = '23514', hint = 'not_ready';
  end if;
  if row.manager_email is null then
    raise exception 'Нет адреса управляющего' using errcode = '23514', hint = 'no_email';
  end if;
  update public.venue_report_emails e set status = 'failed', error = 'timeout'
  where e.report_id = report and e.status = 'sending' and e.created_at < now() - interval '10 minutes';
  begin
    insert into public.venue_report_emails (report_id, request, to_email)
    values (report, venue_email_start.request, row.manager_email)
    returning * into email;
  exception when unique_violation then
    raise exception 'Письмо уже отправляется' using errcode = '23505', hint = 'sending';
  end;
  return email;
end $$;

/**
 * Итог отправки. Без ошибки — письмо принято Resend, отчёт отмечается отправленным
 * (снимок замораживается) и возвращается; с ошибкой — запись помечается сбоем.
 */
create or replace function public.venue_email_finish(email uuid, provider text, failure text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  item public.venue_report_emails;
  data jsonb;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  select * into item from public.venue_report_emails e where e.id = email for update;
  if not found then
    raise exception 'Письмо не найдено' using errcode = 'P0002';
  end if;
  if item.status <> 'sending' then
    return null;
  end if;
  if failure is not null then
    update public.venue_report_emails set status = 'failed', error = left(failure, 500)
    where id = email;
    perform public.audit_write('venue_report', item.report_id, 'email_failed', null, item.to_email);
    return null;
  end if;
  update public.venue_report_emails set status = 'sent', provider_id = provider where id = email;
  perform public.audit_write('venue_report', item.report_id, 'email_sent', null, item.to_email);
  -- Письмо уже ушло: даже если отчёт за это время вернули в черновик, запись о письме остаётся.
  begin
    data := public.venue_report_mark_sent(item.report_id);
  exception when check_violation then
    data := null;
  end;
  return data;
end $$;

/**
 * Событие доставки из вебхука Resend (вызывает только сервер). Недоставленное письмо —
 * уведомление админам. false — письма ещё нет (событие пришло раньше ответа Resend):
 * вебхук ответит ошибкой, и Resend повторит событие позже.
 */
create or replace function public.venue_email_event(provider text, event text, detail text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  item public.venue_report_emails;
  loc record;
begin
  select * into item from public.venue_report_emails e where e.provider_id = provider for update;
  if not found then
    return false;
  end if;
  if event = 'delivered' and item.status = 'sent' then
    update public.venue_report_emails set status = 'delivered' where id = item.id;
  elsif event = 'bounced' and item.status in ('sent', 'delivered') then
    update public.venue_report_emails set status = 'bounced', error = left(detail, 500)
    where id = item.id;
    select b.name as brand_name, l.address, r.month into loc
    from public.venue_reports r join public.locations l on l.id = r.location_id
    join public.brands b on b.id = l.brand_id where r.id = item.report_id;
    perform public.notify_admins('venue_email_failed', jsonb_build_object(
      'reportId', item.report_id, 'brandName', loc.brand_name, 'address', loc.address,
      'month', loc.month, 'reason', item.to_email));
  end if;
  return true;
end $$;

revoke execute on function public.venue_email_start(uuid, uuid), public.venue_email_finish(uuid, text, text),
  public.venue_email_event(text, text, text) from public, anon;
grant execute on function public.venue_email_start(uuid, uuid), public.venue_email_finish(uuid, text, text)
  to authenticated;
revoke execute on function public.venue_email_event(text, text, text) from authenticated;
grant execute on function public.venue_email_event(text, text, text) to service_role;
