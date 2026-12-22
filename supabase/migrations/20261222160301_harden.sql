-- Замечания встроенных проверок Supabase к схеме (#6).

-- Supabase по умолчанию разрешает anon и authenticated вызывать любую функцию
-- в public через /rest/v1/rpc. Триггерные функции так вызывать незачем.
revoke execute on function
  public.set_updated_at(),
  public.profiles_check_curator(),
  public.profiles_after_change(),
  public.versions_guard(),
  public.version_content_guard(),
  public.forbid_truncate(),
  public.locations_check_curator(),
  public.assignments_guard(),
  public.reports_fill_version(),
  public.answers_check_version(),
  public.payouts_fill(),
  public.audit_log_append_only()
from public, anon, authenticated;

-- my_role и has_permission нужны политикам RLS (#7) и интерфейсу вошедшего
-- пользователя, а гостю — нет. Отдают только роль и права самого вызывающего.
revoke execute on function public.my_role(), public.has_permission(text) from public, anon;
grant execute on function public.my_role(), public.has_permission(text) to authenticated;

-- Индексы для внешних ключей без покрывающего индекса.
create index answers_question_option_idx on public.answers (question_id, option_id);
create index assignments_version_idx on public.assignments (questionnaire_version_id);
create index audit_log_actor_idx on public.audit_log (actor_id);
create index brands_questionnaire_idx on public.brands (questionnaire_id);
create index locations_questionnaire_idx on public.locations (questionnaire_id);
create index photos_question_idx on public.photos (question_id);
create index questionnaires_copied_from_idx on public.questionnaires (copied_from_id);
create index questions_version_section_idx on public.questions (version_id, section_id);
create index questions_show_if_idx on public.questions (version_id, show_if_question_id);
create index role_permissions_permission_idx on public.role_permissions (permission);
