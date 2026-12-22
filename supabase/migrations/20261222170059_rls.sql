-- Права доступа на уровне базы (#7). Правила — в SPEC, раздел 2:
-- админ видит всё; куратор — закреплённые за ним локации, их задания и своих агентов;
-- агент — свои задания, отчёты, выплаты и уведомления. Отключённый пользователь
-- теряет доступ: my_role() и has_permission() для него пусты.
--
-- Статусы заданий, баллы, отправка отчёта и выплаты клиент напрямую не меняет:
-- это делают серверные функции жизненного цикла (#16), которые работают от
-- владельца таблиц и RLS не проходят. Здесь у клиента прав на эти колонки нет.
--
-- Все политики — только для authenticated. У гостя (anon) нет прав ни на одну
-- таблицу, поэтому его запрос получает отказ, а не пустой ответ.

-- ─── Права по умолчанию ──────────────────────────────────────────────────────

-- Supabase раздаёт anon и authenticated право вызывать каждую новую функцию
-- в public. Снимаем это для будущих функций: доступ к ним выдаётся явно.
-- Право PUBLIC на вызов Postgres выдаёт глобально, и в пределах схемы его не снять.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;

-- Гость в приложении ничего не читает: вход нужен для любого экрана.
revoke all on all tables in schema public from anon;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;

-- ─── Помощники для политик ───────────────────────────────────────────────────
-- security definer: читают таблицы в обход RLS, иначе политики ссылались бы друг
-- на друга по кругу. Отвечают только про текущего пользователя.

-- Задание видно: тому, кто ведёт план (админ); куратору задания; агенту задания,
-- если оно уже назначено (план без агента агенту не показываем).
create function public.can_see_assignment(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = assignment
      and (
        public.has_permission('plan.manage')
        or (public.has_permission('reports.review_curator') and a.curator_id = auth.uid())
        or (public.has_permission('reports.fill') and a.agent_id = auth.uid()
            and a.status <> 'planned')
      )
  )
$$;

-- Содержимое отчёта (ответы, фото, чек) видно: админу; агенту задания; куратору —
-- только после отправки (SPEC, раздел 5: куратор проверяет сданные отчёты).
create function public.can_see_report(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = assignment
      and (
        public.has_permission('reports.review_admin')
        or (public.has_permission('reports.review_curator') and a.curator_id = auth.uid()
            and a.status in ('curator_review', 'admin_review', 'approved', 'returned'))
        or (public.has_permission('reports.fill') and a.agent_id = auth.uid()
            and a.status <> 'planned')
      )
  )
$$;

-- Агент может править отчёт своего задания: пока он не отправлен или после возврата.
create function public.agent_can_edit(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = assignment
      and a.agent_id = auth.uid()
      and a.status in ('accepted', 'in_progress', 'returned')
      and public.has_permission('reports.fill')
  )
$$;

-- Задание отчёта — только если задание видно: иначе через RPC узнавали бы чужие id.
create function public.report_assignment(report uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select assignment_id from public.reports
  where id = report and public.can_see_assignment(assignment_id)
$$;

-- Локация видна: тому, кто ведёт справочники или план; её текущему куратору и
-- куратору её заданий (история после передачи); агенту, у которого там задание.
create function public.can_see_location(location uuid) returns boolean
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
$$;

-- Профиль виден: себе всегда (даже отключённому — чтобы показать причину);
-- тому, кто ведёт кураторов (админ), — все; куратору — его агенты;
-- агенту — его куратор.
create function public.can_see_profile(profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    profile = auth.uid()
    or public.has_permission('team.curators.manage')
    or (public.has_permission('team.agents.manage') and exists (
      select 1 from public.profiles p where p.id = profile and p.curator_id = auth.uid()))
    or (public.has_permission('reports.fill') and exists (
      select 1 from public.profiles me where me.id = auth.uid() and me.curator_id = profile))
$$;

-- Первая папка пути в хранилище — id задания. Мусор в пути даёт null, а не ошибку.
create function public.storage_assignment(name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(name, '/', 1)::uuid end
$$;

revoke execute on function
  public.can_see_assignment(uuid),
  public.can_see_report(uuid),
  public.agent_can_edit(uuid),
  public.report_assignment(uuid),
  public.can_see_location(uuid),
  public.can_see_profile(uuid),
  public.storage_assignment(text)
from public, anon;

grant execute on function
  public.can_see_assignment(uuid),
  public.can_see_report(uuid),
  public.agent_can_edit(uuid),
  public.report_assignment(uuid),
  public.can_see_location(uuid),
  public.can_see_profile(uuid),
  public.storage_assignment(text)
to authenticated;

-- ─── Справочники, общие для сети ─────────────────────────────────────────────
-- Города, категории, бренды и права ролей читает любой активный пользователь.

create policy cities_read on public.cities for select to authenticated
  using ((select public.my_role()) is not null);
create policy cities_write on public.cities for all to authenticated
  using ((select public.has_permission('catalog.manage')))
  with check ((select public.has_permission('catalog.manage')));

create policy categories_read on public.categories for select to authenticated
  using ((select public.my_role()) is not null);
create policy categories_write on public.categories for all to authenticated
  using ((select public.has_permission('catalog.manage')))
  with check ((select public.has_permission('catalog.manage')));

create policy brands_read on public.brands for select to authenticated
  using ((select public.my_role()) is not null);
create policy brands_write on public.brands for all to authenticated
  using ((select public.has_permission('catalog.manage')))
  with check ((select public.has_permission('catalog.manage')));

revoke insert, update, delete, truncate on public.permissions, public.role_permissions
  from authenticated;
create policy permissions_read on public.permissions for select to authenticated
  using ((select public.my_role()) is not null);
create policy role_permissions_read on public.role_permissions for select to authenticated
  using ((select public.my_role()) is not null);

-- ─── Локации ─────────────────────────────────────────────────────────────────

create policy locations_read on public.locations for select to authenticated
  using (public.can_see_location(id));
create policy locations_write on public.locations for all to authenticated
  using ((select public.has_permission('catalog.manage')))
  with check ((select public.has_permission('catalog.manage')));

-- ─── Профили ─────────────────────────────────────────────────────────────────
-- Создаёт пользователей сервер (приглашение агента #9, команда #11): нужен
-- пользователь в auth. Клиент правит только имя и статус.

revoke insert, update, delete, truncate on public.profiles from authenticated;
grant update (full_name, status) on public.profiles to authenticated;

create policy profiles_read on public.profiles for select to authenticated
  using (public.can_see_profile(id));

-- Админ — любого; куратор — своих агентов; любой — себя (только имя, см. триггер).
create policy profiles_update on public.profiles for update to authenticated
  using (
    id = (select auth.uid()) and (select public.my_role()) is not null
    or (select public.has_permission('team.curators.manage'))
    or ((select public.has_permission('team.agents.manage')) and curator_id = (select auth.uid()))
  )
  with check (
    id = (select auth.uid())
    or (select public.has_permission('team.curators.manage'))
    or ((select public.has_permission('team.agents.manage')) and curator_id = (select auth.uid()))
  );

-- Свой статус через клиент не меняет никто: куратор отключил бы себя, отключённый —
-- включил, а единственный админ, отключив себя, остался бы без входа.
-- Серверные функции (не authenticated) не ограничены.
create function public.profiles_guard_client() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated'
     and new.status is distinct from old.status
     and new.id = auth.uid() then
    raise exception 'Свой статус через приложение не меняется' using errcode = '42501';
  end if;
  return new;
end $$;

revoke execute on function public.profiles_guard_client() from public, anon, authenticated;

create trigger profiles_guard_client before update of status on public.profiles
for each row execute function public.profiles_guard_client();

-- ─── Опросники ───────────────────────────────────────────────────────────────
-- Опубликованные версии читают все активные: агент заполняет, куратор проверяет.
-- Черновики видит и правит только тот, кто ведёт опросники.

create policy questionnaires_read on public.questionnaires for select to authenticated
  using ((select public.my_role()) is not null);
create policy questionnaires_write on public.questionnaires for all to authenticated
  using ((select public.has_permission('questionnaires.manage')))
  with check ((select public.has_permission('questionnaires.manage')));

create policy versions_read on public.questionnaire_versions for select to authenticated
  using (
    (status = 'published' and (select public.my_role()) is not null)
    or (select public.has_permission('questionnaires.manage'))
  );
create policy versions_write on public.questionnaire_versions for all to authenticated
  using ((select public.has_permission('questionnaires.manage')))
  with check ((select public.has_permission('questionnaires.manage')));

create function public.version_is_readable(version uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_permission('questionnaires.manage')
    or (public.my_role() is not null and exists (
      select 1 from public.questionnaire_versions v where v.id = version and v.status = 'published'))
$$;

create function public.question_version(question uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select version_id from public.questions
  where id = question and public.version_is_readable(version_id)
$$;

revoke execute on function public.version_is_readable(uuid), public.question_version(uuid) from public, anon;
grant execute on function public.version_is_readable(uuid), public.question_version(uuid)
to authenticated;

create policy sections_read on public.sections for select to authenticated
  using (public.version_is_readable(version_id));
create policy sections_write on public.sections for all to authenticated
  using ((select public.has_permission('questionnaires.manage')))
  with check ((select public.has_permission('questionnaires.manage')));

create policy questions_read on public.questions for select to authenticated
  using (public.version_is_readable(version_id));
create policy questions_write on public.questions for all to authenticated
  using ((select public.has_permission('questionnaires.manage')))
  with check ((select public.has_permission('questionnaires.manage')));

create policy options_read on public.question_options for select to authenticated
  using (public.version_is_readable(public.question_version(question_id)));
create policy options_write on public.question_options for all to authenticated
  using ((select public.has_permission('questionnaires.manage')))
  with check ((select public.has_permission('questionnaires.manage')));

-- ─── Периоды и задания ───────────────────────────────────────────────────────

revoke delete, truncate on public.periods from authenticated;
create policy periods_read on public.periods for select to authenticated
  using ((select public.my_role()) is not null);
create policy periods_insert on public.periods for insert to authenticated
  with check ((select public.has_permission('plan.manage')));
create policy periods_update on public.periods for update to authenticated
  using ((select public.has_permission('plan.manage')))
  with check ((select public.has_permission('plan.manage')));

-- Задание создаётся в плане без агента; назначение, принятие, отказ и смена
-- статусов — серверные функции (#16). Удалить можно только пустое задание плана.
revoke update, truncate on public.assignments from authenticated;

-- Условие по колонкам самой строки, а не через can_see_assignment: иначе
-- insert ... returning (supabase-js .insert().select()) не видел бы новую строку.
-- Должно совпадать с can_see_assignment.
create policy assignments_read on public.assignments for select to authenticated
  using (
    (select public.has_permission('plan.manage'))
    or ((select public.has_permission('reports.review_curator')) and curator_id = (select auth.uid()))
    or ((select public.has_permission('reports.fill')) and agent_id = (select auth.uid())
        and status <> 'planned')
  );
create policy assignments_insert on public.assignments for insert to authenticated
  with check (
    (select public.has_permission('plan.manage')) and status = 'planned' and agent_id is null
  );
create policy assignments_delete on public.assignments for delete to authenticated
  using ((select public.has_permission('plan.manage')) and status = 'planned');

-- Требования к визиту: куратор и админ правят, пока агент не взялся за задание;
-- агент отмечает выполнение, пока заполняет отчёт.
revoke truncate on public.assignment_requirements from authenticated;

create function public.can_plan_assignment(assignment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    where a.id = assignment
      and a.status in ('planned', 'assigned')
      and (public.has_permission('plan.manage')
           or (public.has_permission('assignments.assign') and a.curator_id = auth.uid()))
  )
$$;

revoke execute on function public.can_plan_assignment(uuid) from public, anon;
grant execute on function public.can_plan_assignment(uuid) to authenticated;

create policy requirements_read on public.assignment_requirements for select to authenticated
  using (public.can_see_assignment(assignment_id));
create policy requirements_insert on public.assignment_requirements for insert to authenticated
  with check (public.can_plan_assignment(assignment_id));
create policy requirements_delete on public.assignment_requirements for delete to authenticated
  using (public.can_plan_assignment(assignment_id));
create policy requirements_update on public.assignment_requirements for update to authenticated
  using (public.can_plan_assignment(assignment_id) or public.agent_can_edit(assignment_id))
  with check (public.can_plan_assignment(assignment_id) or public.agent_can_edit(assignment_id));

-- Агент меняет только отметку «выполнено», не сам текст требования.
create function public.requirements_guard_agent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated'
     and not public.can_plan_assignment(old.assignment_id)
     and (new.text is distinct from old.text
          or new.position is distinct from old.position
          or new.assignment_id is distinct from old.assignment_id) then
    raise exception 'Агент отмечает только выполнение требования' using errcode = '42501';
  end if;
  return new;
end $$;

revoke execute on function public.requirements_guard_agent() from public, anon, authenticated;

create trigger requirements_guard_agent before update on public.assignment_requirements
for each row execute function public.requirements_guard_agent();

-- ─── Отчёты ──────────────────────────────────────────────────────────────────
-- Агент пишет черновик своего задания. Время отправки и баллы ставит сервер.

revoke insert, update, delete, truncate on public.reports from authenticated;
grant insert (assignment_id, waiter_name, visit_started_at, visit_ended_at, guests, review,
              receipt_amount, receipt_path)
  on public.reports to authenticated;
grant update (waiter_name, visit_started_at, visit_ended_at, guests, review,
              receipt_amount, receipt_path)
  on public.reports to authenticated;

create policy reports_read on public.reports for select to authenticated
  using (public.can_see_report(assignment_id));
-- Фото чека лежит в папке своего задания, как и остальные фото.
create policy reports_insert on public.reports for insert to authenticated
  with check (
    public.agent_can_edit(assignment_id)
    and (receipt_path is null or public.storage_assignment(receipt_path) = assignment_id)
  );
create policy reports_update on public.reports for update to authenticated
  using (public.agent_can_edit(assignment_id))
  with check (
    public.agent_can_edit(assignment_id)
    and (receipt_path is null or public.storage_assignment(receipt_path) = assignment_id)
  );

revoke truncate on public.answers, public.photos from authenticated;
revoke update on public.photos from authenticated;

create policy answers_read on public.answers for select to authenticated
  using (public.can_see_report(public.report_assignment(report_id)));
create policy answers_insert on public.answers for insert to authenticated
  with check (public.agent_can_edit(public.report_assignment(report_id)));
create policy answers_update on public.answers for update to authenticated
  using (public.agent_can_edit(public.report_assignment(report_id)))
  with check (public.agent_can_edit(public.report_assignment(report_id)));
create policy answers_delete on public.answers for delete to authenticated
  using (public.agent_can_edit(public.report_assignment(report_id)));

-- Путь фото начинается с id задания: по нему же проверяется хранилище.
create policy photos_read on public.photos for select to authenticated
  using (public.can_see_report(public.report_assignment(report_id)));
create policy photos_insert on public.photos for insert to authenticated
  with check (
    public.agent_can_edit(public.report_assignment(report_id))
    and public.storage_assignment(storage_path) = public.report_assignment(report_id)
  );
create policy photos_delete on public.photos for delete to authenticated
  using (public.agent_can_edit(public.report_assignment(report_id)));

-- ─── Выплаты, уведомления, журнал ────────────────────────────────────────────

revoke insert, update, delete, truncate on public.payouts from authenticated;
create policy payouts_read on public.payouts for select to authenticated
  using (
    (select public.has_permission('payouts.manage'))
    or ((select public.has_permission('reports.fill')) and agent_id = (select auth.uid()))
  );

-- Уведомления создаёт сервер; пользователь только отмечает прочитанным.
revoke insert, update, delete, truncate on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_read on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and (select public.my_role()) is not null);
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and (select public.my_role()) is not null)
  with check (user_id = (select auth.uid()));

revoke update, truncate on public.push_subscriptions from authenticated;
create policy push_read on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()) and (select public.my_role()) is not null);
create policy push_insert on public.push_subscriptions for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.my_role()) is not null);
create policy push_delete on public.push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete, truncate on public.audit_log from authenticated;
create policy audit_log_read on public.audit_log for select to authenticated
  using ((select public.has_permission('reports.review_admin')));

-- ─── Хранилище фото и чеков ──────────────────────────────────────────────────
-- Закрытый бакет. Путь: <id задания>/<файл>. Читают те, кому виден отчёт;
-- кладут, перезаписывают и удаляют — агент, пока может править отчёт.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reports', 'reports', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy reports_files_read on storage.objects for select to authenticated
  using (bucket_id = 'reports' and public.can_see_report(public.storage_assignment(name)));
-- Перезапись (upsert) нужна для повторной досылки фото после обрыва связи.
-- Перенести файл в чужое задание нельзя: WITH CHECK проверяет новый путь.
create policy reports_files_update on storage.objects for update to authenticated
  using (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name)))
  with check (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name)));
create policy reports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name)));
create policy reports_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name)));
