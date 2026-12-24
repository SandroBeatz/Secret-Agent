-- Управляющий заведения (#41): видит только отправленные отчёты своих локаций и их тренд.
-- Источник — снимок отправленного отчёта (venue_reports.snapshot): скрытого админом там нет,
-- имени, телефона и id агента нет и не было. Остальные данные (задания, отчёты агентов,
-- профили, фото) закрыты: все политики там проверяют разрешения, которых у управляющего нет.

-- Управляющий, как и админ, не привязан к городу: его заведения могут быть в разных городах.
alter table public.profiles drop constraint profiles_city_by_role;
alter table public.profiles add constraint profiles_city_by_role check (
  (role in ('admin', 'manager') and city_id is null)
  or (role in ('curator', 'agent') and city_id is not null)
);

insert into public.permissions (code, description) values
  ('team.managers.manage', 'Добавлять управляющих заведений и привязывать их к локациям'),
  ('venue_reports.view_own', 'Смотреть отправленные отчёты своих заведений');
insert into public.role_permissions (role, permission) values
  ('admin', 'team.managers.manage'),
  ('manager', 'venue_reports.view_own');

create table public.manager_locations (
  manager_id uuid not null references public.profiles (id) on delete cascade,
  location_id uuid not null references public.locations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (manager_id, location_id)
);
create index manager_locations_location_idx on public.manager_locations (location_id);

create function public.manager_locations_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = new.manager_id and role = 'manager') then
    raise exception 'Привязать к локации можно только управляющего' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.manager_locations_check() from public, anon, authenticated;
create trigger manager_locations_check before insert or update on public.manager_locations
for each row execute function public.manager_locations_check();

alter table public.manager_locations enable row level security;
create policy manager_locations_read on public.manager_locations for select to authenticated
  using (
    (select public.has_permission('team.managers.manage'))
    or (manager_id = (select auth.uid()) and (select public.has_permission('venue_reports.view_own')))
  );
create policy manager_locations_insert on public.manager_locations for insert to authenticated
  with check ((select public.has_permission('team.managers.manage')));
create policy manager_locations_delete on public.manager_locations for delete to authenticated
  using ((select public.has_permission('team.managers.manage')));
grant select, insert, delete on public.manager_locations to authenticated;
revoke all on public.manager_locations from anon;

-- Заведения управляющего видны ему в каталоге (название, адрес).
create or replace function public.can_see_location(location uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    public.has_permission('catalog.manage')
    or public.has_permission('plan.manage')
    or (public.has_permission('reports.review_curator') and (
      exists (select 1 from public.locations l where l.id = location and l.curator_id = auth.uid())
      or exists (select 1 from public.assignments a
                 where a.location_id = location and a.curator_id = auth.uid())))
    or (public.has_permission('reports.fill') and exists (
      select 1 from public.assignments a
      where a.location_id = location and a.agent_id = auth.uid() and a.status <> 'planned'))
    or (public.has_permission('venue_reports.view_own') and exists (
      select 1 from public.manager_locations m
      where m.location_id = location and m.manager_id = auth.uid()))
$$;

-- Отправленный отчёт — своему управляющему.
create function public.manager_owns_report(report uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_permission('venue_reports.view_own') and exists (
    select 1 from public.venue_reports r
    join public.manager_locations m on m.location_id = r.location_id and m.manager_id = auth.uid()
    where r.id = report and r.status = 'sent'
  )
$$;

/** Отправленные отчёты своих заведений, новые сверху: для списка и тренда. */
create function public.manager_reports()
returns table (id uuid, location_id uuid, brand_name text, address text, month date,
  percent numeric, sent_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, r.location_id, b.name, l.address, r.month,
    (r.snapshot ->> 'percent')::numeric, r.sent_at
  from public.venue_reports r
  join public.manager_locations m on m.location_id = r.location_id and m.manager_id = auth.uid()
  join public.locations l on l.id = r.location_id
  join public.brands b on b.id = l.brand_id
  where r.status = 'sent' and public.has_permission('venue_reports.view_own')
  order by r.month desc, b.name, l.address
$$;

/**
 * Отчёт для управляющего: снимок, каким он ушёл, без служебного. Время визитов — только
 * если админ включил его в отчёт; id заданий заменены порядковыми номерами. У фото —
 * путь в хранилище: читать таблицу фото управляющему нельзя.
 */
create function public.manager_report(report uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  data jsonb;
  show_time boolean;
begin
  if not public.manager_owns_report(report) then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
  end if;
  select snapshot into data from public.venue_reports where id = report;
  show_time := coalesce((data ->> 'show_time')::boolean, false);
  return (data - 'manager_email' - 'reviewed' - 'hidden_notes' - 'hidden_photos')
    || jsonb_build_object(
      'visits', coalesce((
        select jsonb_agg(v.value - 'assignment_id'
          || jsonb_build_object('assignment_id', v.ordinality::text)
          || case when show_time then '{}'::jsonb else jsonb_build_object(
               'started_at', to_char((v.value ->> 'started_at')::timestamptz at time zone 'Asia/Bishkek', 'YYYY-MM-DD"T"12:00:00+06:00'),
               'ended_at', null) end
          order by v.ordinality)
        from jsonb_array_elements(data -> 'visits') with ordinality v
      ), '[]'),
      'notes', coalesce((
        select jsonb_agg(n.value
          || jsonb_build_object('key', n.ordinality::text)
          || case when show_time then '{}'::jsonb else jsonb_build_object(
               'visited_at', to_char((n.value ->> 'visited_at')::timestamptz at time zone 'Asia/Bishkek', 'YYYY-MM-DD"T"12:00:00+06:00')) end
          || jsonb_build_object('photos', coalesce((
            select jsonb_agg(ph.value || jsonb_build_object('storage_path', p.storage_path)
              order by ph.ordinality)
            from jsonb_array_elements(n.value -> 'photos') with ordinality ph
            left join public.photos p on p.id = (ph.value ->> 'id')::uuid
          ), '[]'))
          order by n.ordinality)
        from jsonb_array_elements(data -> 'notes') with ordinality n
      ), '[]'));
end $$;

-- Фото из отправленного отчёта своего заведения управляющий может открыть.
create function public.manager_can_see_file(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_permission('venue_reports.view_own') and exists (
    select 1
    from public.photos p
    join public.venue_reports r on r.status = 'sent'
    join public.manager_locations m on m.location_id = r.location_id and m.manager_id = auth.uid()
    where p.storage_path = path
      and jsonb_path_exists(r.snapshot, '$.notes[*].photos[*] ? (@.id == $id)',
        jsonb_build_object('id', p.id::text))
  )
$$;

drop policy reports_files_read on storage.objects;
create policy reports_files_read on storage.objects for select to authenticated
  using (
    bucket_id = 'reports'
    and (
      (public.can_see_report(public.storage_assignment(name))
        and (public.my_role() <> 'agent' or public.own_report_file(name)))
      or public.manager_can_see_file(name)
    )
  );

/** Управляющие для экрана «Команда»: заведения и вход. */
create function public.team_managers()
returns table (id uuid, full_name text, email text, status public.user_status, signed_in boolean,
  location_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.email, p.status, u.last_sign_in_at is not null,
    coalesce((select array_agg(m.location_id order by m.created_at) from public.manager_locations m
              where m.manager_id = p.id), '{}')
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.role = 'manager' and public.has_permission('team.managers.manage')
  order by p.status, p.full_name
$$;

revoke execute on function public.manager_owns_report(uuid), public.manager_reports(),
  public.manager_report(uuid), public.manager_can_see_file(text), public.team_managers()
from public, anon;
grant execute on function public.manager_owns_report(uuid), public.manager_reports(),
  public.manager_report(uuid), public.manager_can_see_file(text), public.team_managers()
to authenticated;
