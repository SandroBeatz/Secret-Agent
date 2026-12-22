-- Дополнение к grants (#7).

-- supabase-js .upsert({ assignment_id, ... }, { onConflict: 'assignment_id' }) пишет
-- в SET и ключевую колонку. Менять её всё равно нельзя: это запрещает триггер
-- reports_fill_version, а строку — политика reports_update.
grant update (assignment_id) on public.reports to authenticated;

-- Новые таблицы закрыты для вошедших и в hosted-проекте, и в локальном CLI,
-- пока права не выданы явно (иначе CI проходил бы там, где прод отказывает).
alter default privileges for role postgres in schema public revoke all on tables from authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from authenticated;
