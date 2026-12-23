-- Фото к вопросам (#22).
--
-- Телефон сжимает снимок до 1600 px (JPEG ~0,3–0,8 МБ), поэтому хранилище принимает файлы
-- не больше 5 МБ и только картинки. Строка фото создаётся с id, придуманным на телефоне:
-- повторная отправка после обрыва (upsert ... on conflict do nothing) не даёт дублей.

update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'reports';

-- Фото принадлежит вопросу из версии опросника этого отчёта.
create function public.photos_check_question() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.question_id is not null and not exists (
    select 1 from public.reports r join public.questions q on q.version_id = r.questionnaire_version_id
    where r.id = new.report_id and q.id = new.question_id
  ) then
    raise exception 'Вопрос не из версии опросника этого отчёта' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger photos_check_question before insert on public.photos
for each row execute function public.photos_check_question();
