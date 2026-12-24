-- Админ города (#42, решения в #104). В своём городе он может то же, что админ сети:
-- локации, кураторы, агенты и управляющие, план, доска, проверка после куратора, выплаты,
-- аналитика и отчёты заведениям. Только у админа сети: города, бренды, категории,
-- опросники (админ города их только читает), админы городов, импорт архива, дедлайн периода
-- (период общий для всей сети). Чужой город для админа города не существует: в списках
-- его нет, прямой запрос — «не найдено» или пусто.
--
-- Как устроено: у админа города есть город (как у куратора) и почти все права админа.
-- Каждая проверка админского права дополнительно ограничена городом через my_scope_city():
-- у админа города это его город, у всех остальных null («без ограничения»), поэтому для
-- админа сети, куратора и агента поведение не меняется.
--
-- Что изменено (последние версии функций, создаются заново через create or replace):
--   ограничение профиля: profiles_city_by_role (у city_admin город обязателен);
--   права: новое team.city_admins.manage (только админ сети), набор прав city_admin;
--   новые функции: my_scope_city, in_scope, location_in_scope, assignment_in_scope,
--     profile_in_scope, venue_report_in_scope, team_city_admins, notify_admins(kind, payload, city);
--   функции доступа: reads_catalog, can_see_location, can_see_profile, can_see_assignment,
--     can_see_report, can_plan_assignment, can_manage_agent;
--   команда: team_curators, team_agents, team_managers, deactivate_curator;
--   план и доска: plan_rows, send_plan, set_period_deadline (только сеть), board_periods,
--     board_tasks, board_agents, change_assignment (а через неё return_report);
--   проверка: review_queue (assignment_history — через can_see_report);
--   выплаты: payout_periods, payouts_register, mark_payouts;
--   аналитика: analytics_reports (через неё analytics_answers, analytics_questions,
--     analytics_trend, analytics_location, analytics_locations, analytics_export_answers),
--     analytics_overview, analytics_periods, analytics_agents;
--   отчёты заведениям: venue_month (через неё venue_reports_generate), venue_report,
--     venue_report_mark_sent, venue_email_start, venue_email_finish, ai_usage_take,
--     venue_month_check (уведомление админу города — по готовности его города);
--   уведомления админам: notify_admins получает город, вызовы в assignments_notify,
--     payouts_notify, venue_email_event;
--   только сеть: archive_import, set_period_deadline;
--   политики: cities_read, cities_write, brands_write, categories_write, locations_write,
--     manager_locations_read/insert/delete, payouts_read, plan_items_all, profiles_update,
--     assignments_read/insert/delete, audit_log_read (админу города закрыт: журнал читают
--     только функции), venue_reports_admin, venue_report_emails_read,
--     storage.objects venue_pdfs_read/insert. Остальные политики опираются на изменённые
--     функции доступа (locations_read, profiles_read, reports_*, answers_*, photos_*,
--     report_returns_read, requirements_*, storage reports_files_*) или на права, которых
--     у админа города нет (questionnaires.manage).

alter table public.profiles drop constraint profiles_city_by_role;
alter table public.profiles add constraint profiles_city_by_role check (
  (role in ('admin', 'manager') and city_id is null)
  or (role in ('curator', 'agent', 'city_admin') and city_id is not null)
);

insert into public.permissions (code, description) values
  ('team.city_admins.manage', 'Заводить и отключать админов городов');
insert into public.role_permissions (role, permission) values
  ('admin', 'team.city_admins.manage'),
  ('city_admin', 'analytics.view_all'),
  ('city_admin', 'analytics.view_own'),
  ('city_admin', 'assignments.assign'),
  ('city_admin', 'catalog.manage'),
  ('city_admin', 'payouts.manage'),
  ('city_admin', 'plan.manage'),
  ('city_admin', 'reports.review_admin'),
  ('city_admin', 'reports.review_curator'),
  ('city_admin', 'team.agents.manage'),
  ('city_admin', 'team.curators.manage'),
  ('city_admin', 'team.managers.manage'),
  ('city_admin', 'venue_reports.manage');

-- Город, которым ограничен вошедший: у админа города — его город, у остальных null.
-- Админ города без города невозможен (profiles_city_by_role), но на всякий случай он получает
-- несуществующий город, а не всю сеть.
create function public.my_scope_city() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when p.role = 'city_admin'
    then coalesce(p.city_id, '00000000-0000-0000-0000-000000000000'::uuid) end
  from public.profiles p where p.id = auth.uid()
$$;

/** Город в границах вошедшего. null-город у админа города — вне границ. */
create function public.in_scope(city uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(s.city is null or s.city = in_scope.city, false)
  from (select public.my_scope_city() as city) s
$$;

create function public.location_in_scope(location uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.city is null or exists (
    select 1 from public.locations l where l.id = location and l.city_id = s.city)
  from (select public.my_scope_city() as city) s
$$;

create function public.assignment_in_scope(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.city is null or exists (
    select 1 from public.assignments a join public.locations l on l.id = a.location_id
    where a.id = assignment and l.city_id = s.city)
  from (select public.my_scope_city() as city) s
$$;

create function public.venue_report_in_scope(report uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.city is null or exists (
    select 1 from public.venue_reports r join public.locations l on l.id = r.location_id
    where r.id = report and l.city_id = s.city)
  from (select public.my_scope_city() as city) s
$$;

-- Профиль своего города. Управляющий без города — свой, если ведёт хотя бы одну локацию города.
create function public.profile_in_scope(profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.city is null or exists (
    select 1 from public.profiles p
    where p.id = profile and (
      p.city_id = s.city
      or (p.role = 'manager' and exists (
        select 1 from public.manager_locations m join public.locations l on l.id = m.location_id
        where m.manager_id = p.id and l.city_id = s.city))))
  from (select public.my_scope_city() as city) s
$$;

-- Профиль целиком в городе: свой город, а у управляющего — все заведения в городе (и хотя
-- бы одно). Менять, отключать и выдавать ссылку админ города может только таким: управляющим
-- с заведениями и в другом городе ведает админ сети.
create function public.profile_owned_by_scope(profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.city is null or exists (
    select 1 from public.profiles p
    where p.id = profile and (
      (p.role <> 'manager' and p.city_id = s.city)
      or (p.role = 'manager'
          and exists (select 1 from public.manager_locations m where m.manager_id = p.id)
          and not exists (
            select 1 from public.manager_locations m join public.locations l on l.id = m.location_id
            where m.manager_id = p.id and l.city_id <> s.city))))
  from (select public.my_scope_city() as city) s
$$;
revoke execute on function public.profile_owned_by_scope(uuid) from public, anon;
grant execute on function public.profile_owned_by_scope(uuid) to authenticated;

revoke execute on function public.my_scope_city(), public.in_scope(uuid),
  public.location_in_scope(uuid), public.assignment_in_scope(uuid),
  public.venue_report_in_scope(uuid), public.profile_in_scope(uuid)
from public, anon;
grant execute on function public.my_scope_city(), public.in_scope(uuid),
  public.location_in_scope(uuid), public.assignment_in_scope(uuid),
  public.venue_report_in_scope(uuid), public.profile_in_scope(uuid)
to authenticated;

-- Справочники с методикой проверки админ города читает (опросники — только просмотр).
create or replace function public.reads_catalog() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() in ('admin', 'city_admin', 'curator', 'agent')
$$;

create or replace function public.can_see_location(location uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    ((public.has_permission('catalog.manage') or public.has_permission('plan.manage'))
      and public.location_in_scope(location))
    or (public.has_permission('reports.review_curator') and (
      exists (select 1 from public.locations l where l.id = location and l.curator_id = auth.uid())
      or exists (select 1 from public.assignments a
                 where a.location_id = location and a.curator_id = auth.uid())))
    or (public.has_permission('reports.fill') and exists (
      select 1 from public.assignments a
      where a.location_id = location and a.agent_id = auth.uid() and a.status <> 'planned'))
$$;

create or replace function public.can_see_profile(profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    profile = auth.uid()
    or (public.has_permission('team.curators.manage') and public.profile_in_scope(profile))
    or (public.has_permission('team.agents.manage') and exists (
      select 1 from public.profiles p where p.id = profile and p.curator_id = auth.uid()))
    or (public.has_permission('reports.fill') and exists (
      select 1 from public.profiles me where me.id = auth.uid() and me.curator_id = profile))
$$;

create or replace function public.can_see_assignment(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = assignment
      and (
        (public.has_permission('plan.manage') and public.location_in_scope(a.location_id))
        or (public.has_permission('reports.review_curator') and a.curator_id = auth.uid())
        or (public.has_permission('reports.fill') and a.agent_id = auth.uid()
            and a.status <> 'planned')
      )
  )
$$;

create or replace function public.can_see_report(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = assignment
      and (
        (public.has_permission('reports.review_admin') and public.location_in_scope(a.location_id))
        or (public.has_permission('reports.review_curator') and a.curator_id = auth.uid()
            and a.status in ('curator_review', 'admin_review', 'approved', 'returned'))
        or (public.has_permission('reports.fill') and a.agent_id = auth.uid()
            and a.status <> 'planned')
      )
  )
$$;

create or replace function public.can_plan_assignment(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = assignment
      and a.status in ('planned', 'assigned')
      and ((public.has_permission('plan.manage') and public.location_in_scope(a.location_id))
           or (public.has_permission('assignments.assign') and a.curator_id = auth.uid()))
  )
$$;

-- Ссылку агенту выпускает его куратор, админ сети или админ города агента.
create or replace function public.can_manage_agent(issuer uuid, agent uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.profiles i
    join public.role_permissions rp on rp.role = i.role and rp.permission = 'team.agents.manage'
    join public.profiles a on a.id = agent and a.role = 'agent'
    where i.id = issuer
      and i.status = 'active'
      and (i.role = 'admin'
           or (i.role = 'city_admin' and a.city_id = i.city_id)
           or a.curator_id = i.id)
  )
$$;

create or replace function public.team_curators()
returns table (id uuid, full_name text, email text, city_id uuid, status public.user_status,
  joined boolean, agents integer, open_tasks integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.email, p.city_id, p.status,
    u.last_sign_in_at is not null,
    (select count(*)::integer from public.profiles a
     where a.curator_id = p.id and a.status = 'active'),
    (select count(*)::integer from public.assignments t
     where t.curator_id = p.id and t.status not in ('approved', 'cancelled'))
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.role = 'curator' and public.has_permission('team.curators.manage')
    and public.in_scope(p.city_id)
  order by p.status, p.full_name
$$;

-- Админ города видит управляющих своих локаций и только эти их локации.
create or replace function public.team_managers()
returns table (id uuid, full_name text, email text, status public.user_status, signed_in boolean,
  location_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.email, p.status, u.last_sign_in_at is not null,
    coalesce((select array_agg(m.location_id order by m.created_at)
              from public.manager_locations m
              join public.locations l on l.id = m.location_id
              where m.manager_id = p.id and (s.city is null or l.city_id = s.city)), '{}')
  from public.profiles p
  left join auth.users u on u.id = p.id
  cross join (select public.my_scope_city() as city) s
  where p.role = 'manager' and public.has_permission('team.managers.manage')
    and public.profile_in_scope(p.id)
  order by p.status, p.full_name
$$;

/** Админы городов для экрана «Команда» админа сети. */
create function public.team_city_admins()
returns table (id uuid, full_name text, email text, city_id uuid, status public.user_status,
  signed_in boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.email, p.city_id, p.status, u.last_sign_in_at is not null
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.role = 'city_admin' and public.has_permission('team.city_admins.manage')
  order by p.status, p.full_name
$$;
revoke execute on function public.team_city_admins() from public, anon;
grant execute on function public.team_city_admins() to authenticated;

-- Уведомления «админам»: админам сети и админам города, к которому относится событие.
drop function public.notify_admins(text, jsonb);
create function public.notify_admins(kind text, payload jsonb, city uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  select p.id, kind, payload from public.profiles p
  where p.status = 'active'
    and (p.role = 'admin' or (p.role = 'city_admin' and p.city_id = notify_admins.city));
end $$;
revoke execute on function public.notify_admins(text, jsonb, uuid) from public, anon, authenticated;

-- Месяц готов к отчётам заведениям: админу сети — когда закрыты задания всех городов,
-- админу города — когда закрыты задания его города.
create or replace function public.venue_month_check(month date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  month_ids uuid[] := public.month_periods(month);
begin
  if cardinality(month_ids) = 0
     or exists (select 1 from public.periods p where p.id = any (month_ids)
                  and p.ends_on >= (now() at time zone 'Asia/Bishkek')::date)
     or (select max(ends_on) from public.periods where id = any (month_ids))
          < (month + interval '1 month - 1 day')::date then
    return;
  end if;
  if not exists (select 1 from public.assignments a where a.period_id = any (month_ids)
                   and a.status not in ('approved', 'declined', 'overdue', 'cancelled')) then
    perform public.notify(p.id, 'venue_month_ready', jsonb_build_object('month', month),
      'venue_month_ready:' || month)
    from public.profiles p
    where p.role = 'admin' and p.status = 'active';
  end if;
  perform public.notify(p.id, 'venue_month_ready', jsonb_build_object('month', month),
    'venue_month_ready:' || month)
  from public.profiles p
  where p.role = 'city_admin' and p.status = 'active'
    -- Без заданий города в месяце отчитываться не о чем.
    and exists (
      select 1 from public.assignments a join public.locations l on l.id = a.location_id
      where a.period_id = any (month_ids) and l.city_id = p.city_id)
    and not exists (
      select 1 from public.assignments a join public.locations l on l.id = a.location_id
      where a.period_id = any (month_ids) and l.city_id = p.city_id
        and a.status not in ('approved', 'declined', 'overdue', 'cancelled'));
end $$;

-- Политики. Право админа — плюс граница города.

drop policy cities_read on public.cities;
create policy cities_read on public.cities for select to authenticated
  using ((select public.my_role()) is not null
         and ((select public.my_scope_city()) is null or id = (select public.my_scope_city())));
drop policy cities_write on public.cities;
create policy cities_write on public.cities for all to authenticated
  using ((select public.has_permission('catalog.manage')) and (select public.my_scope_city()) is null)
  with check ((select public.has_permission('catalog.manage')) and (select public.my_scope_city()) is null);
drop policy brands_write on public.brands;
create policy brands_write on public.brands for all to authenticated
  using ((select public.has_permission('catalog.manage')) and (select public.my_scope_city()) is null)
  with check ((select public.has_permission('catalog.manage')) and (select public.my_scope_city()) is null);
drop policy categories_write on public.categories;
create policy categories_write on public.categories for all to authenticated
  using ((select public.has_permission('catalog.manage')) and (select public.my_scope_city()) is null)
  with check ((select public.has_permission('catalog.manage')) and (select public.my_scope_city()) is null);

drop policy locations_write on public.locations;
create policy locations_write on public.locations for all to authenticated
  using ((select public.has_permission('catalog.manage'))
         and ((select public.my_scope_city()) is null or city_id = (select public.my_scope_city())))
  with check ((select public.has_permission('catalog.manage'))
         and ((select public.my_scope_city()) is null or city_id = (select public.my_scope_city())));

drop policy manager_locations_read on public.manager_locations;
create policy manager_locations_read on public.manager_locations for select to authenticated
  using (
    ((select public.has_permission('team.managers.manage')) and public.location_in_scope(location_id))
    or (manager_id = (select auth.uid()) and (select public.has_permission('venue_reports.view_own')))
  );
-- Админ города привязывает локацию своего города только к управляющему, который уже ведёт
-- локацию его города (нового управляющего заводит функция curator-invite).
drop policy manager_locations_insert on public.manager_locations;
create policy manager_locations_insert on public.manager_locations for insert to authenticated
  with check (
    (select public.has_permission('team.managers.manage'))
    and public.location_in_scope(location_id)
    and ((select public.my_scope_city()) is null or public.profile_in_scope(manager_id))
  );
drop policy manager_locations_delete on public.manager_locations;
create policy manager_locations_delete on public.manager_locations for delete to authenticated
  using ((select public.has_permission('team.managers.manage')) and public.location_in_scope(location_id));

drop policy payouts_read on public.payouts;
create policy payouts_read on public.payouts for select to authenticated
  using (
    ((select public.has_permission('payouts.manage')) and public.assignment_in_scope(assignment_id))
    or ((select public.has_permission('reports.fill')) and agent_id = (select auth.uid()))
  );

drop policy plan_items_all on public.plan_items;
create policy plan_items_all on public.plan_items for all to authenticated
  using ((select public.has_permission('plan.manage')) and public.location_in_scope(location_id))
  with check ((select public.has_permission('plan.manage')) and public.location_in_scope(location_id));

-- Админ города меняет (имя, статус) только кураторов, агентов и управляющих своего города.
drop policy profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (
    (id = (select auth.uid()) and (select public.my_role()) is not null)
    or ((select public.has_permission('team.curators.manage'))
        and ((select public.my_scope_city()) is null
             or (role in ('curator', 'agent', 'manager') and public.profile_owned_by_scope(id))))
    or ((select public.has_permission('team.agents.manage')) and curator_id = (select auth.uid()))
  )
  with check (
    id = (select auth.uid())
    or ((select public.has_permission('team.curators.manage'))
        and ((select public.my_scope_city()) is null
             or (role in ('curator', 'agent', 'manager') and public.profile_owned_by_scope(id))))
    or ((select public.has_permission('team.agents.manage')) and curator_id = (select auth.uid()))
  );

drop policy assignments_read on public.assignments;
create policy assignments_read on public.assignments for select to authenticated
  using (
    ((select public.has_permission('plan.manage')) and public.location_in_scope(location_id))
    or ((select public.has_permission('reports.review_curator')) and curator_id = (select auth.uid()))
    or ((select public.has_permission('reports.fill')) and agent_id = (select auth.uid())
        and status <> 'planned')
  );
drop policy assignments_insert on public.assignments;
create policy assignments_insert on public.assignments for insert to authenticated
  with check ((select public.has_permission('plan.manage')) and public.location_in_scope(location_id)
              and status = 'planned' and agent_id is null);
drop policy assignments_delete on public.assignments;
create policy assignments_delete on public.assignments for delete to authenticated
  using ((select public.has_permission('plan.manage')) and public.location_in_scope(location_id)
         and status = 'planned');

drop policy audit_log_read on public.audit_log;
create policy audit_log_read on public.audit_log for select to authenticated
  using ((select public.has_permission('reports.review_admin')) and (select public.my_scope_city()) is null);

drop policy venue_reports_admin on public.venue_reports;
create policy venue_reports_admin on public.venue_reports for all to authenticated
  using (public.has_permission('venue_reports.manage') and public.location_in_scope(location_id))
  with check (public.has_permission('venue_reports.manage') and public.location_in_scope(location_id)
              and status <> 'sent');
drop policy venue_report_emails_read on public.venue_report_emails;
create policy venue_report_emails_read on public.venue_report_emails for select to authenticated
  using (public.has_permission('venue_reports.manage') and public.venue_report_in_scope(report_id));

drop policy venue_pdfs_read on storage.objects;
create policy venue_pdfs_read on storage.objects for select to authenticated
  using (bucket_id = 'venue-pdfs' and public.has_permission('venue_reports.manage')
         and public.venue_report_in_scope(public.storage_assignment(name)));
drop policy venue_pdfs_insert on storage.objects;
create policy venue_pdfs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'venue-pdfs' and public.has_permission('venue_reports.manage')
              and public.venue_report_in_scope(public.storage_assignment(name)));

-- Функции с ограничением городом (последние версии, правки помечены #42).

CREATE OR REPLACE FUNCTION public.deactivate_curator(curator uuid, successor uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who public.profiles;
begin
  if not public.has_permission('team.curators.manage') then
    raise exception 'Нет права отключать кураторов' using errcode = '42501';
  end if;
  select * into who from public.profiles where id = curator for update;
  if who.id is null or who.role <> 'curator' or not public.in_scope(who.city_id) then
    raise exception 'Куратор не найден' using errcode = 'P0002';
  end if;
  if who.status <> 'active' then
    raise exception 'Куратор уже отключён' using errcode = '23514', hint = 'already_deactivated';
  end if;
  if successor is not null and not exists (
    select 1 from public.profiles
    where id = successor and id <> curator and role = 'curator' and status = 'active'
      and city_id = who.city_id
  ) then
    raise exception 'Передать дела можно только активному куратору того же города'
      using errcode = '23514', hint = 'successor_invalid';
  end if;

  if successor is null and (
    exists (select 1 from public.profiles where curator_id = curator and status = 'active')
    or exists (select 1 from public.assignments
               where curator_id = curator and status not in ('approved', 'cancelled'))
  ) then
    raise exception 'Сначала выберите, кому передать агентов и задания куратора'
      using errcode = '23514', hint = 'successor_required';
  end if;

  -- Сначала отключаем: иначе единственный куратор города тут же получил бы локации обратно.
  perform set_config('app.team_deactivate', curator::text, true);
  update public.profiles set status = 'deactivated' where id = curator;
  perform set_config('app.team_deactivate', '', true);

  if successor is not null then
    perform set_config('app.team_transfer', curator::text, true);
    -- Отключённые агенты тоже переходят: иначе у них остался бы отключённый куратор.
    update public.profiles set curator_id = successor where curator_id = curator;
    update public.assignments set curator_id = successor
    where curator_id = curator and status not in ('approved', 'cancelled');
    update public.locations set curator_id = successor where curator_id = curator;
    perform set_config('app.team_transfer', '', true);
  else
    update public.locations set curator_id = null where curator_id = curator;
  end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.assignments_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx jsonb;
  rep public.reports;
begin
  if new.status = old.status and new.agent_id is not distinct from old.agent_id then
    return new;
  end if;
  ctx := public.notify_context(new);

  -- Агенту: новое задание (и когда задание передали ему от другого агента).
  if new.status = 'assigned' and new.agent_id is not null
     and (old.status <> 'assigned' or old.agent_id is distinct from new.agent_id)
     -- «Разрешить сдать» после просрочки — то же задание тому же агенту, не новое.
     and not (old.status = 'overdue' and old.agent_id is not distinct from new.agent_id) then
    perform public.notify(new.agent_id, 'task_assigned', ctx);
  end if;

  if new.status = old.status then
    return new;
  end if;

  case new.status
    when 'curator_review' then
      if old.status = 'admin_review' then
        -- Админ вернул куратору.
        perform public.notify(new.curator_id, 'admin_decision', ctx || '{"decision":"returned"}');
      else
        -- Сдан или исправлен после возврата.
        perform public.notify(new.curator_id, 'report_submitted',
          ctx || jsonb_build_object('resubmitted', old.status = 'returned'));
      end if;
    when 'admin_review' then
      perform public.notify_admins('curator_approved', ctx,
        (select l.city_id from public.locations l where l.id = new.location_id));
    when 'approved' then
      select * into rep from public.reports where assignment_id = new.id;
      ctx := ctx || jsonb_build_object('scorePoints', rep.score_points, 'scoreMax', rep.score_max);
      perform public.notify(new.agent_id, 'report_approved', ctx);
      perform public.notify(new.curator_id, 'admin_decision', ctx || '{"decision":"approved"}');
    when 'returned' then
      perform public.notify(new.agent_id, 'report_returned', ctx);
    when 'declined' then
      perform public.notify(new.curator_id, 'agent_declined',
        ctx || jsonb_build_object('agentName', (select full_name from public.profiles where id = old.agent_id),
          'reason', new.reason));
    when 'overdue' then
      perform public.notify(new.curator_id, 'task_overdue', ctx);
    else
      null;
  end case;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.payouts_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx jsonb;
begin
  if new.status = old.status then
    return new;
  end if;
  ctx := public.notify_context((select a from public.assignments a where a.id = new.assignment_id))
    || jsonb_build_object('payoutId', new.id, 'amount', new.amount);
  if new.status = 'sent' then
    perform public.notify(new.agent_id, 'payout_sent', ctx);
  elsif new.status = 'received' then
    perform public.notify_admins('payout_received', ctx,
      (select l.city_id from public.assignments a join public.locations l on l.id = a.location_id
       where a.id = new.assignment_id));
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.venue_email_event(provider text, event text, detail text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    select b.name as brand_name, l.address, r.month, l.city_id into loc
    from public.venue_reports r join public.locations l on l.id = r.location_id
    join public.brands b on b.id = l.brand_id where r.id = item.report_id;
    perform public.notify_admins('venue_email_failed', jsonb_build_object(
      'reportId', item.report_id, 'brandName', loc.brand_name, 'address', loc.address,
      'month', loc.month, 'reason', item.to_email), loc.city_id);
  end if;
  return true;
end $function$
;

CREATE OR REPLACE FUNCTION public.venue_report(report uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  row public.venue_reports;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  select * into row from public.venue_reports where id = report;
  if not found or not public.location_in_scope(row.location_id) then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
  end if;
  if row.status = 'sent' then
    return row.snapshot;
  end if;
  return public.venue_report_live(report);
end $function$
;

CREATE OR REPLACE FUNCTION public.venue_report_mark_sent(report uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  row public.venue_reports;
  data jsonb;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  select * into row from public.venue_reports where id = report for update;
  if not found or not public.location_in_scope(row.location_id) then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
  end if;
  if row.status = 'sent' then
    return row.snapshot;
  end if;
  if row.status <> 'ready' then
    raise exception 'Отправить можно только готовый отчёт' using errcode = '23514';
  end if;
  data := public.venue_report_live(report);
  data := (data - 'hidden_notes' - 'hidden_photos')
    || jsonb_build_object('status', 'sent', 'sent_at', now(),
      'notes', coalesce((
        select jsonb_agg(n.value || jsonb_build_object('photos', coalesce((
            select jsonb_agg(ph.value) from jsonb_array_elements(n.value -> 'photos') ph
            where not (ph.value ->> 'hidden')::boolean), '[]')))
        from jsonb_array_elements(data -> 'notes') n
        where not (n.value ->> 'hidden')::boolean), '[]'));
  update public.venue_reports set status = 'sent', snapshot = data, sent_at = now(),
    sent_by = auth.uid()
  where id = report;
  perform public.audit_write('venue_report', report, 'sent', null, row.manager_email);
  return data;
end $function$
;

CREATE OR REPLACE FUNCTION public.venue_email_start(report uuid, request uuid)
 RETURNS venue_report_emails
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  row public.venue_reports;
  email public.venue_report_emails;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  if not public.venue_report_in_scope(report) then
    raise exception 'Отчёт не найден' using errcode = 'P0002';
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
end $function$
;

CREATE OR REPLACE FUNCTION public.venue_email_finish(email uuid, provider text, failure text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  item public.venue_report_emails;
  data jsonb;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  select * into item from public.venue_report_emails e where e.id = email for update;
  if not found or not public.venue_report_in_scope(item.report_id) then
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
end $function$
;

CREATE OR REPLACE FUNCTION public.ai_usage_take(report uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_status text;
  used int;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа к отчётам заведениям' using errcode = '42501';
  end if;
  select r.status into current_status from public.venue_reports r where r.id = report;
  if current_status is null or not public.venue_report_in_scope(report) then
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
$function$
;

CREATE OR REPLACE FUNCTION public.archive_import(location uuid, version uuid, visited_on date, started_at timestamp with time zone, ended_at timestamp with time zone, guests integer, waiter text, answers jsonb, points integer, maximum integer, details jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  task uuid;
  report uuid;
  item jsonb;
begin
  -- Импорт архива — только админу сети (#42).
  if not public.has_permission('reports.review_admin') or public.my_scope_city() is not null then
    raise exception 'Загружать архив может только админ' using errcode = '42501';
  end if;
  insert into public.assignments (period_id, location_id, status, agent_id, questionnaire_version_id, archived)
  values ((public.ensure_period(visited_on)).id, location, 'approved', null, version, true)
  returning id into task;
  insert into public.reports (assignment_id, questionnaire_version_id, waiter_name, visit_started_at,
    visit_ended_at, guests, score_points, score_max, score_details, submitted_at)
  values (task, version, nullif(btrim(waiter), ''), started_at, ended_at, guests, points, maximum,
    details, coalesce(ended_at, started_at, visited_on::timestamp at time zone 'Asia/Bishkek'))
  returning id into report;
  for item in select * from jsonb_array_elements(answers) loop
    insert into public.answers (report_id, question_id, option_id, not_applicable, note)
    values (report, (item ->> 'question_id')::uuid, (item ->> 'option_id')::uuid,
      coalesce((item ->> 'not_applicable')::boolean, false), nullif(btrim(item ->> 'note'), ''));
  end loop;
  return report;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_period_deadline(period uuid, day date)
 RETURNS periods
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result public.periods;
begin
  -- Период общий для всей сети: его дедлайн меняет только админ сети (#42).
  if not public.has_permission('plan.manage') or public.my_scope_city() is not null then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  select * into result from public.periods where id = period for update;
  if not found then
    raise exception 'Период не найден' using errcode = 'P0002';
  end if;
  if day is null or day < result.starts_on then
    raise exception 'Дедлайн не раньше начала периода' using errcode = '23514',
      hint = 'deadline_early';
  end if;
  update public.periods
  set deadline = (day + 1)::timestamp at time zone 'Asia/Bishkek'
  where id = period
  returning * into result;
  return result;
end $function$
;

CREATE OR REPLACE FUNCTION public.change_assignment(assignment uuid, action text, comment text DEFAULT NULL::text, agent uuid DEFAULT NULL::uuid, request uuid DEFAULT NULL::uuid)
 RETURNS assignment_status
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  task public.assignments;
  me uuid := auth.uid();
  note text := nullif(btrim(comment), '');
  deadline timestamptz;
  is_agent boolean;
  is_curator boolean;
  is_admin boolean;
  allowed_from public.assignment_status[];
  allowed boolean;
  target public.assignment_status;
begin
  if public.my_role() is null then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;

  select * into task from public.assignments where id = assignment for update;
  -- Админу города задание чужого города не видно: как будто его нет (#42).
  if task.id is null or not public.location_in_scope(task.location_id) then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  -- Тот же запрос того же человека уже выполнен (ответ потерялся в дороге): ничего не меняем.
  if request is not null and exists (
    select 1 from public.audit_log l
    where l.request_id = request and l.entity_id = assignment and l.actor_id = me
  ) then
    return task.status;
  end if;

  is_agent := coalesce(task.agent_id = me, false) and public.has_permission('reports.fill');
  is_curator := coalesce(task.curator_id = me, false)
    and (public.has_permission('assignments.assign') or public.has_permission('reports.review_curator'));
  is_admin := public.has_permission('plan.manage');

  case action
    when 'assign' then
      -- Просроченное тоже можно отдать другому агенту: он получает 48 часов (#18).
      allowed_from := '{planned,assigned,accepted,declined,overdue}'; allowed := is_curator or is_admin;
      target := 'assigned';
    when 'unassign' then
      allowed_from := '{assigned,accepted,declined}'; allowed := is_curator or is_admin;
      target := 'planned';
    when 'accept' then
      allowed_from := '{assigned}'; allowed := is_agent; target := 'accepted';
    when 'decline' then
      allowed_from := '{assigned,accepted}'; allowed := is_agent; target := 'declined';
    when 'start' then
      allowed_from := '{accepted}'; allowed := is_agent; target := 'in_progress';
    when 'submit' then
      allowed_from := '{in_progress,returned}'; allowed := is_agent; target := 'curator_review';
    when 'curator_approve' then
      allowed_from := '{curator_review}';
      allowed := (is_curator and public.has_permission('reports.review_curator'))
        or public.has_permission('reports.review_admin');
      target := 'admin_review';
    when 'curator_return' then
      allowed_from := '{curator_review}';
      allowed := (is_curator and public.has_permission('reports.review_curator'))
        or public.has_permission('reports.review_admin');
      target := 'returned';
    when 'admin_approve' then
      allowed_from := '{admin_review}'; allowed := public.has_permission('reports.review_admin');
      target := 'approved';
    when 'admin_return' then
      allowed_from := '{admin_review}'; allowed := public.has_permission('reports.review_admin');
      target := 'curator_review';
    when 'reopen' then
      -- Возвращаем статус, из которого задание просрочилось; начатый отчёт — значит, в работе.
      allowed_from := '{overdue}'; allowed := is_curator or is_admin;
      target := case
        when exists (select 1 from public.reports r where r.assignment_id = task.id) then 'in_progress'
        else coalesce(task.overdue_from, 'assigned') end;
    when 'cancel' then
      -- Сданный отчёт не отменяется: куратор уже видел его и должен видеть дальше.
      -- Отменяет админ или куратор задания (доска периода, #18), всегда с причиной.
      allowed_from := '{planned,assigned,accepted,in_progress,declined,overdue}';
      allowed := is_admin or is_curator; target := 'cancelled';
    else
      raise exception 'Неизвестное действие %', action using errcode = '22023';
  end case;

  if not coalesce(allowed, false) then
    raise exception 'Нет права на действие % с этим заданием', action using errcode = '42501';
  end if;
  if not task.status = any (allowed_from) then
    raise exception 'Из статуса % действие % невозможно', task.status, action
      using errcode = '23514', hint = 'invalid_transition';
  end if;
  if action in ('decline', 'curator_return', 'admin_return', 'cancel') and note is null then
    raise exception 'Нужен комментарий' using errcode = '23514', hint = 'comment_required';
  end if;
  if action = 'assign' and agent is null then
    raise exception 'Не выбран агент' using errcode = '23514', hint = 'agent_required';
  end if;
  if action in ('accept', 'start', 'submit') and task.status <> 'returned' then
    select coalesce(task.late_until, p.deadline) into deadline
    from public.periods p where p.id = task.period_id;
    if deadline < now() then
      raise exception 'Срок сдачи прошёл' using errcode = '23514', hint = 'deadline_passed';
    end if;
  end if;
  -- Сдаёт только сервер (submit-report → submit_report): он проверил полноту и посчитал балл.
  if action = 'submit' and coalesce(current_setting('app.submit_checked', true), '') <> 'on' then
    raise exception 'Отчёт отправляется через проверку на сервере' using errcode = '42501';
  end if;
  if action = 'submit' and not exists (select 1 from public.reports r where r.assignment_id = task.id) then
    raise exception 'Отчёт ещё не начат' using errcode = '23514', hint = 'invalid_transition';
  end if;

  -- Агент отказался, снят или заменён: его черновик (ответы, фото) не должен достаться другому.
  if action in ('decline', 'unassign')
     or (action = 'assign' and agent is distinct from task.agent_id) then
    delete from public.reports where assignment_id = task.id;
  end if;

  perform set_config('app.audit_comment', coalesce(note, ''), true);
  perform set_config('app.audit_request', coalesce(request::text, ''), true);

  update public.assignments set
    status = target,
    agent_id = case action when 'assign' then agent when 'unassign' then null else agent_id end,
    reason = case
      when action in ('decline', 'cancel') then note
      when action in ('assign', 'unassign') then null
      else reason end,
    return_comment = case
      when action in ('curator_return', 'admin_return') then note
      when action in ('assign', 'unassign') then null
      else return_comment end,
    overdue_from = case when action in ('reopen', 'assign') then null else overdue_from end,
    late_until = case
      when action = 'reopen' then now() + interval '48 hours'
      -- Новый агент после дедлайна периода (просрочка, отказ после переназначения,
      -- смена агента после «Разрешить сдать») получает свои 48 часов, иначе не сможет принять.
      when action = 'assign' and (task.status = 'overdue'
        or (select p.deadline from public.periods p where p.id = task.period_id) < now())
        then now() + interval '48 hours'
      when action in ('assign', 'unassign') then null
      else late_until end
  where id = task.id;

  if action = 'submit' then
    update public.reports set submitted_at = now() where assignment_id = task.id;
  end if;

  perform set_config('app.audit_comment', '', true);
  perform set_config('app.audit_request', '', true);
  return target;
end $function$
;

CREATE OR REPLACE FUNCTION public.send_plan(period uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target public.periods;
  row record;
  curator uuid;
  task uuid;
  sent integer := 0;
  touched uuid[] := '{}';
  processed uuid[] := '{}';
  scope uuid := public.my_scope_city();
begin
  if not public.has_permission('plan.manage') then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  select * into target from public.periods where id = period for update;
  if not found then
    raise exception 'Период не найден' using errcode = 'P0002';
  end if;
  -- Сохранение черновика во время отправки ждёт её конца и остаётся неотправленной правкой.
  perform 1 from public.plan_items i where i.period_id = period for update;

  for row in
    select l.id as location_id, l.address, l.city_id, l.curator_id as location_curator,
      coalesce(i.included, l.status = 'active') as included,
      i.location_id is not null as has_item, coalesce(i.changed, true) as changed,
      i.curator_id as item_curator, i.requirements as item_requirements,
      b.visit_requirements as template,
      a.id as assignment_id, a.status as assignment_status,
      a.curator_id as assignment_curator,
      exists (
        select 1 from public.assignments x
        where x.period_id = period and x.location_id = l.id and x.status = 'cancelled'
      ) as cancelled,
      exists (
        select 1 from public.questionnaire_versions v
        where v.questionnaire_id = coalesce(l.questionnaire_id, b.questionnaire_id)
          and v.status = 'published'
      ) as has_questionnaire
    from public.locations l
    join public.brands b on b.id = l.brand_id
    left join public.plan_items i on i.period_id = period and i.location_id = l.id
    -- Отказ агента место занимает: куратор переназначает то же задание.
    left join public.assignments a on a.period_id = period and a.location_id = l.id
      and a.status <> 'cancelled'
    -- Админ города отправляет план только своего города (#42).
    where scope is null or l.city_id = scope
    order by l.id
  loop
    if row.has_item then
      processed := processed || row.location_id;
    end if;
    curator := coalesce(row.item_curator, row.location_curator);

    if row.assignment_id is null then
      continue when not row.included;
      -- Отменённое задание не возвращается само: только если админ снова включил локацию.
      continue when row.cancelled and not (row.has_item and row.changed);
      perform public.plan_check_curator(curator, row.city_id, row.address);
      if not row.has_questionnaire then
        raise exception 'У локации «%» нет опубликованного опросника', row.address
          using errcode = '23514', hint = 'no_questionnaire';
      end if;
      insert into public.assignments (period_id, location_id, curator_id, status)
      values (period, row.location_id, curator, 'planned')
      returning id into task;
      insert into public.assignment_requirements (assignment_id, text, position)
      select task, r.text, r.n - 1
      from unnest(coalesce(row.item_requirements, row.template)) with ordinality as r (text, n)
      where btrim(r.text) <> '';
      touched := touched || curator;
      sent := sent + 1;
      continue;
    end if;

    -- Задание уже отправлено: трогаем, только если строку правили после отправки.
    continue when not (row.has_item and row.changed);

    if not row.included then
      if row.assignment_status <> 'planned' then
        raise exception 'Локацию «%» уже назначили агенту: снимите задание на доске', row.address
          using errcode = '23514', hint = 'assignment_started';
      end if;
      perform public.audit_write('assignment', row.assignment_id, 'removed_from_plan',
        row.assignment_curator::text, null);
      delete from public.assignments where id = row.assignment_id;
      touched := touched || row.assignment_curator;
      sent := sent + 1;
      continue;
    end if;

    if curator is distinct from row.assignment_curator then
      if row.assignment_status <> 'planned' then
        raise exception 'Локацию «%» уже назначили агенту: куратора меняют на доске', row.address
          using errcode = '23514', hint = 'assignment_started';
      end if;
      perform public.plan_check_curator(curator, row.city_id, row.address);
      update public.assignments set curator_id = curator where id = row.assignment_id;
      perform public.audit_write('assignment', row.assignment_id, 'curator_changed',
        row.assignment_curator::text, curator::text);
      touched := touched || row.assignment_curator || curator;
    end if;

    if row.item_requirements is not null and row.item_requirements is distinct from array(
      select r.text from public.assignment_requirements r
      where r.assignment_id = row.assignment_id order by r.position, r.id
    ) then
      if row.assignment_status not in ('planned', 'assigned') then
        raise exception 'Агент уже взялся за задание в «%»: требования не изменить', row.address
          using errcode = '23514', hint = 'assignment_started';
      end if;
      delete from public.assignment_requirements where assignment_id = row.assignment_id;
      insert into public.assignment_requirements (assignment_id, text, position)
      select row.assignment_id, r.text, r.n - 1
      from unnest(row.item_requirements) with ordinality as r (text, n)
      where btrim(r.text) <> '';
      touched := touched || curator;
    end if;
    sent := sent + 1;
  end loop;

  update public.plan_items i set changed = false
  where i.period_id = period and i.location_id = any (processed);
  if scope is null then
    update public.periods set plan_sent_at = now() where id = period;
    insert into public.period_city_plans (period_id, city_id)
    select period, c.id from public.cities c
    on conflict (period_id, city_id) do update set sent_at = now();
  else
    insert into public.period_city_plans (period_id, city_id) values (period, scope)
    on conflict (period_id, city_id) do update set sent_at = now();
  end if;

  -- «Новый план периода» (SPEC, раздел 10) — каждому куратору, чьи задания изменились.
  insert into public.notifications (user_id, type, payload)
  select distinct c, 'plan_sent', jsonb_build_object(
    'periodId', period, 'startsOn', target.starts_on, 'endsOn', target.ends_on)
  from unnest(touched) as c
  where c is not null;

  return sent;
end $function$
;

CREATE OR REPLACE FUNCTION public.plan_rows(period uuid)
 RETURNS TABLE(location_id uuid, city_id uuid, city_name text, brand_name text, address text, location_active boolean, location_curator_id uuid, has_questionnaire boolean, check_limit integer, template text[], item_included boolean, item_curator_id uuid, item_requirements text[], item_changed boolean, assignment_id uuid, assignment_status assignment_status, assignment_curator_id uuid, assignment_requirements text[], cancelled boolean, last_visit_at timestamp with time zone, last_score_points integer, last_score_max integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope uuid;
begin
  if not public.has_permission('plan.manage') then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  scope := public.my_scope_city();
  return query
  select l.id, l.city_id, c.name, b.name, l.address, l.status = 'active', l.curator_id,
    exists (
      select 1 from public.questionnaire_versions v
      where v.questionnaire_id = coalesce(l.questionnaire_id, b.questionnaire_id)
        and v.status = 'published'
    ),
    coalesce(l.check_limit, b.check_limit), b.visit_requirements,
    i.included, i.curator_id, i.requirements, i.changed,
    a.id, a.status, a.curator_id,
    case when a.id is not null then array(
      select r.text from public.assignment_requirements r
      where r.assignment_id = a.id order by r.position, r.id
    ) end,
    a.id is null and exists (
      select 1 from public.assignments x
      where x.period_id = period and x.location_id = l.id and x.status = 'cancelled'
    ),
    last.visited_at, last.score_points, last.score_max
  from public.locations l
  join public.cities c on c.id = l.city_id
  join public.brands b on b.id = l.brand_id
  left join public.plan_items i on i.period_id = period and i.location_id = l.id
  left join public.assignments a on a.period_id = period and a.location_id = l.id
    and a.status <> 'cancelled'
  left join lateral (
    -- Прошлый визит: последний сданный отчёт в более ранних периодах.
    select coalesce(r.visit_started_at, r.submitted_at) as visited_at, r.score_points, r.score_max
    from public.assignments pa
    join public.periods pp on pp.id = pa.period_id
    join public.reports r on r.assignment_id = pa.id
    where pa.location_id = l.id
      and pp.starts_on < (select starts_on from public.periods where id = period)
      and pa.status in ('curator_review', 'admin_review', 'approved')
    order by pp.starts_on desc, coalesce(r.visit_started_at, r.submitted_at) desc nulls last
    limit 1
  ) last on true
  where scope is null or l.city_id = scope
  order by c.name, b.name, l.address;
end $function$
;

CREATE OR REPLACE FUNCTION public.board_periods()
 RETURNS TABLE(id uuid, starts_on date, ends_on date, deadline timestamp with time zone, overdue integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_period public.periods;
  admin boolean := public.has_permission('plan.manage');
  scope uuid := public.my_scope_city();
begin
  if not (public.has_permission('assignments.assign') or admin) then
    raise exception 'Нет права вести доску' using errcode = '42501';
  end if;
  current_period := public.ensure_period((now() at time zone 'Asia/Bishkek')::date);
  return query
  select p.id, p.starts_on, p.ends_on, p.deadline,
    (select count(*)::integer from public.assignments a
     join public.locations l on l.id = a.location_id
     where a.period_id = p.id and a.status = 'overdue'
       and ((admin and (scope is null or l.city_id = scope)) or a.curator_id = auth.uid()))
  from public.periods p
  where p.id = current_period.id
     or exists (
       select 1 from public.assignments a
       join public.locations l on l.id = a.location_id
       where a.period_id = p.id and a.status <> 'cancelled'
         and ((admin and (scope is null or l.city_id = scope)) or a.curator_id = auth.uid())
         and (p.starts_on >= current_period.starts_on - 31
              or a.status not in ('admin_review', 'approved')))
  -- Текущий период первым: его доска открывается по умолчанию.
  order by p.id = current_period.id desc, p.starts_on desc;
end $function$
;

CREATE OR REPLACE FUNCTION public.board_tasks(period uuid)
 RETURNS TABLE(id uuid, status assignment_status, location_id uuid, brand_name text, address text, city_name text, curator_id uuid, agent_id uuid, agent_name text, reason text, return_comment text, late_until timestamp with time zone, check_limit integer, requirements text[], questions integer, answered integer, score_points integer, score_max integer, receipt_amount integer, photos integer, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  admin boolean := public.has_permission('plan.manage');
  scope uuid := public.my_scope_city();
begin
  if not (public.has_permission('assignments.assign') or admin) then
    raise exception 'Нет права вести доску' using errcode = '42501';
  end if;
  return query
  select a.id, a.status, a.location_id, b.name, l.address, c.name, a.curator_id,
    a.agent_id, ag.full_name, a.reason, a.return_comment, a.late_until, a.check_limit,
    array(select r.text from public.assignment_requirements r
          where r.assignment_id = a.id order by r.position, r.id),
    (select count(*)::integer from public.questions q where q.version_id = a.questionnaire_version_id),
    (select count(*)::integer from public.answers x
     where x.report_id = rep.id and (x.option_id is not null or x.not_applicable)),
    case when shown then rep.score_points end,
    case when shown then rep.score_max end,
    case when shown then rep.receipt_amount end,
    case when shown then (select count(*)::integer from public.photos f where f.report_id = rep.id) end,
    a.updated_at
  from public.assignments a
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  left join public.profiles ag on ag.id = a.agent_id
  left join public.reports rep on rep.assignment_id = a.id
  cross join lateral (
    select a.status in ('curator_review', 'admin_review', 'approved', 'returned') as shown
  ) s
  where a.period_id = period and a.status <> 'cancelled'
    and ((admin and (scope is null or l.city_id = scope)) or a.curator_id = auth.uid())
  order by b.name, l.address;
end $function$
;

CREATE OR REPLACE FUNCTION public.review_queue(task uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, status assignment_status, brand_name text, address text, city_name text, agent_name text, curator_name text, period_starts_on date, period_ends_on date, submitted_at timestamp with time zone, score_points integer, score_max integer, receipt_amount integer, check_limit integer, returns integer, return_comment text, updated_at timestamp with time zone, curator_approved_at timestamp with time zone, admin_returned boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  admin boolean := public.has_permission('reports.review_admin');
  scope uuid := public.my_scope_city();
begin
  if not (admin or public.has_permission('reports.review_curator')) then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  return query
  select a.id, a.status, b.name, l.address, c.name, ag.full_name, cu.full_name,
    p.starts_on, p.ends_on, rep.submitted_at, rep.score_points, rep.score_max,
    rep.receipt_amount, a.check_limit,
    (select count(*)::integer from public.report_returns rr where rr.report_id = rep.id),
    a.return_comment, a.updated_at,
    (select max(l.created_at) from public.audit_log l
      where l.entity = 'assignment' and l.entity_id = a.id and l.action = 'status_changed'
        and l.to_value = 'admin_review'),
    coalesce((select l.from_value = 'admin_review' and l.to_value = 'curator_review'
      from public.audit_log l
      where l.entity = 'assignment' and l.entity_id = a.id and l.action = 'status_changed'
      order by l.created_at desc, l.id desc limit 1), false)
  from public.assignments a
  join public.periods p on p.id = a.period_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  join public.reports rep on rep.assignment_id = a.id
  left join public.profiles ag on ag.id = a.agent_id
  left join public.profiles cu on cu.id = a.curator_id
  where (a.status in ('curator_review', 'admin_review', 'returned')
         or (admin and a.status = 'approved'
             and (task is not null
                  or p.ends_on >= (now() at time zone 'Asia/Bishkek')::date - 62)))
    and (task is null or a.id = task)
    and ((admin and (scope is null or l.city_id = scope)) or a.curator_id = auth.uid())
  order by rep.submitted_at desc nulls last;
end $function$
;

CREATE OR REPLACE FUNCTION public.analytics_overview(period uuid, city uuid DEFAULT NULL::uuid, brand uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope uuid := public.analytics_scope();
  city_scope uuid := public.my_scope_city();
  prev uuid;
  result jsonb;
begin
  if not exists (select 1 from public.periods where id = period) then
    raise exception 'Период не найден' using errcode = 'P0002';
  end if;
  prev := public.previous_period(period);

  with rep as materialized (
    select * from public.analytics_reports(array_remove(array[period, prev], null), city, brand)
  ),
  location_categories as (
    -- Средний процент категории в каждой локации за период: для «проседает в N локациях».
    select r.location_id, e.key::uuid as category_id, avg((e.value ->> 'percent')::numeric) as pct
    from rep r, jsonb_each(coalesce(r.details -> 'byCategory', '{}')) e
    where r.period_id = period and e.value ->> 'percent' is not null
    group by r.location_id, e.key
  )
  select jsonb_build_object(
    'period', period,
    'previousPeriod', prev,
    'score', (
      select jsonb_build_object(
        'percent', avg(r.percent) filter (where r.period_id = period),
        'points', avg(r.points) filter (where r.period_id = period and r.percent is not null),
        'maximum', avg(r.maximum) filter (where r.period_id = period and r.percent is not null),
        'reports', count(*) filter (where r.period_id = period),
        'previous', avg(r.percent) filter (where r.period_id = prev),
        'previousReports', count(*) filter (where r.period_id = prev))
      from rep r),
    'visits', (
      select jsonb_build_object(
        'total', count(*),
        'planned', count(*) filter (where a.status = 'planned'),
        'inWork', count(*) filter (where a.status in ('assigned', 'accepted', 'in_progress')),
        'submitted', count(*) filter (where a.status in ('curator_review', 'admin_review', 'approved')),
        'curatorReview', count(*) filter (where a.status = 'curator_review'),
        'adminReview', count(*) filter (where a.status = 'admin_review'),
        'approved', count(*) filter (where a.status = 'approved'),
        'returned', count(*) filter (where a.status = 'returned'),
        'declined', count(*) filter (where a.status = 'declined'),
        'overdue', count(*) filter (where a.status = 'overdue'))
      from public.assignments a
      join public.locations l on l.id = a.location_id
      where a.period_id = period and a.status <> 'cancelled'
        and (scope is null or a.curator_id = scope)
        and (city_scope is null or l.city_id = city_scope)
        and (analytics_overview.city is null or l.city_id = analytics_overview.city)
        and (analytics_overview.brand is null or l.brand_id = analytics_overview.brand)),
    'payouts', (
      select jsonb_build_object('pending', count(*), 'amount', coalesce(sum(p.amount), 0))
      from public.payouts p
      join public.assignments a on a.id = p.assignment_id
      join public.locations l on l.id = a.location_id
      where a.period_id = period and p.status = 'pending'
        and (scope is null or a.curator_id = scope)
        and (city_scope is null or l.city_id = city_scope)
        and (analytics_overview.city is null or l.city_id = analytics_overview.city)
        and (analytics_overview.brand is null or l.brand_id = analytics_overview.brand)),
    'cities', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'percent', g.percent,
          'reports', g.reports, 'previous', g.previous) order by c.name)
      from (
        select r.city_id,
          avg(r.percent) filter (where r.period_id = period) as percent,
          count(*) filter (where r.period_id = period) as reports,
          avg(r.percent) filter (where r.period_id = prev) as previous
        from rep r group by r.city_id) g
      join public.cities c on c.id = g.city_id), '[]'),
    'brands', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'percent', g.percent,
          'reports', g.reports, 'previous', g.previous) order by b.name)
      from (
        select r.brand_id,
          avg(r.percent) filter (where r.period_id = period) as percent,
          count(*) filter (where r.period_id = period) as reports,
          avg(r.percent) filter (where r.period_id = prev) as previous
        from rep r group by r.brand_id) g
      join public.brands b on b.id = g.brand_id), '[]'),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name,
          'percent', g.percent, 'reports', g.reports, 'previous', g.previous,
          'locations', g.locations, 'low', g.low) order by c.code)
      from (
        select v.category_id,
          avg(v.percent) filter (where v.period_id = period) as percent,
          count(v.percent) filter (where v.period_id = period) as reports,
          avg(v.percent) filter (where v.period_id = prev) as previous,
          (select count(*) from location_categories w where w.category_id = v.category_id) as locations,
          (select count(*) from location_categories w
           where w.category_id = v.category_id and w.pct < 50) as low
        from (
          select r.period_id, e.key::uuid as category_id, (e.value ->> 'percent')::numeric as percent
          from rep r, jsonb_each(coalesce(r.details -> 'byCategory', '{}')) e
        ) v
        group by v.category_id) g
      join public.categories c on c.id = g.category_id), '[]')
  ) into result;
  return result;
end $function$
;

CREATE OR REPLACE FUNCTION public.analytics_agents(min_visits integer DEFAULT 3, gap numeric DEFAULT 10)
 RETURNS TABLE(agent_id uuid, full_name text, city_id uuid, curator_id uuid, visits integer, overdue integer, declined integer, submitted integer, returned integer, percent numeric, compared integer, bias numeric, label text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope uuid := public.analytics_scope();
  city_scope uuid := public.my_scope_city();
begin
  return query
  with agents as (
    select p.id, p.full_name, p.city_id, p.curator_id
    from public.profiles p
    where p.role = 'agent' and (scope is null or p.curator_id = scope)
      and (city_scope is null or p.city_id = city_scope)
  ),
  -- Все принятые отчёты с баллом: для сравнения нужны и чужие агенты.
  rep as (
    select r.id as report_id, a.agent_id, a.location_id,
      least(100, greatest(0, r.score_points * 100.0 / r.score_max)) as pct
    from public.assignments a
    join public.reports r on r.assignment_id = a.id
    where a.status = 'approved' and r.score_max > 0 and a.agent_id is not null
  ),
  loc as (
    select x.location_id, x.agent_id, sum(x.pct) as total, count(*) as n
    from rep x group by x.location_id, x.agent_id
  ),
  -- Отклонение отчёта от среднего других агентов в той же локации.
  diff as (
    select x.agent_id,
      x.pct - (sum(o.total) / sum(o.n)) as d
    from rep x
    join loc o on o.location_id = x.location_id and o.agent_id <> x.agent_id
    group by x.report_id, x.agent_id, x.pct
  ),
  dev as (
    select d.agent_id, count(*)::integer as compared, avg(d.d) as bias
    from diff d group by d.agent_id
  ),
  -- Срывы и отказы — по журналу, а не по текущему статусу: просрочку потом переназначают,
  -- разрешают сдать или снимают с отключённого агента, но срыв за агентом остаётся.
  -- Агент события — тот, кто стоял на задании в момент перехода.
  events as (
    select l.to_value as kind,
      case
        when prior.found then prior.agent
        when later.found then later.agent
        else a.agent_id::text
      end as agent
    from public.audit_log l
    join public.assignments a on a.id = l.entity_id
    left join lateral (
      select true as found, b.to_value as agent from public.audit_log b
      where b.entity = 'assignment' and b.entity_id = l.entity_id
        and b.action = 'agent_changed' and b.id < l.id
      order by b.id desc limit 1
    ) prior on true
    left join lateral (
      select true as found, f.from_value as agent from public.audit_log f
      where f.entity = 'assignment' and f.entity_id = l.entity_id
        and f.action = 'agent_changed' and f.id > l.id
      order by f.id limit 1
    ) later on true
    where l.entity = 'assignment' and l.action = 'status_changed'
      and l.to_value in ('overdue', 'declined')
  ),
  tasks as (
    select e.agent::uuid as agent_id,
      count(*) filter (where e.kind = 'overdue')::integer as overdue,
      count(*) filter (where e.kind = 'declined')::integer as declined
    from events e where e.agent is not null group by e.agent
  ),
  sent as (
    select a.agent_id, count(*)::integer as submitted,
      count(*) filter (where exists (
        select 1 from public.report_returns rr where rr.report_id = r.id))::integer as returned
    from public.assignments a
    join public.reports r on r.assignment_id = a.id
    where r.submitted_at is not null and a.agent_id is not null
    group by a.agent_id
  )
  select g.id, g.full_name, g.city_id, g.curator_id,
    -- Визиты — все принятые отчёты, и с максимумом 0 тоже: процента у них нет, а визит был.
    (select count(*)::integer from public.assignments a
      join public.reports r on r.assignment_id = a.id
      where a.agent_id = g.id and a.status = 'approved'),
    coalesce(t.overdue, 0), coalesce(t.declined, 0),
    coalesce(s.submitted, 0), coalesce(s.returned, 0),
    (select avg(x.pct) from rep x where x.agent_id = g.id),
    coalesce(v.compared, 0), v.bias,
    case when coalesce(v.compared, 0) >= min_visits and v.bias >= gap then 'generous'
         when coalesce(v.compared, 0) >= min_visits and v.bias <= -gap then 'strict' end
  from agents g
  left join tasks t on t.agent_id = g.id
  left join sent s on s.agent_id = g.id
  left join dev v on v.agent_id = g.id
  order by g.full_name;
end $function$
;

CREATE OR REPLACE FUNCTION public.analytics_periods()
 RETURNS TABLE(id uuid, starts_on date, ends_on date, reports integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope uuid := public.analytics_scope();
  city_scope uuid := public.my_scope_city();
  current_period public.periods := public.ensure_period((now() at time zone 'Asia/Bishkek')::date);
begin
  return query
  select p.id, p.starts_on, p.ends_on,
    (select count(*)::integer from public.assignments a
     join public.reports r on r.assignment_id = a.id
     where a.period_id = p.id and a.status = 'approved' and r.score_max is not null
       and (scope is null or a.curator_id = scope)
       and (city_scope is null or exists (
         select 1 from public.locations l where l.id = a.location_id and l.city_id = city_scope)))
  from public.periods p
  where p.id = current_period.id or p.starts_on < current_period.starts_on
  order by p.starts_on desc;
end $function$
;

CREATE OR REPLACE FUNCTION public.analytics_reports(periods uuid[], city uuid DEFAULT NULL::uuid, brand uuid DEFAULT NULL::uuid)
 RETURNS TABLE(report_id uuid, assignment_id uuid, period_id uuid, location_id uuid, city_id uuid, brand_id uuid, agent_id uuid, curator_id uuid, version_id uuid, points integer, maximum integer, percent numeric, details jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope uuid := public.analytics_scope();
  city_scope uuid := public.my_scope_city();
begin
  return query
  select r.id, a.id, a.period_id, l.id, l.city_id, l.brand_id, a.agent_id, a.curator_id,
    r.questionnaire_version_id, r.score_points, r.score_max,
    case when r.score_max > 0
      then least(100, greatest(0, r.score_points * 100.0 / r.score_max)) end,
    coalesce(r.score_details, '{}'::jsonb)
  from public.assignments a
  join public.reports r on r.assignment_id = a.id
  join public.locations l on l.id = a.location_id
  where a.period_id = any (periods) and a.status = 'approved' and r.score_max is not null
    and (scope is null or a.curator_id = scope)
    and (city_scope is null or l.city_id = city_scope)
    and (analytics_reports.city is null or l.city_id = analytics_reports.city)
    and (analytics_reports.brand is null or l.brand_id = analytics_reports.brand);
end $function$
;

CREATE OR REPLACE FUNCTION public.venue_month(month date)
 RETURNS TABLE(location_id uuid, brand_name text, address text, city_name text, visits integer, planned integer, percent numeric, report_id uuid, state text, reviewed boolean, manager_email text, sent_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope uuid;
begin
  if not public.has_permission('venue_reports.manage') then
    raise exception 'Нет доступа' using errcode = '42501';
  end if;
  scope := public.my_scope_city();
  return query
  with tasks as (
    select a.location_id,
      count(*) filter (where a.status = 'approved')::integer as visits,
      count(*)::integer as planned,
      count(*) filter (where a.status not in ('approved', 'declined', 'overdue'))::integer as open
    from public.assignments a
    where a.period_id = any (public.month_periods(venue_month.month)) and a.status <> 'cancelled'
    group by a.location_id
  ),
  scores as (
    select r.location_id, avg(r.percent) as percent
    from public.analytics_reports(public.month_periods(venue_month.month)) r group by r.location_id
  )
  select l.id, b.name, l.address, c.name, t.visits, t.planned, s.percent, v.id,
    case when v.status is not null and v.status <> 'draft' then v.status
         when t.open > 0 or t.visits = 0 then 'waiting'
         else 'draft' end,
    coalesce(v.reviewed, false),
    coalesce(v.manager_email, l.manager_email), v.sent_at
  from tasks t
  join public.locations l on l.id = t.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  left join scores s on s.location_id = l.id
  left join public.venue_reports v on v.location_id = l.id and v.month = venue_month.month
  where scope is null or l.city_id = scope
  order by c.name, b.name, l.address;
end $function$
;

CREATE OR REPLACE FUNCTION public.payout_periods()
 RETURNS TABLE(id uuid, starts_on date, ends_on date, pending integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_period public.periods;
  scope uuid := public.my_scope_city();
begin
  if not public.has_permission('payouts.manage') then
    raise exception 'Нет права вести выплаты' using errcode = '42501';
  end if;
  current_period := public.ensure_period((now() at time zone 'Asia/Bishkek')::date);
  return query
  select p.id, p.starts_on, p.ends_on,
    (select count(*)::integer from public.payouts pay
     join public.assignments a on a.id = pay.assignment_id
     join public.locations l on l.id = a.location_id
     where a.period_id = p.id and pay.status = 'pending' and (scope is null or l.city_id = scope))
  from public.periods p
  where p.id = current_period.id
     or exists (select 1 from public.payouts pay
                join public.assignments a on a.id = pay.assignment_id
                join public.locations l on l.id = a.location_id
                where a.period_id = p.id and (scope is null or l.city_id = scope))
  order by p.starts_on desc;
end $function$
;

CREATE OR REPLACE FUNCTION public.payouts_register(period uuid)
 RETURNS TABLE(id uuid, assignment_id uuid, agent_id uuid, agent_name text, brand_name text, address text, city_name text, visit_at timestamp with time zone, receipt_amount integer, check_limit integer, amount integer, status payout_status, sent_at timestamp with time zone, received_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope uuid := public.my_scope_city();
begin
  if not public.has_permission('payouts.manage') then
    raise exception 'Нет права вести выплаты' using errcode = '42501';
  end if;
  return query
  select pay.id, a.id, pay.agent_id, ag.full_name, b.name, l.address, c.name,
    coalesce(rep.visit_started_at, rep.submitted_at), rep.receipt_amount, a.check_limit,
    pay.amount, pay.status, pay.sent_at, pay.received_at
  from public.payouts pay
  join public.assignments a on a.id = pay.assignment_id
  join public.locations l on l.id = a.location_id
  join public.brands b on b.id = l.brand_id
  join public.cities c on c.id = l.city_id
  left join public.reports rep on rep.assignment_id = a.id
  left join public.profiles ag on ag.id = pay.agent_id
  where a.period_id = period and (scope is null or l.city_id = scope)
  order by ag.full_name, b.name, l.address;
end $function$
;

CREATE OR REPLACE FUNCTION public.mark_payouts(payouts uuid[], action text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed integer;
begin
  if action is null or action not in ('send', 'unsend', 'receive') then
    raise exception 'Неизвестное действие с выплатой' using errcode = '23514', hint = 'invalid_action';
  end if;
  if action in ('send', 'unsend') and not public.has_permission('payouts.manage') then
    raise exception 'Нет права вести выплаты' using errcode = '42501';
  end if;
  if action = 'receive' and not public.has_permission('reports.fill') then
    raise exception 'Подтвердить получение может только агент' using errcode = '42501';
  end if;

  update public.payouts p set
    status = case action when 'send' then 'sent' when 'unsend' then 'pending' else 'received' end::public.payout_status,
    sent_at = case action when 'send' then now() when 'unsend' then null else p.sent_at end,
    received_at = case action when 'receive' then now() else null end
  where p.id = any (coalesce(payouts, '{}'))
    and p.status = case action when 'send' then 'pending' else 'sent' end::public.payout_status
    and (action <> 'receive' or p.agent_id = auth.uid())
    -- Админ города отмечает только выплаты своего города (#42).
    and (action = 'receive' or public.in_scope((select l.city_id from public.assignments a
      join public.locations l on l.id = a.location_id where a.id = p.assignment_id)));
  get diagnostics changed = row_count;
  return changed;
end $function$
;

CREATE OR REPLACE FUNCTION public.team_agents()
 RETURNS TABLE(id uuid, full_name text, phone text, city_id uuid, curator_id uuid, status user_status, joined boolean, invite_expires_at timestamp with time zone, task_label text, task_status assignment_status, visits integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id, p.full_name, p.phone, p.city_id, p.curator_id, p.status,
    exists (select 1 from public.agent_invites i where i.agent_id = p.id and i.used_at is not null),
    (select max(i.expires_at) from public.agent_invites i
     where i.agent_id = p.id and i.used_at is null and i.revoked_at is null and i.expires_at > now()),
    t.label, t.status,
    (select count(*)::integer from public.assignments a where a.agent_id = p.id and a.status = 'approved')
  from public.profiles p
  left join lateral (
    select b.name || ' · ' || l.address as label, a.status
    from public.assignments a
    join public.locations l on l.id = a.location_id
    join public.brands b on b.id = l.brand_id
    where a.agent_id = p.id
      and a.status in ('assigned', 'accepted', 'in_progress', 'curator_review', 'admin_review',
                       'returned', 'declined', 'overdue')
    order by a.updated_at desc
    limit 1
  ) t on true
  where p.role = 'agent'
    and ((public.has_permission('team.curators.manage') and public.in_scope(p.city_id))
         or (public.has_permission('team.agents.manage') and p.curator_id = auth.uid()))
  order by p.full_name
$function$
;

CREATE OR REPLACE FUNCTION public.board_agents(assignment uuid)
 RETURNS TABLE(id uuid, full_name text, phone text, active_tasks integer, last_visit_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  task public.assignments;
begin
  select * into task from public.assignments a where a.id = assignment;
  if task.id is null
     or not ((public.has_permission('plan.manage') and public.location_in_scope(task.location_id))
             or (public.has_permission('assignments.assign') and task.curator_id = auth.uid())) then
    raise exception 'Задание не найдено' using errcode = 'P0002';
  end if;
  return query
  select p.id, p.full_name, p.phone,
    (select count(*)::integer from public.assignments x
     where x.agent_id = p.id and x.id <> task.id
       and x.status in ('assigned', 'accepted', 'in_progress', 'returned')),
    (select max(coalesce(r.visit_started_at, r.submitted_at, x.updated_at))
     from public.assignments x
     left join public.reports r on r.assignment_id = x.id
     where x.agent_id = p.id and x.location_id = task.location_id and x.id <> task.id
       -- Начатый визит считается, даже если задание потом просрочили или отменили.
       and (x.status in ('curator_review', 'admin_review', 'approved', 'returned', 'in_progress')
            or r.visit_started_at is not null))
  from public.profiles p
  where p.role = 'agent' and p.status = 'active' and p.curator_id = task.curator_id
  order by p.full_name;
end $function$
;

-- Средние по бренду и сети в отчёте заведению — по всей сети, кто бы его ни открыл или
-- отправил: иначе у админа города «бренд в среднем» считался бы только по его городу
-- и замораживался так в snapshot. Только для внутренних функций, клиенту не выдана.
create function public.network_reports(periods uuid[], brand uuid default null)
returns table (location_id uuid, percent numeric)
language sql stable security definer set search_path = '' as $$
  select l.id,
    case when r.score_max > 0
      then least(100, greatest(0, r.score_points * 100.0 / r.score_max)) end
  from public.assignments a
  join public.reports r on r.assignment_id = a.id
  join public.locations l on l.id = a.location_id
  where a.period_id = any (periods) and a.status = 'approved' and r.score_max is not null
    and (network_reports.brand is null or l.brand_id = network_reports.brand)
$$;
revoke execute on function public.network_reports(uuid[], uuid) from public, anon, authenticated;

create or replace function public.venue_report_live(report uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with recursive v as (
    select * from public.venue_reports where id = report
  ),
  per as (
    -- Выбранные периоды месяца; пусто — все.
    select p.id, p.starts_on, p.ends_on from public.periods p, v
    where p.id = any (public.month_periods(v.month))
      and (cardinality(v.period_ids) = 0 or p.id = any (v.period_ids))
  ),
  rep as (
    select r.*, x.visit_started_at, x.visit_ended_at, x.submitted_at, x.review, x.waiter_name,
      p.starts_on, p.ends_on
    from v, public.analytics_reports(array(select id from per)) r
    join public.reports x on x.id = r.report_id
    join public.periods p on p.id = r.period_id
    where r.location_id = v.location_id
  ),
  prev as (
    select avg(r.percent) as percent from v,
      public.analytics_reports(public.month_periods((v.month - interval '1 month')::date)) r
    where r.location_id = v.location_id
  ),
  brand as (
    select avg(r.percent) as percent from v
    join public.locations l on l.id = v.location_id,
      public.network_reports(array(select id from per), l.brand_id) r
  ),
  network as (
    select avg(r.percent) as percent from public.network_reports(array(select id from per)) r
  ),
  cats as (
    select c.id, c.code, c.name, avg((e.value ->> 'percent')::numeric) as percent
    from rep r, jsonb_each(coalesce(r.details -> 'byCategory', '{}')) e
    join public.categories c on c.id::text = e.key
    where e.value ->> 'percent' is not null
    group by c.id, c.code, c.name
  ),
  ans as (
    select x.lineage_id, x.question_text, x.percent, x.points, x.maximum, x.report_id
    from v, public.analytics_answers(array(select id from per), null, null, v.location_id) x
    where x.percent is not null
  ),
  qs as (
    select distinct on (a.lineage_id) a.lineage_id, a.question_text,
      avg(a.percent) over (partition by a.lineage_id) as percent
    from ans a order by a.lineage_id
  ),
  shown (report_id, question_id) as (
    select r.report_id, q.id
    from rep r join public.questions q on q.version_id = r.version_id
    where q.show_if_option_ids is null
    union
    select s.report_id, c.id
    from shown s
    join public.questions c on c.show_if_question_id = s.question_id
    join public.answers x on x.report_id = s.report_id and x.question_id = s.question_id
    where x.option_id = any (c.show_if_option_ids)
  ),
  note as (
    select r.assignment_id::text || ':' || q.id::text as key, r.visit_started_at,
      r.submitted_at, q.text as question, sn.title as section, nullif(btrim(x.note), '') as note,
      -- Только id фото: в пути хранилища есть id агента, его в отчёт не отдаём.
      coalesce((select jsonb_agg(jsonb_build_object('id', ph.id,
          'hidden', ph.id = any (v.hidden_photos)) order by ph.created_at)
        from public.photos ph where ph.report_id = r.report_id and ph.question_id = q.id), '[]')
        as photos,
      sn.position as sp, q.position as qp
    from v, rep r
    join shown sh on sh.report_id = r.report_id
    join public.questions q on q.id = sh.question_id
    join public.sections sn on sn.id = q.section_id
    left join public.answers x on x.report_id = r.report_id and x.question_id = q.id
    where nullif(btrim(x.note), '') is not null
       or exists (select 1 from public.photos ph where ph.report_id = r.report_id and ph.question_id = q.id)
    union all
    select r.assignment_id::text || ':review', r.visit_started_at, r.submitted_at, null, null,
      btrim(r.review), '[]'::jsonb, -1, -1
    from rep r where nullif(btrim(r.review), '') is not null
  )
  select jsonb_build_object(
    'id', v.id,
    'month', v.month,
    'status', v.status,
    'location', (select jsonb_build_object('id', l.id, 'brand_name', b.name, 'address', l.address,
        'city_name', c.name)
      from public.locations l join public.brands b on b.id = l.brand_id
      join public.cities c on c.id = l.city_id where l.id = v.location_id),
    'periods', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'starts_on', p.starts_on,
        'ends_on', p.ends_on, 'selected', cardinality(v.period_ids) = 0 or p.id = any (v.period_ids))
        order by p.starts_on), '[]')
      from public.periods p where p.id = any (public.month_periods(v.month))),
    'percent', (select avg(r.percent) from rep r),
    'reports', (select count(*) from rep),
    'previous', (select percent from prev),
    'brand', (select percent from brand),
    'network', (select percent from network),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code,
        'name', c.name, 'percent', c.percent) order by c.code) from cats c), '[]'),
    'visits', coalesce((select jsonb_agg(jsonb_build_object(
        'assignment_id', r.assignment_id, 'starts_on', r.starts_on, 'ends_on', r.ends_on,
        'started_at', coalesce(r.visit_started_at, r.submitted_at), 'ended_at', r.visit_ended_at,
        'percent', r.percent) order by coalesce(r.visit_started_at, r.submitted_at)) from rep r), '[]'),
    'strengths', coalesce((select jsonb_agg(jsonb_build_object('text', q.question_text,
        'percent', q.percent) order by q.percent desc, q.question_text)
      from (select * from qs where percent >= 100 order by question_text limit 5) q), '[]'),
    'weaknesses', coalesce((select jsonb_agg(jsonb_build_object('text', q.question_text,
        'percent', q.percent) order by q.percent, q.question_text)
      from (select * from qs where percent < 100 order by percent, question_text limit 5) q), '[]'),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('key', n.key,
        'visited_at', coalesce(n.visit_started_at, n.submitted_at), 'question', n.question,
        'section', n.section, 'note', n.note, 'photos', n.photos,
        'hidden', n.key = any (v.hidden_notes))
        order by coalesce(n.visit_started_at, n.submitted_at), n.sp, n.qp) from note n), '[]'),
    'summary', v.summary,
    'recommendations', v.recommendations,
    'reviewed', v.reviewed,
    'show_time', v.show_time,
    -- Всё скрытое, и из невыбранных периодов тоже: клиент переключает по этим спискам.
    'hidden_notes', to_jsonb(v.hidden_notes),
    'hidden_photos', to_jsonb(v.hidden_photos),
    'manager_email', coalesce(v.manager_email, (select manager_email from public.locations
      where id = v.location_id)),
    'sent_at', v.sent_at
  )
  from v
$$;
revoke execute on function public.venue_report_live(uuid) from public, anon, authenticated;

-- Отметка «план отправлен» — у каждого города своя. Админ города отправляет только свой
-- город и не трогает periods.plan_sent_at (её видит админ сети); админ сети отмечает все.
create table public.period_city_plans (
  period_id uuid not null references public.periods (id) on delete cascade,
  city_id uuid not null references public.cities (id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (period_id, city_id)
);
alter table public.period_city_plans enable row level security;
-- Пишут только функции плана (security definer); читает тот, кто ведёт план, — свой город.
grant select on public.period_city_plans to authenticated;
create policy period_city_plans_read on public.period_city_plans for select to authenticated
  using ((select public.has_permission('plan.manage')) and public.in_scope(city_id));

create or replace function public.plan_periods() returns setof public.periods
language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Bishkek')::date;
  scope uuid := public.my_scope_city();
  cur public.periods;
  nxt public.periods;
begin
  if not public.has_permission('plan.manage') then
    raise exception 'Нет права вести план' using errcode = '42501';
  end if;
  cur := public.ensure_period(today);
  nxt := public.ensure_period(cur.ends_on + 1);
  if scope is not null then
    cur.plan_sent_at := (select c.sent_at from public.period_city_plans c
                         where c.period_id = cur.id and c.city_id = scope);
    nxt.plan_sent_at := (select c.sent_at from public.period_city_plans c
                         where c.period_id = nxt.id and c.city_id = scope);
  end if;
  return next cur;
  return next nxt;
end $$;
