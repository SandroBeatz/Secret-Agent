-- Файлы отчёта лежат в папке агента: <id задания>/<id агента>/<файл> (#16).
-- Если задание переназначили, новый агент не видит и не трогает фото и чек прежнего:
-- черновик в базе удаляется при смене агента, а файлы из хранилища напрямую удалить нельзя.

create function public.own_report_file(name text) returns boolean
language sql stable set search_path = '' as $$
  select public.storage_assignment(name) is not null
    and split_part(name, '/', 2) = (select auth.uid())::text
$$;

revoke execute on function public.own_report_file(text) from public, anon;
grant execute on function public.own_report_file(text) to authenticated;

-- Хранилище: агент видит и меняет только свою папку; куратор и админ видят весь отчёт.
drop policy reports_files_read on storage.objects;
drop policy reports_files_update on storage.objects;
drop policy reports_files_insert on storage.objects;
drop policy reports_files_delete on storage.objects;

create policy reports_files_read on storage.objects for select to authenticated
  using (
    bucket_id = 'reports'
    and public.can_see_report(public.storage_assignment(name))
    and (public.my_role() <> 'agent' or public.own_report_file(name))
  );
create policy reports_files_update on storage.objects for update to authenticated
  using (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name))
         and public.own_report_file(name))
  with check (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name))
              and public.own_report_file(name));
create policy reports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name))
              and public.own_report_file(name));
create policy reports_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and public.agent_can_edit(public.storage_assignment(name))
         and public.own_report_file(name));

-- Ссылки в отчёте — только на свои файлы: чужой чек к своему отчёту не приложить.
drop policy reports_insert on public.reports;
drop policy reports_update on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (
    public.agent_can_edit(assignment_id)
    and (receipt_path is null or (public.storage_assignment(receipt_path) = assignment_id
                                  and public.own_report_file(receipt_path)))
  );
create policy reports_update on public.reports for update to authenticated
  using (public.agent_can_edit(assignment_id))
  with check (
    public.agent_can_edit(assignment_id)
    and (receipt_path is null or (public.storage_assignment(receipt_path) = assignment_id
                                  and public.own_report_file(receipt_path)))
  );

drop policy photos_insert on public.photos;
create policy photos_insert on public.photos for insert to authenticated
  with check (
    public.agent_can_edit(public.report_assignment(report_id))
    and public.storage_assignment(storage_path) = public.report_assignment(report_id)
    and public.own_report_file(storage_path)
  );
