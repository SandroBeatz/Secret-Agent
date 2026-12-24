-- Свой логотип у каждого бренда (docs/SPEC.md, раздел 9). Им открывается отчёт заведению:
-- предпросмотр, PDF и экран управляющего. Нет логотипа — в отчёте название бренда текстом.
--
-- Файл лежит в приватном хранилище brand-logos по пути <id бренда>/<случайный id>.<png|jpg>.
-- Новый файл — новый путь: замена логотипа не попадает под старый кэш браузера.
-- PDF (pdf-lib) встраивает только PNG и JPEG, поэтому хранилище других типов не принимает;
-- SVG браузер админа переводит в PNG до загрузки.

alter table public.brands add column logo_path text
  constraint brands_logo_path_own check (logo_path is null or logo_path like id::text || '/%');

comment on column public.brands.logo_path is
  'Логотип бренда в хранилище brand-logos: <id бренда>/<файл>. null — в отчёте название текстом.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand-logos', 'brand-logos', false, 1048576, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;

/**
 * Кто видит файл логотипа: кто ведёт справочник или отчёты заведениям (админ, админ города —
 * бренды общие на всю сеть, он и так видит их в справочнике) и управляющий заведения этого
 * бренда. Куратору и агенту логотип не нужен. Управляющему справочник брендов закрыт
 * (reads_catalog), поэтому проверка — в функции с правами владельца.
 */
create function public.brand_logo_readable(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_permission('catalog.manage')
    or public.has_permission('venue_reports.manage')
    or (public.has_permission('venue_reports.view_own') and exists (
      select 1 from public.manager_locations m
      join public.locations l on l.id = m.location_id
      where m.manager_id = auth.uid() and l.brand_id::text = split_part(path, '/', 1)))
$$;
revoke execute on function public.brand_logo_readable(text) from public, anon;
grant execute on function public.brand_logo_readable(text) to authenticated;

-- Загружать, менять и удалять — как править бренд (brands_write): админ сети. Админ города
-- брендов не ведёт, они общие для всех городов.
create policy brand_logos_read on storage.objects for select to authenticated
  using (bucket_id = 'brand-logos' and public.brand_logo_readable(name));
create policy brand_logos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'brand-logos' and public.has_permission('catalog.manage')
              and public.my_scope_city() is null);
create policy brand_logos_update on storage.objects for update to authenticated
  using (bucket_id = 'brand-logos' and public.has_permission('catalog.manage')
         and public.my_scope_city() is null)
  with check (bucket_id = 'brand-logos' and public.has_permission('catalog.manage')
              and public.my_scope_city() is null);
create policy brand_logos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'brand-logos' and public.has_permission('catalog.manage')
         and public.my_scope_city() is null);

/**
 * Логотип бренда отчёта заведению — тому, кто этот отчёт видит: админу и админу своего
 * города (venue_report) и управляющему, если отчёт отправлен его заведению (manager_report).
 * Логотип берётся текущий, а не из снимка: это оформление, а не данные отчёта.
 * Нет логотипа или нет доступа — null: чужой отчёт ничем не отличается от отчёта без логотипа.
 */
create function public.venue_report_logo(report uuid) returns text
language sql stable security definer set search_path = '' as $$
  select b.logo_path
  from public.venue_reports r
  join public.locations l on l.id = r.location_id
  join public.brands b on b.id = l.brand_id
  where r.id = report and (
    (public.has_permission('venue_reports.manage') and public.location_in_scope(r.location_id))
    or public.manager_owns_report(report))
$$;
revoke execute on function public.venue_report_logo(uuid) from public, anon;
grant execute on function public.venue_report_logo(uuid) to authenticated;
