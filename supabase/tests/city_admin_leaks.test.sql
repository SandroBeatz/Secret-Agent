-- Утечки между городами для админа города (#42, решения #104, SPEC раздел 2: «Чужого города для
-- админа города не существует: его нет в списках, прямой запрос отвечает „не найдено“ или пустым
-- ответом. Границу держит база»).
--
-- Админ Бишкека перебирает все пути к данным Оша: каждую таблицу (чтение, правка, удаление,
-- вставка), каждую функцию, выданную authenticated (список сверяется с базой: новая функция
-- без проверки здесь роняет тест), и хранилище. После этого данные Оша сверяются с отпечатком,
-- снятым до атаки. Затем: админ Оша видит своё и не видит Бишкек, второй админ Бишкека видит то
-- же, что первый, отключённый админ города и гость без входа не видят ничего, админ сети видит
-- всё.
--
-- Проверки не останавливают файл на первой ошибке: все несовпадения собираются и выводятся
-- в конце одной ошибкой.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/city_admin_leaks.test.sql (на базе с seed.sql, всё откатывается)

begin;

create temp table failures (n serial, label text) on commit drop;
grant insert, select on failures to authenticated, anon;
grant usage on sequence failures_n_seq to authenticated, anon;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    insert into failures (label) values (label);
  end if;
end $$;

-- Запрос должен упасть с кодом code.
create function pg_temp.fails(sql text, code text, label text) returns void
language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if sqlstate <> code then
      insert into failures (label) values (format('%s (код %s: %s)', label, sqlstate, sqlerrm));
    end if;
    return;
  end;
  insert into failures (label) values (label || ' (ошибки не было)');
end $$;

-- Запись в чужие строки: «нет прав» (42501) или 0 строк. Любая другая ошибка значит, что
-- запрос до строки добрался (сработал триггер или ограничение) — это тоже утечка.
create function pg_temp.untouched(sql text, label text) returns void
language plpgsql as $$
declare
  n bigint;
begin
  begin
    execute sql;
    get diagnostics n = row_count;
  exception when others then
    if sqlstate <> '42501' then
      insert into failures (label) values (format('%s (код %s: %s)', label, sqlstate, sqlerrm));
    end if;
    return;
  end;
  if n <> 0 then
    insert into failures (label) values (format('%s (затронуто строк: %s)', label, n));
  end if;
end $$;

-- Ответ функции «пустой»: ошибка «нет доступа» или «не найдено», ни одной строки, или одна
-- строка с null / false / 0. strict — только ошибка: функция без результата (void) иначе
-- выглядела бы «пустой», даже если всё сделала.
create function pg_temp.nothing(sql text, label text, strict boolean default false) returns void
language plpgsql as $$
declare
  shown text;
begin
  begin
    execute format($q$select string_agg(v, '; ') from (select x::text as v from (%s) x) y
      where v not in ('()', '(f)', '(0)', '("")')$q$, sql) into shown;
  exception when others then
    if sqlstate not in ('42501', 'P0002') then
      insert into failures (label) values (format('%s (код %s: %s)', label, sqlstate, sqlerrm));
    end if;
    return;
  end;
  if strict then
    insert into failures (label) values (label || ' (ошибки не было)');
  elsif shown is not null then
    insert into failures (label) values (format('%s (ответ: %s)', label, left(shown, 300)));
  end if;
end $$;

-- Сколько строк видно; «нет прав на таблицу» — тоже ноль.
create function pg_temp.seen(src text) returns bigint
language plpgsql as $$
declare
  n bigint;
begin
  execute 'select count(*) ' || src into n;
  return n;
exception when insufficient_privilege then
  return 0;
end $$;

-- «update <таблица> set <столбец> = <столбец> where <строки города k>» из описания таблицы.
create function pg_temp.touch(src text, col text, k int) returns text
language sql immutable as $$
  select format('update %s set %s = %s where %s', substring(src from '^from (\S+) where '), col, col,
    substring(format(src, k) from ' where (.*)$'))
$$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.fails(text, text, text),
  pg_temp.untouched(text, text), pg_temp.nothing(text, text, boolean), pg_temp.seen(text),
  pg_temp.touch(text, text, int)
to authenticated, anon;

-- ─── Данные ─────────────────────────────────────────────────────────────────
-- Из seed.sql: Бишкек c…01 (локации 1–3, кураторы 20…01 и 20…02, агенты 30…01–03),
-- Ош c…02 (локация 4, куратор 20…03, агент 30…04), админ сети 10…01.
-- Здесь: админы городов 60…01 (Бишкек), 60…02 (Ош), 60…03 (второй админ Бишкека),
-- 60…04 (отключённый админ Бишкека), управляющие 61…01 (Бишкек), 61…02 (Ош) и 61…03
-- (заведения в обоих городах: в «строки города» не входит, проверяется отдельно).
-- В каждом городе K (1 — Бишкек, 2 — Ош) задания a4200c0K-…-S в статусах
-- S = 1 принят, 2 у админа, 3 у куратора, 4 просрочен, 5 возвращён; отчёт к каждому
-- (e4200c0K-…-S) с ответом, у принятого — фото, выплата, требование, запись журнала;
-- у возвращённого — возврат. Отчёт заведению за апрель 2021 (e5200c0K) с письмом (e6200c0K),
-- ИИ-расходом, PDF; приглашение агента, уведомление и push-подписка куратора, строка плана,
-- отметка «план города отправлен».

insert into auth.users (id, email) values
  ('60000000-0000-0000-0000-000000000001', 'ca.bishkek@example.com'),
  ('60000000-0000-0000-0000-000000000002', 'ca.osh@example.com'),
  ('60000000-0000-0000-0000-000000000003', 'ca.bishkek2@example.com'),
  ('60000000-0000-0000-0000-000000000004', 'ca.bishkek.off@example.com'),
  ('61000000-0000-0000-0000-000000000001', 'mgr.bishkek@example.com'),
  ('61000000-0000-0000-0000-000000000002', 'mgr.osh@example.com'),
  ('61000000-0000-0000-0000-000000000003', 'mgr.both@example.com');
insert into public.profiles (id, role, full_name, email, city_id) values
  ('60000000-0000-0000-0000-000000000001', 'city_admin', 'Админ Бишкека', 'ca.bishkek@example.com',
   'c0000000-0000-0000-0000-000000000001'),
  ('60000000-0000-0000-0000-000000000002', 'city_admin', 'Админ Оша', 'ca.osh@example.com',
   'c0000000-0000-0000-0000-000000000002'),
  ('60000000-0000-0000-0000-000000000003', 'city_admin', 'Второй админ Бишкека',
   'ca.bishkek2@example.com', 'c0000000-0000-0000-0000-000000000001'),
  ('60000000-0000-0000-0000-000000000004', 'city_admin', 'Бывший админ Бишкека',
   'ca.bishkek.off@example.com', 'c0000000-0000-0000-0000-000000000001');
update public.profiles set status = 'deactivated' where id = '60000000-0000-0000-0000-000000000004';
insert into public.profiles (id, role, full_name, email) values
  ('61000000-0000-0000-0000-000000000001', 'manager', 'Управляющий Бишкек', 'mgr.bishkek@example.com'),
  ('61000000-0000-0000-0000-000000000002', 'manager', 'Управляющий Ош', 'mgr.osh@example.com'),
  ('61000000-0000-0000-0000-000000000003', 'manager', 'Управляющий двух городов', 'mgr.both@example.com');
insert into public.manager_locations values
  ('61000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000001'),
  ('61000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000004'),
  ('61000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000002'),
  ('61000000-0000-0000-0000-000000000003', '10c00000-0000-0000-0000-000000000004');

-- Прошлые периоды 2021 года. В p6 есть только задание Оша.
create temp table per on commit drop as select
  (public.ensure_period('2021-04-05')).id as p1,
  (public.ensure_period('2021-04-20')).id as p2,
  (public.ensure_period('2021-05-05')).id as p3,
  (public.ensure_period('2021-05-20')).id as p4,
  (public.ensure_period('2021-06-05')).id as p5,
  (public.ensure_period('2021-06-20')).id as p6,
  (public.ensure_period((now() at time zone 'Asia/Bishkek')::date)).id as cur;
grant select on per to authenticated, anon;

-- Город K: номер, город, локация, куратор, агент, админ города, управляющий.
create temp table town on commit drop as select * from (values
  (1, 'c0000000-0000-0000-0000-000000000001'::uuid, '10c00000-0000-0000-0000-000000000001'::uuid,
   '20000000-0000-0000-0000-000000000001'::uuid, '30000000-0000-0000-0000-000000000001'::uuid,
   '60000000-0000-0000-0000-000000000001'::uuid, '61000000-0000-0000-0000-000000000001'::uuid),
  (2, 'c0000000-0000-0000-0000-000000000002'::uuid, '10c00000-0000-0000-0000-000000000004'::uuid,
   '20000000-0000-0000-0000-000000000003'::uuid, '30000000-0000-0000-0000-000000000004'::uuid,
   '60000000-0000-0000-0000-000000000002'::uuid, '61000000-0000-0000-0000-000000000002'::uuid)
) as t (k, city, loc, curator, agent, city_admin, manager);

set local session_replication_role = replica;
insert into public.assignments (id, period_id, location_id, curator_id, agent_id, status,
  questionnaire_version_id, check_limit, overdue_from)
select format('a4200c0%s-0000-0000-0000-00000000000%s', t.k, s.n)::uuid,
  case s.n when 1 then per.p1 when 2 then per.p2 when 3 then per.p3 when 4 then per.p4
    else case t.k when 1 then per.p5 else per.p6 end end,
  t.loc, t.curator, t.agent, s.status::public.assignment_status,
  'a1000000-0000-0000-0000-000000000001', 2000,
  case when s.status = 'overdue' then 'assigned'::public.assignment_status end
from town t, per, (values (1, 'approved'), (2, 'admin_review'), (3, 'curator_review'),
  (4, 'overdue'), (5, 'returned')) as s (n, status);
insert into public.reports (id, assignment_id, questionnaire_version_id, score_points, score_max,
  score_details, submitted_at, receipt_amount, review)
select ('e4200c0' || substr(a.id::text, 8))::uuid, a.id, a.questionnaire_version_id,
  case when a.id::text like 'a4200c02%' then 4 else 8 end, 10, '{}',
  '2021-04-05 12:00+06', 1500, 'Отзыв'
from public.assignments a where a.id::text like 'a4200c0%' and a.status <> 'overdue';
insert into public.answers (report_id, question_id, option_id, note)
select r.id, 'a3000000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000033', 'Заметка'
from public.reports r where r.id::text like 'e4200c0%';
insert into public.photos (id, report_id, question_id, storage_path)
select format('f4200c0%s-0000-0000-0000-000000000001', t.k)::uuid,
  format('e4200c0%s-0000-0000-0000-000000000001', t.k)::uuid,
  'a3000000-0000-0000-0000-000000000003',
  format('a4200c0%s-0000-0000-0000-000000000001/%s/p.jpg', t.k, t.agent)
from town t;
insert into public.report_returns (id, report_id, comment, returned_by)
select format('d4200c0%s-0000-0000-0000-000000000001', t.k)::uuid,
  format('e4200c0%s-0000-0000-0000-000000000005', t.k)::uuid, 'Переделать', t.curator
from town t;
insert into public.payouts (id, assignment_id, agent_id, amount)
select format('fa200c0%s-0000-0000-0000-000000000001', t.k)::uuid,
  format('a4200c0%s-0000-0000-0000-000000000001', t.k)::uuid, t.agent, 1500
from town t;
insert into public.assignment_requirements (assignment_id, text, position)
select format('a4200c0%s-0000-0000-0000-000000000001', t.k)::uuid, 'Заказать десерт', 0 from town t;
insert into public.audit_log (actor_id, entity, entity_id, action, from_value, to_value)
select t.curator, 'assignment', format('a4200c0%s-0000-0000-0000-000000000001', t.k)::uuid,
  'status_changed', 'admin_review', 'approved'
from town t;
insert into public.venue_reports (id, location_id, month, status, reviewed, manager_email)
select format('e5200c0%s-0000-0000-0000-000000000001', t.k)::uuid, t.loc, '2021-04-01', 'ready',
  true, 'manager@example.test'
from town t;
insert into public.venue_report_emails (id, report_id, request, to_email, status, provider_id)
select format('e6200c0%s-0000-0000-0000-000000000001', t.k)::uuid,
  format('e5200c0%s-0000-0000-0000-000000000001', t.k)::uuid, gen_random_uuid(),
  'manager@example.test', 'sending', 'provider-' || t.k
from town t;
insert into public.ai_usage (id, report_id, user_id)
select format('e7200c0%s-0000-0000-0000-000000000001', t.k)::uuid,
  format('e5200c0%s-0000-0000-0000-000000000001', t.k)::uuid, t.city_admin
from town t;
insert into public.agent_invites (id, agent_id, token_hash, created_by, expires_at)
select format('e8200c0%s-0000-0000-0000-000000000001', t.k)::uuid, t.agent, repeat(md5('hash-' || t.k), 2),
  t.curator, now() + interval '1 day'
from town t;
insert into public.notifications (id, user_id, type, payload)
select format('e9200c0%s-0000-0000-0000-000000000001', t.k)::uuid, t.curator, 'report_submitted',
  jsonb_build_object('assignmentId', format('a4200c0%s-0000-0000-0000-000000000003', t.k))
from town t;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select t.curator, 'https://push.example.test/city-' || t.k, 'key', 'auth' from town t;
insert into public.plan_items (period_id, location_id, included)
select per.cur, t.loc, true from town t, per;
insert into public.period_city_plans (period_id, city_id) select per.p6, t.city from town t, per;
insert into storage.objects (bucket_id, name)
select 'reports', format('a4200c0%s-0000-0000-0000-000000000001/%s/p.jpg', t.k, t.agent) from town t
union all
select 'venue-pdfs', format('e5200c0%s-0000-0000-0000-000000000001/report.pdf', t.k) from town t;
-- У брендов есть логотипы: venue_report_logo по отчёту Оша иначе ответил бы null и без проверки.
update public.brands set logo_path = id::text || '/logo.png';
set local session_replication_role = origin;

-- id каждого города по видам: по ним считаются «строки города» в любой таблице.
create temp table ids on commit drop as
select t.k, 'city' as kind, t.city as id from town t
union all select t.k, 'location', l.id from town t join public.locations l on l.city_id = t.city
union all select t.k, 'profile', p.id from town t join public.profiles p
  on p.city_id = t.city or p.id = t.manager
union all select t.k, 'assignment', a.id from town t
  join public.locations l on l.city_id = t.city join public.assignments a on a.location_id = l.id
union all select t.k, 'report', r.id from town t
  join public.locations l on l.city_id = t.city join public.assignments a on a.location_id = l.id
  join public.reports r on r.assignment_id = a.id
union all select t.k, 'vr', format('e5200c0%s-0000-0000-0000-000000000001', t.k)::uuid from town t;
grant select on ids to authenticated, anon;

-- Таблицы: откуда брать строки города K (%s), какой столбец «трогать» при правке и кто
-- должен видеть строки своего города: админ города (ca) и админ сети (admin).
create temp table tables on commit drop as select * from (values
  ('profiles', 'from public.profiles where id in (select id from ids where k = %s and kind = ''profile'')',
   'full_name', true, true),
  ('cities', 'from public.cities where id in (select id from ids where k = %s and kind = ''city'')',
   'name', true, true),
  ('locations', 'from public.locations where id in (select id from ids where k = %s and kind = ''location'')',
   'address', true, true),
  ('assignments', 'from public.assignments where id in (select id from ids where k = %s and kind = ''assignment'')',
   'reason', true, true),
  ('assignment_requirements', 'from public.assignment_requirements where assignment_id in (select id from ids where k = %s and kind = ''assignment'')',
   'text', true, true),
  ('reports', 'from public.reports where id in (select id from ids where k = %s and kind = ''report'')',
   'review', true, true),
  ('answers', 'from public.answers where report_id in (select id from ids where k = %s and kind = ''report'')',
   'note', true, true),
  ('photos', 'from public.photos where report_id in (select id from ids where k = %s and kind = ''report'')',
   'storage_path', true, true),
  ('report_returns', 'from public.report_returns where report_id in (select id from ids where k = %s and kind = ''report'')',
   'comment', true, true),
  ('payouts', 'from public.payouts where assignment_id in (select id from ids where k = %s and kind = ''assignment'')',
   'amount', true, true),
  ('plan_items', 'from public.plan_items where location_id in (select id from ids where k = %s and kind = ''location'')',
   'included', true, true),
  ('period_city_plans', 'from public.period_city_plans where city_id in (select id from ids where k = %s and kind = ''city'')',
   'sent_at', true, true),
  ('notifications', 'from public.notifications where user_id in (select id from ids where k = %s and kind = ''profile'')',
   'read_at', false, false),
  ('audit_log', 'from public.audit_log where entity_id in (select id from ids where k = %s and kind = ''assignment'')',
   'comment', false, true),
  ('venue_reports', 'from public.venue_reports where location_id in (select id from ids where k = %s and kind = ''location'')',
   'summary', true, true),
  ('venue_report_emails', 'from public.venue_report_emails where report_id in (select id from ids where k = %s and kind = ''vr'')',
   'error', true, true),
  ('manager_locations', 'from public.manager_locations where location_id in (select id from ids where k = %s and kind = ''location'')',
   'location_id', true, true),
  ('ai_usage', 'from public.ai_usage where report_id in (select id from ids where k = %s and kind = ''vr'')',
   'user_id', false, false),
  ('agent_invites', 'from public.agent_invites where agent_id in (select id from ids where k = %s and kind = ''profile'')',
   'revoked_at', false, false),
  ('push_subscriptions', 'from public.push_subscriptions where user_id in (select id from ids where k = %s and kind = ''profile'')',
   'auth', false, false),
  ('storage.objects', 'from storage.objects where bucket_id = ''reports'' and public.storage_assignment(name) in (select id from ids where k = %s and kind = ''assignment'')',
   'metadata', true, true),
  ('storage.objects', 'from storage.objects where bucket_id = ''venue-pdfs'' and public.storage_assignment(name) in (select id from ids where k = %s and kind = ''vr'')',
   'metadata', true, true)
) as t (tbl, src, touch, ca, admin);
grant select on tables to authenticated, anon;

-- Правду считает postgres (без RLS): у каждой таблицы есть строки обоих городов, иначе
-- проверка «не видно» ничего бы не доказала.
create temp table truth on commit drop as
select t.tbl, t.src, c.k, pg_temp.seen(format(t.src, c.k)) as n,
  (select null::text) as hash
from tables t, (values (1), (2)) as c (k);
do $$
declare
  r record;
  h text;
begin
  for r in select * from truth loop
    execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from (select * %s) x',
      format(r.src, r.k)) into h;
    update truth set hash = h where tbl = r.tbl and src = r.src and k = r.k;
  end loop;
end $$;
grant select on truth to authenticated, anon;
select pg_temp.ok(n > 0, format('в данных теста есть строки %s города %s', tbl, k)) from truth;

-- ─── Все функции, доступные authenticated ───────────────────────────────────
-- Новая функция без проверки в этом файле роняет тест: добавьте её вызов с данными Оша ниже.

select pg_temp.ok(
  (select array_agg(p.proname::text order by p.proname::text)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute'))
  = array['agent_can_edit', 'agent_history', 'agent_tasks', 'ai_usage_take', 'analytics_agents',
    'analytics_answers', 'analytics_export_answers', 'analytics_location', 'analytics_locations',
    'analytics_overview', 'analytics_periods', 'analytics_questions', 'analytics_reports',
    'analytics_trend', 'archive_import', 'assign_questionnaire', 'assignment_history',
    'assignment_in_scope', 'board_agents', 'board_periods', 'board_tasks', 'brand_logo_readable',
    'can_plan_assignment',
    'can_see_assignment', 'can_see_location', 'can_see_profile', 'can_see_report',
    'change_assignment', 'change_my_password', 'create_questionnaire', 'deactivate_curator',
    'delete_push_subscription', 'edit_questionnaire', 'has_permission', 'in_scope',
    'location_in_scope', 'manager_owns_report', 'manager_report', 'manager_reports',
    'mark_payouts', 'my_profile', 'my_role', 'my_scope_city', 'own_report_file',
    'payout_periods', 'payouts_register', 'plan_periods', 'plan_rows', 'profile_in_scope',
    'profile_owned_by_scope',
    'question_version', 'reads_catalog', 'report_assignment', 'return_report', 'review_queue',
    'save_push_subscription', 'save_version_content', 'send_plan', 'set_notify_prefs',
    'set_period_deadline', 'set_requirements', 'storage_assignment', 'team_agents',
    'team_city_admins', 'team_curators', 'team_managers', 'update_my_profile',
    'valid_question_timer', 'valid_time_marks', 'venue_email_finish', 'venue_email_start',
    'venue_month', 'venue_months', 'venue_report', 'venue_report_in_scope', 'venue_report_logo',
    'venue_report_mark_sent', 'venue_reports_generate', 'version_is_readable'],
  'список функций для authenticated не изменился (новую — проверить здесь на утечку)');

-- Вызовы с данными Оша: ответ должен быть пустым (или «нет доступа» / «не найдено»).
-- Не вошли: функции только о себе (my_role, my_profile, my_scope_city, has_permission,
-- change_my_password, update_my_profile, set_notify_prefs, save_push_subscription),
-- справочники и периоды сети (reads_catalog, question_version, version_is_readable,
-- plan_periods, venue_months), чистые функции (storage_assignment, valid_question_timer,
-- valid_time_marks), логотипы брендов сети (brand_logo_readable: бренды общие для всех
-- городов). Функции со сводками по периодам проверяются отдельно ниже.
create temp table osh_calls on commit drop as
select 'agent_can_edit' as fn, format('select public.agent_can_edit(%L)', id) as sql
  from ids where k = 2 and kind = 'assignment'
union all select 'agent_history', 'select * from public.agent_history()'
union all select 'agent_tasks', format('select * from public.agent_tasks(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'ai_usage_take', 'select public.ai_usage_take(''e5200c02-0000-0000-0000-000000000001'')'
union all select 'analytics_agents', 'select * from public.analytics_agents(0, 0) where city_id = ''c0000000-0000-0000-0000-000000000002'' or agent_id = ''30000000-0000-0000-0000-000000000004'''
union all select 'analytics_answers', 'select * from public.analytics_answers((select array[p1, p2, p3, p4, p5, p6] from per), ''c0000000-0000-0000-0000-000000000002'')'
union all select 'analytics_answers', 'select * from public.analytics_answers((select array[p1, p2, p3, p4, p5, p6] from per), null, null, ''10c00000-0000-0000-0000-000000000004'')'
union all select 'analytics_answers', 'select * from public.analytics_answers((select array[p1, p2, p3, p4, p5, p6] from per)) where location_id = ''10c00000-0000-0000-0000-000000000004'''
union all select 'analytics_export_answers', 'select * from public.analytics_export_answers((select p1 from per), ''c0000000-0000-0000-0000-000000000002'')'
union all select 'analytics_export_answers', 'select * from public.analytics_export_answers((select p1 from per)) where city_name = ''Ош'''
union all select 'analytics_location', 'select public.analytics_location(''10c00000-0000-0000-0000-000000000004'', (select p1 from per))'
union all select 'analytics_location', 'select public.analytics_location(''10c00000-0000-0000-0000-000000000004'', (select p6 from per), 24)'
union all select 'analytics_locations', 'select * from public.analytics_locations((select p1 from per), ''c0000000-0000-0000-0000-000000000002'')'
union all select 'analytics_locations', 'select * from public.analytics_locations((select p1 from per)) where location_id = ''10c00000-0000-0000-0000-000000000004'''
union all select 'analytics_questions', 'select * from public.analytics_questions((select p1 from per), ''c0000000-0000-0000-0000-000000000002'')'
union all select 'analytics_questions', 'select * from public.analytics_questions((select p1 from per), null, null, ''10c00000-0000-0000-0000-000000000004'')'
union all select 'analytics_reports', 'select * from public.analytics_reports((select array[p1, p2, p3, p4, p5, p6] from per), ''c0000000-0000-0000-0000-000000000002'')'
union all select 'analytics_reports', 'select * from public.analytics_reports((select array[p1, p2, p3, p4, p5, p6] from per)) where city_id = ''c0000000-0000-0000-0000-000000000002'''
union all select 'analytics_trend', 'select * from public.analytics_trend((select p6 from per), ''c0000000-0000-0000-0000-000000000002'', null, null, 24) where reports > 0'
union all select 'analytics_trend', 'select * from public.analytics_trend((select p6 from per), null, null, ''10c00000-0000-0000-0000-000000000004'', 24) where reports > 0'
union all select 'archive_import', 'select public.archive_import(''10c00000-0000-0000-0000-000000000004'', ''a1000000-0000-0000-0000-000000000001'', ''2021-03-01'', null, null, null, null, ''[]'', 0, 0, ''{}'')'
union all select 'assign_questionnaire', 'select public.assign_questionnaire(''a0000000-0000-0000-0000-000000000001'', array[''b0000000-0000-0000-0000-000000000001''::uuid])'
union all select 'assignment_history', format('select * from public.assignment_history(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'assignment_in_scope', format('select public.assignment_in_scope(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'board_agents', format('select * from public.board_agents(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'board_periods', 'select * from public.board_periods() where id = (select p6 from per)'
union all select 'board_tasks', format('select * from public.board_tasks(%L) where location_id = ''10c00000-0000-0000-0000-000000000004''', p)
  from per, unnest(array[p1, p2, p3, p4, p5, p6, cur]) p
union all select 'can_plan_assignment', format('select public.can_plan_assignment(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'can_see_assignment', format('select public.can_see_assignment(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'can_see_location', format('select public.can_see_location(%L)', id)
  from ids where k = 2 and kind = 'location'
union all select 'can_see_profile', format('select public.can_see_profile(%L)', id)
  from ids where k = 2 and kind = 'profile'
union all select 'can_see_profile', 'select public.can_see_profile(''10000000-0000-0000-0000-000000000001'')'
union all select 'can_see_report', format('select public.can_see_report(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'change_assignment', format('select public.change_assignment(%L, %L, ''причина'', ''30000000-0000-0000-0000-000000000004'')', i.id, a.action)
  from ids i, unnest(array['assign', 'unassign', 'accept', 'decline', 'start', 'submit',
    'curator_approve', 'curator_return', 'admin_approve', 'admin_return', 'reopen', 'cancel']) a (action)
  where i.k = 2 and i.kind = 'assignment'
union all select 'create_questionnaire', 'select public.create_questionnaire(''Свой'', null, ''{}'')'
union all select 'deactivate_curator', 'select public.deactivate_curator(''20000000-0000-0000-0000-000000000003'')'
union all select 'deactivate_curator', 'select public.deactivate_curator(''20000000-0000-0000-0000-000000000003'', ''20000000-0000-0000-0000-000000000001'')'
union all select 'delete_push_subscription', 'select public.delete_push_subscription(''https://push.example.test/city-2'')'
union all select 'edit_questionnaire', 'select public.edit_questionnaire(''a0000000-0000-0000-0000-000000000001'')'
union all select 'in_scope', 'select public.in_scope(''c0000000-0000-0000-0000-000000000002'')'
union all select 'location_in_scope', 'select public.location_in_scope(''10c00000-0000-0000-0000-000000000004'')'
union all select 'manager_owns_report', 'select public.manager_owns_report(''e5200c02-0000-0000-0000-000000000001'')'
union all select 'manager_report', 'select public.manager_report(''e5200c02-0000-0000-0000-000000000001'')'
union all select 'manager_reports', 'select * from public.manager_reports()'
union all select 'mark_payouts', format('select public.mark_payouts(array[''fa200c02-0000-0000-0000-000000000001''::uuid], %L)', a)
  from unnest(array['send', 'unsend', 'receive']) a
union all select 'own_report_file', 'select public.own_report_file(''a4200c02-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000004/p.jpg'')'
union all select 'payout_periods', 'select * from public.payout_periods() where id = (select p1 from per) and pending <> 1'
union all select 'payouts_register', format('select * from public.payouts_register(%L) where assignment_id in (select id from ids where k = 2)', p)
  from per, unnest(array[p1, p2, p3, p4, p5, p6, cur]) p
union all select 'plan_rows', format('select * from public.plan_rows(%L) where city_id = ''c0000000-0000-0000-0000-000000000002'' or location_id = ''10c00000-0000-0000-0000-000000000004''', p)
  from per, unnest(array[p1, cur]) p
union all select 'profile_in_scope', format('select public.profile_in_scope(%L)', id)
  from ids where k = 2 and kind = 'profile'
union all select 'profile_owned_by_scope', format('select public.profile_owned_by_scope(%L)', id)
  from ids where k = 2 and kind = 'profile'
union all select 'report_assignment', format('select public.report_assignment(%L)', id)
  from ids where k = 2 and kind = 'report'
union all select 'return_report', format('select public.return_report(%L, ''x'')', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'review_queue', format('select * from public.review_queue(%L)', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'review_queue', 'select * from public.review_queue() where id in (select id from ids where k = 2)'
union all select 'save_version_content', 'select public.save_version_content(''a1000000-0000-0000-0000-000000000001'', ''[]'')'
union all select 'set_period_deadline', 'select public.set_period_deadline((select cur from per), current_date + 3)'
union all select 'set_requirements', format('select public.set_requirements(%L, ''{x}'')', id)
  from ids where k = 2 and kind = 'assignment'
union all select 'team_agents', 'select * from public.team_agents() where id in (select id from ids where k = 2)'
union all select 'team_city_admins', 'select * from public.team_city_admins()'
union all select 'team_curators', 'select * from public.team_curators() where id in (select id from ids where k = 2)'
union all select 'team_managers', 'select * from public.team_managers() where id in (select id from ids where k = 2) or ''10c00000-0000-0000-0000-000000000004'' = any (location_ids)'
union all select 'venue_email_finish', 'select public.venue_email_finish(''e6200c02-0000-0000-0000-000000000001'', ''p'', null)'
union all select 'venue_email_finish', 'select public.venue_email_finish(''e6200c02-0000-0000-0000-000000000001'', null, ''сбой'')'
union all select 'venue_email_start', 'select public.venue_email_start(''e5200c02-0000-0000-0000-000000000001'', gen_random_uuid())'
union all select 'venue_month', 'select * from public.venue_month(''2021-04-01'') where location_id = ''10c00000-0000-0000-0000-000000000004'''
union all select 'venue_report', 'select public.venue_report(''e5200c02-0000-0000-0000-000000000001'')'
union all select 'venue_report_logo', 'select public.venue_report_logo(''e5200c02-0000-0000-0000-000000000001'')'
union all select 'venue_report_in_scope', 'select public.venue_report_in_scope(''e5200c02-0000-0000-0000-000000000001'')'
union all select 'venue_report_mark_sent', 'select public.venue_report_mark_sent(''e5200c02-0000-0000-0000-000000000001'')'
union all select 'venue_reports_generate', 'select public.venue_reports_generate(''2021-04-01'', ''10c00000-0000-0000-0000-000000000004'')'
union all select 'venue_reports_generate', 'select public.venue_reports_generate(''2021-06-01'', ''10c00000-0000-0000-0000-000000000004'')';
-- Без результата или с отказом по смыслу: успех без ошибки — уже нарушение.
alter table osh_calls add column strict boolean;
update osh_calls set strict = fn in ('archive_import', 'assign_questionnaire', 'create_questionnaire',
  'deactivate_curator', 'edit_questionnaire', 'save_version_content', 'set_period_deadline',
  'set_requirements', 'change_assignment', 'return_report', 'venue_report', 'venue_report_mark_sent',
  'venue_email_start', 'venue_email_finish', 'ai_usage_take', 'board_agents', 'assignment_history',
  'manager_report');
grant select on osh_calls to authenticated, anon;

-- Функции, которые не вызываются с данными Оша, и почему (см. комментарий выше и разделы ниже).
select pg_temp.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
    and p.proname not in (select fn from osh_calls)
    and p.proname not in ('my_role', 'my_profile', 'my_scope_city', 'has_permission',
      'change_my_password', 'update_my_profile', 'set_notify_prefs', 'save_push_subscription',
      'reads_catalog', 'question_version', 'version_is_readable', 'plan_periods', 'venue_months',
      'storage_assignment', 'valid_question_timer', 'valid_time_marks',
      'analytics_overview', 'analytics_periods', 'send_plan', 'brand_logo_readable')),
  'каждая функция либо вызвана с данными Оша, либо объяснено, почему нет');

-- ─── Админ Бишкека: Ош не виден ни через что ────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000001';

-- Таблицы: строк Оша нет, свои есть.
select pg_temp.ok(pg_temp.seen(format(t.src, 2)) = 0,
  format('админ Бишкека не видит строки Оша в %s', t.tbl)) from tables t;
select pg_temp.ok(pg_temp.seen(format(t.src, 1)) = (select n from truth r where r.src = t.src and r.k = 1),
  format('админ Бишкека видит все строки своего города в %s', t.tbl)) from tables t where t.ca;
select pg_temp.ok(pg_temp.seen(format(t.src, 1)) = 0,
  format('админ Бишкека не видит %s и своего города', t.tbl)) from tables t where not t.ca;

-- Правка и удаление строк Оша: ничего не затронуто.
select pg_temp.untouched(pg_temp.touch(t.src, t.touch, 2),
  format('админ Бишкека не правит строки Оша в %s', t.tbl)) from tables t;
select pg_temp.untouched(format('delete %s', format(t.src, 2)),
  format('админ Бишкека не удаляет строки Оша в %s', t.tbl)) from tables t;

-- Вставка строк Оша и перенос своих строк в Ош.
select pg_temp.fails($q$insert into public.locations (city_id, brand_id, address)
  values ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'Ош, 9')$q$,
  '42501', 'локацию в Оше не завести');
select pg_temp.fails(format($q$insert into public.assignments (period_id, location_id)
  values (%L, '10c00000-0000-0000-0000-000000000004')$q$, (select p6 from per)),
  '42501', 'задание в Оше не завести');
select pg_temp.fails(format($q$insert into public.plan_items (period_id, location_id, included)
  values (%L, '10c00000-0000-0000-0000-000000000004', false)$q$, (select p6 from per)),
  '42501', 'строку плана Оша не завести');
select pg_temp.fails($q$insert into public.manager_locations
  values ('61000000-0000-0000-0000-000000000001', '10c00000-0000-0000-0000-000000000004')$q$,
  '42501', 'своего управляющего к локации Оша не привязать');
select pg_temp.fails($q$insert into public.manager_locations
  values ('61000000-0000-0000-0000-000000000002', '10c00000-0000-0000-0000-000000000002')$q$,
  '42501', 'управляющего Оша к своей локации не привязать');
select pg_temp.fails($q$insert into public.assignment_requirements (assignment_id, text, position)
  values ('a4200c02-0000-0000-0000-000000000001', 'x', 5)$q$, '42501', 'требование заданию Оша не добавить');
select pg_temp.fails($q$insert into public.answers (report_id, question_id, option_id)
  values ('e4200c02-0000-0000-0000-000000000005', 'a3000000-0000-0000-0000-000000000001', null)$q$,
  '42501', 'ответ в отчёт Оша не вписать');
select pg_temp.fails($q$insert into public.photos (report_id, storage_path)
  values ('e4200c02-0000-0000-0000-000000000005', 'a4200c02-0000-0000-0000-000000000005/60000000-0000-0000-0000-000000000001/x.jpg')$q$,
  '42501', 'фото в отчёт Оша не добавить');
select pg_temp.fails($q$insert into public.venue_reports (location_id, month)
  values ('10c00000-0000-0000-0000-000000000004', '2021-06-01')$q$, '42501', 'отчёт заведению Оша не завести');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('venue-pdfs', 'e5200c02-0000-0000-0000-000000000001/x.pdf')$q$, '42501', 'PDF к отчёту Оша не положить');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name)
  values ('reports', 'a4200c02-0000-0000-0000-000000000005/60000000-0000-0000-0000-000000000001/x.jpg')$q$,
  '42501', 'файл к отчёту Оша не положить');
select pg_temp.fails($q$insert into public.payouts (assignment_id, agent_id, amount)
  values ('a4200c02-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000004', 1)$q$,
  '42501', 'выплату в Оше не завести');
select pg_temp.fails($q$insert into public.notifications (user_id, type)
  values ('20000000-0000-0000-0000-000000000003', 'x')$q$, '42501', 'уведомление куратору Оша не написать');
select pg_temp.fails($q$insert into public.audit_log (entity, entity_id, action)
  values ('assignment', 'a4200c02-0000-0000-0000-000000000001', 'x')$q$, '42501', 'журнал не пишется');
select pg_temp.fails($q$insert into public.report_returns (report_id, comment)
  values ('e4200c02-0000-0000-0000-000000000002', 'x')$q$, '42501', 'возврат по отчёту Оша не записать');
select pg_temp.untouched($q$update public.assignment_requirements set assignment_id = 'a4200c02-0000-0000-0000-000000000001'
  where assignment_id = 'a4200c01-0000-0000-0000-000000000001'$q$, 'своё требование в задание Оша не перенести');
select pg_temp.fails($q$update public.plan_items set location_id = '10c00000-0000-0000-0000-000000000004'
  where location_id = '10c00000-0000-0000-0000-000000000001'$q$, '42501', 'свою строку плана в Ош не перенести');
select pg_temp.fails($q$update public.venue_reports set location_id = '10c00000-0000-0000-0000-000000000004'
  where id = 'e5200c01-0000-0000-0000-000000000001'$q$, '42501', 'свой отчёт заведению в Ош не перенести');

-- Справочники сети: только чтение.
select pg_temp.fails($q$insert into public.cities (name) values ('Каракол')$q$, '42501', 'город не завести');
select pg_temp.untouched($q$update public.cities set name = name$q$, 'города не править');
select pg_temp.untouched($q$delete from public.cities$q$, 'города не удалять');
select pg_temp.fails($q$insert into public.brands (name, check_limit) values ('Новый', 1)$q$, '42501', 'бренд не завести');
select pg_temp.untouched($q$update public.brands set check_limit = 1$q$, 'бренды не править');
select pg_temp.untouched($q$delete from public.brands$q$, 'бренды не удалять');
select pg_temp.fails($q$insert into public.categories (code, name) values ('ZZ', 'Z')$q$, '42501', 'категорию не завести');
select pg_temp.untouched($q$update public.categories set name = name$q$, 'категории не править');
select pg_temp.fails($q$insert into public.questionnaires (name) values ('Свой')$q$, '42501', 'опросник не завести');
select pg_temp.untouched($q$update public.questionnaires set name = name$q$, 'опросники не править');
select pg_temp.untouched($q$update public.questionnaire_versions set number = number$q$, 'версии не править');
select pg_temp.untouched($q$update public.sections set title = title$q$, 'разделы не править');
select pg_temp.untouched($q$update public.questions set text = text$q$, 'вопросы не править');
select pg_temp.untouched($q$update public.question_options set points = points$q$, 'варианты не править');
select pg_temp.untouched($q$delete from public.question_options$q$, 'варианты не удалять');

-- Себе роль и город не поменять, права не добавить, админов не тронуть.
select pg_temp.fails($q$update public.profiles set role = 'admin' where id = '60000000-0000-0000-0000-000000000001'$q$,
  '42501', 'себе роль админа сети не поставить');
select pg_temp.fails($q$update public.profiles set city_id = 'c0000000-0000-0000-0000-000000000002' where id = '60000000-0000-0000-0000-000000000001'$q$,
  '42501', 'себе город не сменить');
select pg_temp.fails($q$update public.profiles set city_id = 'c0000000-0000-0000-0000-000000000002' where id = '20000000-0000-0000-0000-000000000002'$q$,
  '42501', 'своего куратора в Ош не перевести');
select pg_temp.fails($q$update public.profiles set curator_id = '20000000-0000-0000-0000-000000000003' where id = '30000000-0000-0000-0000-000000000003'$q$,
  '42501', 'своего агента куратору Оша не отдать');
select pg_temp.fails($q$insert into public.profiles (id, role, full_name, city_id) values
  (gen_random_uuid(), 'city_admin', 'x', 'c0000000-0000-0000-0000-000000000002')$q$, '42501', 'профиль не завести');
select pg_temp.fails($q$insert into public.role_permissions values ('city_admin', 'team.city_admins.manage')$q$,
  '42501', 'себе право не добавить');
select pg_temp.fails($q$update public.profiles set status = 'deactivated' where id = '60000000-0000-0000-0000-000000000001'$q$,
  '42501', 'себя не отключить');
select pg_temp.untouched($q$update public.profiles set status = 'deactivated' where id in
  ('10000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000003')$q$,
  'админа сети и админов городов (и своего города) не отключить');
select pg_temp.untouched($q$update public.profiles set status = 'active' where id = '60000000-0000-0000-0000-000000000004'$q$,
  'отключённого админа своего города не включить');
-- Управляющий двух городов: виден (SPEC, раздел 2), но отключить или переименовать его
-- админ Бишкека не может — Ош остался бы без управляющего или с чужой правкой.
select pg_temp.ok((select count(*) from public.profiles where id = '61000000-0000-0000-0000-000000000003') = 1,
  'управляющий двух городов виден админу Бишкека');
select pg_temp.ok((select array_agg(location_id) from public.manager_locations
  where manager_id = '61000000-0000-0000-0000-000000000003') = array['10c00000-0000-0000-0000-000000000002'::uuid],
  'у управляющего двух городов видна только привязка к Бишкеку');
select pg_temp.untouched($q$update public.profiles set status = 'deactivated'
  where id = '61000000-0000-0000-0000-000000000003'$q$, 'управляющего двух городов не отключить');
select pg_temp.untouched($q$update public.profiles set full_name = 'x'
  where id = '61000000-0000-0000-0000-000000000003'$q$, 'управляющего двух городов не переименовать');
select pg_temp.untouched($q$delete from public.manager_locations
  where manager_id = '61000000-0000-0000-0000-000000000003' and location_id = '10c00000-0000-0000-0000-000000000004'$q$,
  'привязку управляющего двух городов к Ошу не снять');
select public.update_my_profile('Админ Бишкека', null);
select pg_temp.ok(public.my_role() = 'city_admin' and public.my_scope_city() = 'c0000000-0000-0000-0000-000000000001',
  'после правки профиля роль и город те же');

-- Функции с данными Оша.
select pg_temp.nothing(c.sql, 'админ Бишкека: ' || c.sql, c.strict) from osh_calls c;

-- Отключение своего куратора с передачей дел куратору Оша.
select pg_temp.fails($q$select public.deactivate_curator('20000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003')$q$,
  '23514', 'дела куратора нельзя передать куратору Оша');

-- Отчёт заведению своего города сравнивается со средним по бренду (SPEC, раздел 9) — тем же,
-- что у админа сети, а не «по бренду в Бишкеке»: иначе отправленный админом города отчёт
-- замораживал бы другое число. Бренд у локаций 1 (Бишкек, 80 %) и 4 (Ош, 40 %) общий.
create temp table venue_seen on commit drop as
select public.venue_report('e5200c01-0000-0000-0000-000000000001') as d;
select pg_temp.ok((select (d ->> 'percent')::numeric = 80 from venue_seen), 'свой отчёт заведению: 80 %');

-- Сводки по периодам: Оша в них нет.
select pg_temp.ok((select jsonb_array_length(d -> 'cities') = 1 and d -> 'cities' -> 0 ->> 'name' = 'Бишкек'
    and (d -> 'score' ->> 'reports')::int = 1 and (d -> 'visits' ->> 'total')::int = 1
    and (d -> 'payouts' ->> 'pending')::int = 1
  from (select public.analytics_overview((select p1 from per)) as d) x), 'сводка p1 — только Бишкек');
select pg_temp.ok((select (d -> 'score' ->> 'reports')::int = 0 and (d -> 'visits' ->> 'total')::int = 0
    and (d -> 'payouts' ->> 'pending')::int = 0 and jsonb_array_length(d -> 'cities') = 0
    and jsonb_array_length(d -> 'brands') = 0 and jsonb_array_length(d -> 'categories') = 0
  from (select public.analytics_overview((select p1 from per), 'c0000000-0000-0000-0000-000000000002') as d) x),
  'сводка с фильтром «Ош» пустая');
select pg_temp.ok((select (d -> 'visits' ->> 'total')::int = 0
  from (select public.analytics_overview((select p6 from per)) as d) x), 'в периоде только Оша визитов нет');
select pg_temp.ok((select reports from public.analytics_periods() where id = (select p1 from per)) = 1,
  'число отчётов p1 — только Бишкек');
select pg_temp.ok((select reports from public.analytics_periods() where id = (select p6 from per)) = 0,
  'в периоде только Оша отчётов нет');

-- План: отправка по Бишкеку не трогает строки и задания Оша.
select public.send_plan((select cur from per));
reset role;
select pg_temp.ok((select changed from public.plan_items where period_id = (select cur from per)
  and location_id = '10c00000-0000-0000-0000-000000000004'), 'строка плана Оша осталась неотправленной');

-- Данные Оша не изменились ни на байт.
do $$
declare
  r record;
  h text;
begin
  for r in select * from truth where k = 2 loop
    execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from (select * %s) x',
      format(r.src, r.k)) into h;
    perform pg_temp.ok(h = r.hash, format('строки Оша в %s не изменились после админа Бишкека', r.tbl));
  end loop;
end $$;

-- Ош не узнаёт, что Бишкек отправил план: отметка «план отправлен» у периода общая на сеть,
-- а план админа города — только его города (#104: чужой город для админа города не существует).
set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
select pg_temp.nothing('select plan_sent_at from public.plan_periods() where id = (select cur from per)',
  'админ Оша не видит план отправленным, пока сам его не отправил (отметку поставил админ Бишкека)');
reset role;

-- ─── Админ Оша: видит своё, Бишкека нет ─────────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.seen(format(t.src, 1)) = 0,
  format('админ Оша не видит строки Бишкека в %s', t.tbl)) from tables t;
select pg_temp.ok(pg_temp.seen(format(t.src, 2)) = (select n from truth r where r.src = t.src and r.k = 2),
  format('админ Оша видит все строки своего города в %s', t.tbl)) from tables t where t.ca;
select pg_temp.ok((select array_agg(id order by id) from public.review_queue())
  = array['a4200c02-0000-0000-0000-000000000002'::uuid, 'a4200c02-0000-0000-0000-000000000003',
          'a4200c02-0000-0000-0000-000000000005'], 'очередь проверки Оша');
select pg_temp.ok((select count(*) from public.board_tasks((select p6 from per))) = 1, 'доска периода Оша');
select pg_temp.ok(public.venue_report('e5200c02-0000-0000-0000-000000000001') is not null, 'свой отчёт заведению');
select pg_temp.nothing(format('select * from public.board_tasks(%L)', (select p5 from per)),
  'админ Оша: на доске периода Бишкека пусто');
select pg_temp.nothing('select public.venue_report(''e5200c01-0000-0000-0000-000000000001'')',
  'админ Оша: отчёт заведению Бишкека не открыть');
select pg_temp.nothing('select public.change_assignment(''a4200c01-0000-0000-0000-000000000002'', ''admin_approve'')',
  'админ Оша: отчёт Бишкека не принять');
reset role;

-- ─── Второй админ Бишкека видит то же, что первый ───────────────────────────

-- Правда на сейчас: выше админ Бишкека отправил план (новые задания и отметка города).
create temp table now_truth on commit drop as
select t.src, c.k, pg_temp.seen(format(t.src, c.k)) as n from tables t, (values (1), (2)) as c (k);
grant select on now_truth to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000003';
select pg_temp.ok(pg_temp.seen(format(t.src, 1)) = (select n from now_truth r where r.src = t.src and r.k = 1)
  and pg_temp.seen(format(t.src, 2)) = 0,
  format('второй админ Бишкека видит Бишкек и не видит Ош в %s', t.tbl)) from tables t where t.ca;
select pg_temp.ok((select count(*) from public.team_curators()) = 2, 'второй админ: кураторы Бишкека');
reset role;

-- Уведомление «отчёт на проверке» о Бишкеке — обоим админам Бишкека, не админу Оша.
set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select public.change_assignment('a4200c01-0000-0000-0000-000000000003', 'curator_approve');
reset role;
select pg_temp.ok((select array_agg(user_id order by user_id) from public.notifications
  where type = 'curator_approved' and payload ->> 'assignmentId' = 'a4200c01-0000-0000-0000-000000000003')
  = array['10000000-0000-0000-0000-000000000001'::uuid, '60000000-0000-0000-0000-000000000001',
          '60000000-0000-0000-0000-000000000003'],
  'уведомление о Бишкеке: админу сети и двум активным админам Бишкека');

-- ─── Отключённый админ города не видит ничего ───────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '60000000-0000-0000-0000-000000000004';
-- Свой профиль виден и отключённому: по нему приложение показывает, что доступ закрыт.
select pg_temp.ok(pg_temp.seen(format(t.src, c.k)) = case when t.tbl = 'profiles' and c.k = 1 then 1 else 0 end,
  format('отключённый админ города не видит %s города %s', t.tbl, c.k))
from tables t, (values (1), (2)) as c (k);
select pg_temp.ok((select array_agg(id) from public.profiles) = array['60000000-0000-0000-0000-000000000004'::uuid],
  'отключённый админ города видит только свой профиль');
select pg_temp.untouched(pg_temp.touch(t.src, t.touch, 1),
  format('отключённый админ города не правит %s своего города', t.tbl)) from tables t;
select pg_temp.nothing(replace(replace(c.sql, 'c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001'),
    '10c00000-0000-0000-0000-000000000004', '10c00000-0000-0000-0000-000000000001'),
  'отключённый админ города: ' || c.sql) from osh_calls c
-- in_scope и location_in_scope — только граница города (свой город и у отключённого свой);
-- сами по себе ничего не открывают, всюду идут вместе с has_permission.
where c.fn not in ('payout_periods', 'in_scope', 'location_in_scope');
select pg_temp.nothing(c, 'отключённый админ города: ' || c) from unnest(array[
  'select * from public.team_curators()', 'select * from public.team_agents()',
  'select * from public.team_managers()', 'select * from public.review_queue()',
  'select * from public.board_periods()', 'select * from public.payout_periods()',
  'select * from public.plan_periods()', 'select * from public.venue_months()',
  'select * from public.analytics_periods()', 'select public.analytics_overview((select p1 from per))',
  'select * from public.my_profile()', 'select public.my_role()',
  'select public.send_plan((select cur from per))',
  'select * from public.venue_month(''2021-04-01'')',
  'select public.venue_report(''e5200c01-0000-0000-0000-000000000001'')',
  'select public.change_assignment(''a4200c01-0000-0000-0000-000000000002'', ''admin_approve'')',
  'select * from public.plan_rows((select cur from per))']) c;
reset role;

-- ─── Гость без входа ────────────────────────────────────────────────────────

set local role anon;
select pg_temp.ok(pg_temp.seen(format(t.src, c.k)) = 0, format('гость не видит %s города %s', t.tbl, c.k))
from tables t, (values (1), (2)) as c (k);
select pg_temp.untouched(pg_temp.touch(t.src, t.touch, 1),
  format('гость не правит %s', t.tbl)) from tables t;
select pg_temp.ok(not has_function_privilege('anon', p.oid, 'execute')
  or p.proname in ('storage_assignment', 'own_report_file', 'valid_question_timer', 'valid_time_marks'),
  format('гостю функция %s закрыта', p.proname))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public';
reset role;

-- ─── Админ сети видит всё ───────────────────────────────────────────────────

-- Правда на сейчас: выше добавились записи журнала и уведомления.
delete from now_truth;
insert into now_truth
select t.src, c.k, pg_temp.seen(format(t.src, c.k)) from tables t, (values (1), (2)) as c (k);
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.seen(format(t.src, c.k)) = (select n from now_truth r where r.src = t.src and r.k = c.k),
  format('админ сети видит все строки %s города %s', t.tbl, c.k))
from tables t, (values (1), (2)) as c (k) where t.admin;
select pg_temp.ok(jsonb_array_length(public.analytics_overview((select p1 from per)) -> 'cities') = 2,
  'админ сети сравнивает города');
select pg_temp.ok((select (v.d -> 'brand') = (n -> 'brand') and (v.d -> 'network') = (n -> 'network')
    and (n ->> 'brand')::numeric = 60
  from venue_seen v, public.venue_report('e5200c01-0000-0000-0000-000000000001') n),
  'среднее по бренду и сети в отчёте заведению одинаковое у админа города и админа сети');
select pg_temp.ok((select count(*) from public.review_queue() where id::text like 'a4200c0%') = 6,
  'админ сети видит очередь обоих городов');
select pg_temp.ok((select count(*) from public.team_city_admins()) = 4, 'админ сети видит всех админов городов');
select pg_temp.ok(public.venue_report('e5200c02-0000-0000-0000-000000000001') is not null
  and public.venue_report('e5200c01-0000-0000-0000-000000000001') is not null, 'отчёты заведениям обоих городов');
reset role;

-- ─── Итог ───────────────────────────────────────────────────────────────────

do $$
declare
  list text;
begin
  select string_agg(label, E'\n' order by n) into list from failures;
  if list is not null then
    raise exception E'Не выполнено (%):\n%', (select count(*) from failures), list;
  end if;
end $$;

rollback;

\echo 'city_admin_leaks tests: ok'
