-- Права ролей API на таблицы (#7).
--
-- Новые проекты Supabase не выдают anon и authenticated права на новые таблицы
-- в public, а локальный Supabase CLI выдаёт всё. Чтобы база вела себя одинаково
-- везде, сначала снимаем всё и выдаём явно ровно то, что разрешают политики
-- из миграции rls. Кто какие строки видит — по-прежнему решают политики.
--
-- Новую таблицу закрывайте здесь же: выдайте authenticated нужные права и
-- напишите политики.

-- Сервер (Edge Functions с ключом service_role) работает со всеми таблицами.
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges for role postgres in schema public grant all on tables to service_role;
alter default privileges for role postgres in schema public
  grant usage, select on sequences to service_role;

-- Вошедший пользователь: чтение всех таблиц (строки отбирают политики) и запись
-- только там, где её разрешают политики.
revoke all on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;

-- Справочники и опросники: пишет тот, у кого право их вести.
grant insert, update, delete on
  public.cities, public.categories, public.brands, public.locations,
  public.questionnaires, public.questionnaire_versions, public.sections,
  public.questions, public.question_options
to authenticated;

-- План периода.
grant insert, update on public.periods to authenticated;
grant insert, delete on public.assignments to authenticated;
grant insert, update, delete on public.assignment_requirements to authenticated;

-- Профиль: только имя и статус (кому — решает политика и триггер).
grant update (full_name, status) on public.profiles to authenticated;

-- Черновик отчёта агента. Баллы, время отправки и версию ставит сервер.
grant insert (assignment_id, waiter_name, visit_started_at, visit_ended_at, guests, review,
              receipt_amount, receipt_path)
  on public.reports to authenticated;
grant update (waiter_name, visit_started_at, visit_ended_at, guests, review,
              receipt_amount, receipt_path)
  on public.reports to authenticated;
grant insert, update, delete on public.answers to authenticated;
grant insert, delete on public.photos to authenticated;

-- Уведомления: отметить прочитанным. Подписки на пуши: свои.
grant update (read_at) on public.notifications to authenticated;
grant insert, delete on public.push_subscriptions to authenticated;
