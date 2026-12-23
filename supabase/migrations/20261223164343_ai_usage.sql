-- ИИ-резюме отчёта заведению (#39). Каждый запрос к OpenAI записывается: так расход
-- ограничен лимитом на сутки по всей сети, а в журнале видно, кто генерировал.

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.venue_reports (id) on delete cascade,
  user_id uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index ai_usage_created_at on public.ai_usage (created_at);

alter table public.ai_usage enable row level security;
-- Таблицу читает и пишет только ai_usage_take.
revoke all on public.ai_usage from anon, authenticated;

/**
 * Взять одну генерацию для отчёта. Права — как у отчётов заведениям, отправленный отчёт
 * не генерируется. Лимит — 100 генераций в сутки (по Бишкеку) на всю сеть: false, если исчерпан.
 */
create or replace function public.ai_usage_take(report uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
  used int;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа к отчётам заведениям' using errcode = '42501';
  end if;
  select r.status into current_status from public.venue_reports r where r.id = report;
  if current_status is null then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
  end if;
  if current_status = 'sent' then
    raise exception 'Отчёт уже отправлен' using errcode = '22023', hint = 'sent';
  end if;
  -- Одновременные запросы не должны проскочить лимит вдвоём.
  perform pg_advisory_xact_lock(hashtext('ai_usage'));
  select count(*) into used
  from public.ai_usage u
  where u.created_at >= date_trunc('day', now() at time zone 'Asia/Bishkek') at time zone 'Asia/Bishkek';
  if used >= 100 then
    return false;
  end if;
  insert into public.ai_usage (report_id) values (report);
  return true;
end;
$$;

revoke execute on function public.ai_usage_take(uuid) from public, anon;
grant execute on function public.ai_usage_take(uuid) to authenticated;
