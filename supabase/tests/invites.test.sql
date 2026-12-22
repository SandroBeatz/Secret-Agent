-- Приглашения агентов (#9). Запускаются на базе с seed.sql, всё откатывается.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/invites.test.sql
--
-- Куратор Бишкек первый 20…01 ведёт агентов 30…01 и 30…02, второй 20…02 — агента 30…03.

begin;

create function pg_temp.ok(condition boolean, label text) returns void
language plpgsql as $$
begin
  if not coalesce(condition, false) then
    raise exception 'Не выполнено: %', label;
  end if;
end $$;

create function pg_temp.throws(statement text, message text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlerrm not like '%' || message || '%' then
      raise exception 'Ожидалась ошибка «%», получена «%»: %', message, sqlerrm, statement;
    end if;
    return;
  end;
  raise exception 'Ожидалась ошибка «%», но запрос прошёл: %', message, statement;
end $$;

grant execute on function pg_temp.ok(boolean, text), pg_temp.throws(text, text)
to anon, authenticated, service_role;

create function pg_temp.h(n int) returns text language sql as $$ select repeat(to_hex(n), 64 / length(to_hex(n))) $$;
grant execute on function pg_temp.h(int) to service_role;

-- ─── Клиент до приглашений не дотягивается ───────────────────────────────────

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$select * from public.agent_invites$q$, 'permission denied');
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', repeat('a', 64))$q$, 'permission denied');
select pg_temp.throws($q$select * from public.agent_invite_info(repeat('a', 64))$q$, 'permission denied');
select pg_temp.throws($q$select public.consume_agent_invite(repeat('a', 64), 'x', '+996000000001')$q$, 'permission denied');
select pg_temp.throws($q$select public.note_invite_attempt('x')$q$, 'permission denied');
select pg_temp.throws($q$select public.revoke_agent_sessions('30000000-0000-0000-0000-000000000002')$q$, 'permission denied');
reset role;
set local role anon;
select pg_temp.throws($q$select * from public.agent_invite_info(repeat('a', 64))$q$, 'permission denied');
reset role;

-- ─── Сервер ─────────────────────────────────────────────────────────────────

set local role service_role;

-- Кто может выпускать.
select pg_temp.ok(public.can_manage_agent('20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001'), 'куратор ведёт своего агента');
select pg_temp.ok(not public.can_manage_agent('20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001'), 'второй куратор того же города — нет');
select pg_temp.ok(not public.can_manage_agent('20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001'), 'куратор другого города — нет');
select pg_temp.ok(public.can_manage_agent('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001'), 'админ — да');
select pg_temp.ok(not public.can_manage_agent('30000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001'), 'агент — нет');
select pg_temp.ok(not public.can_manage_agent('20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002'), 'приглашают только агентов');
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', pg_temp.h(1))$q$, 'Нет права');

-- Выпуск и сведения по ссылке.
-- BETWEEN вычислил бы функцию дважды: сначала выпускаем, потом сверяем.
select pg_temp.ok(e between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days',
  'ссылка живёт 7 дней')
from (select public.issue_agent_invite('30000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001', pg_temp.h(1)) as e offset 0) issued;
select pg_temp.ok((select status = 'valid' and full_name = 'Агент Первый' and phone = '+996000000001'
                     and curator_name = 'Куратор Бишкек Первый' and city_name = 'Бишкек'
                   from public.agent_invite_info(pg_temp.h(1))), 'действующая ссылка: имя, телефон, куратор, город');
select pg_temp.ok((select status = 'not_found' and agent_id is null from public.agent_invite_info(pg_temp.h(9))), 'чужой код: не найдена');
select pg_temp.ok((select count(*) = 1 from public.agent_invite_info(pg_temp.h(1))), 'одна строка ответа');

-- Новая ссылка отменяет прежнюю.
select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', pg_temp.h(2));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(1))) = 'used', 'старая ссылка больше не действует');
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(2))) = 'valid', 'новая действует');
select pg_temp.ok((select count(*) from public.agent_invites
                   where agent_id = '30000000-0000-0000-0000-000000000001' and used_at is null and revoked_at is null) = 1,
  'действующая ссылка у агента одна');
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(1), 'Агент', '+996000000001')$q$, 'Ссылка недействительна');

-- Активация: имя и телефон записываются, повторно ссылка не работает.
select pg_temp.ok(public.consume_agent_invite(pg_temp.h(2), '  Арсен Маматов ', '+996555000002') = '30000000-0000-0000-0000-000000000001', 'активация возвращает агента');
select pg_temp.ok((select full_name = 'Арсен Маматов' and phone = '+996555000002' from public.profiles
                   where id = '30000000-0000-0000-0000-000000000001'), 'имя без пробелов по краям и новый телефон');
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(2))) = 'used', 'после активации ссылка использована');
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(2), 'Ещё раз', '+996555000002')$q$, 'Ссылка недействительна');

-- Чужой занятый номер: активация откатывается целиком.
select public.issue_agent_invite('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', pg_temp.h(3));
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(3), 'Агент', '+996555000002')$q$, 'profiles_phone_key');
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(3))) = 'valid', 'после ошибки ссылка цела');

-- Возврат ссылки, если пароль в Auth не задался.
select public.consume_agent_invite(pg_temp.h(3), 'Агент Второй', '+996000000002');
select public.release_agent_invite(pg_temp.h(3));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(3))) = 'valid', 'ссылка вернулась в строй');

-- Истёкшая ссылка.
update public.agent_invites set expires_at = now() - interval '1 second' where token_hash = pg_temp.h(3);
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(3))) = 'expired', 'истёкшая ссылка');
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(3), 'Агент', '+996000000002')$q$, 'Ссылка недействительна');

-- Отключённый агент: ссылка не работает и новую не выпустить.
select public.issue_agent_invite('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', pg_temp.h(4));
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(4))) = 'used', 'ссылка отключённого не действует');
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(4), 'Агент', '+996000000002')$q$, 'Ссылка недействительна');
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', pg_temp.h(5))$q$, 'Агент отключён');

-- Отключённый куратор приглашать не может.
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000002';
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', pg_temp.h(6))$q$, 'Нет права');

-- Лимит попыток: 20 за 15 минут с одного адреса, другой адрес не страдает.
select pg_temp.ok((select bool_and(public.note_invite_attempt('1.2.3.4')) from generate_series(1, 20)), '20 попыток проходят');
select pg_temp.ok(not public.note_invite_attempt('1.2.3.4'), '21-я отклонена');
select pg_temp.ok(public.note_invite_attempt('5.6.7.8'), 'другой адрес проходит');
update public.invite_attempts set at = now() - interval '16 minutes' where client = '1.2.3.4';
select pg_temp.ok(public.note_invite_attempt('1.2.3.4'), 'через 15 минут снова можно');

-- Сброс пароля закрывает все входы агента, чужие не трогает.
reset role;
-- В настоящей auth.sessions у id нет значения по умолчанию.
insert into auth.sessions (id, user_id) values
  (gen_random_uuid(), '30000000-0000-0000-0000-000000000001'),
  (gen_random_uuid(), '30000000-0000-0000-0000-000000000001'),
  (gen_random_uuid(), '30000000-0000-0000-0000-000000000003');
set local role service_role;
select public.revoke_agent_sessions('30000000-0000-0000-0000-000000000001');
reset role;
select pg_temp.ok((select count(*) from auth.sessions where user_id = '30000000-0000-0000-0000-000000000001') = 0
  and (select count(*) from auth.sessions where user_id = '30000000-0000-0000-0000-000000000003') = 1,
  'закрыты только сессии этого агента');
set local role service_role;

-- Технический email для входа.
select pg_temp.ok(public.agent_login_email('+996555000002') = '996555000002@agent.invalid', 'email агента из телефона');
select pg_temp.throws($q$insert into public.agent_invites (agent_id, token_hash, created_by, expires_at) values ('30000000-0000-0000-0000-000000000001', 'короткий', '10000000-0000-0000-0000-000000000001', now())$q$, 'token_hash_check');

-- ─── Дополнительные случаи (tester, #9) ─────────────────────────────────────
-- Состояние к этому месту: агент 30…02 и куратор 20…02 отключены, у агента 30…01
-- ссылка h(2) использована, телефон +996555000002. Возвращаем всех в строй.
reset role;
update public.profiles set status = 'active'
where id in ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002');
set local role service_role;

-- Права выпуска: до функции выпуска доходит только свой куратор или админ.
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', pg_temp.h(20))$q$, 'Нет права');
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', pg_temp.h(20))$q$, 'Нет права');
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', pg_temp.h(20))$q$, 'Нет права');
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', pg_temp.h(20))$q$, 'Нет права');
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '99999999-0000-0000-0000-000000000001', pg_temp.h(20))$q$, 'Нет права');
select pg_temp.throws($q$select public.issue_agent_invite('99999999-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', pg_temp.h(20))$q$, 'Нет права');
select pg_temp.throws($q$select public.issue_agent_invite('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', pg_temp.h(20))$q$, 'Нет права');
select pg_temp.ok((select count(*) from public.agent_invites where token_hash = pg_temp.h(20)) = 0,
  'отказ в праве ничего не записал');
select pg_temp.ok(public.can_manage_agent('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000004'),
  'админ — агенту любого города');
select pg_temp.ok(public.can_manage_agent('20000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000004'),
  'куратор Оша — своему агенту');
select pg_temp.ok(not public.can_manage_agent('20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000004'),
  'куратор Бишкека — не агенту Оша');

-- Права идут от набора разрешений, а не от названия роли.
reset role;
delete from public.role_permissions where role = 'curator' and permission = 'team.agents.manage';
set local role service_role;
select pg_temp.ok(not public.can_manage_agent('20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001'),
  'куратор без права team.agents.manage не приглашает даже своего агента');
reset role;
insert into public.role_permissions (role, permission) values ('curator', 'team.agents.manage');
delete from public.role_permissions where role = 'admin' and permission = 'team.agents.manage';
set local role service_role;
select pg_temp.ok(not public.can_manage_agent('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001'),
  'админ без права team.agents.manage — тоже нет');
reset role;
insert into public.role_permissions (role, permission) values ('admin', 'team.agents.manage');

-- Отключённый админ приглашать не может.
update public.profiles set status = 'deactivated' where id = '10000000-0000-0000-0000-000000000001';
set local role service_role;
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', pg_temp.h(20))$q$, 'Нет права');
reset role;
update public.profiles set status = 'active' where id = '10000000-0000-0000-0000-000000000001';
set local role service_role;

-- Срок: ровно 7 дней от выпуска (now() в транзакции неизменен).
select pg_temp.ok(public.issue_agent_invite('30000000-0000-0000-0000-000000000004',
  '20000000-0000-0000-0000-000000000003', pg_temp.h(21)) = now() + interval '7 days', 'срок ровно 7 дней');
select pg_temp.ok((select expires_at = now() + interval '7 days' from public.agent_invites where token_hash = pg_temp.h(21)),
  'в базе тот же срок');

-- Граница срока: в момент expires_at ссылка уже истекла, за мгновение до — ещё действует.
update public.agent_invites set expires_at = now() + interval '1 microsecond' where token_hash = pg_temp.h(21);
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(21))) = 'valid', 'за мгновение до срока — действует');
update public.agent_invites set expires_at = now() where token_hash = pg_temp.h(21);
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(21))) = 'expired', 'ровно в срок — истекла');
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(21), 'Агент Ошский', '+996000000004')$q$, 'Ссылка недействительна');
select pg_temp.ok((select used_at is null from public.agent_invites where token_hash = pg_temp.h(21)), 'истёкшая не погашена');
-- Новая ссылка заменяет истёкшую.
select public.issue_agent_invite('30000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000003', pg_temp.h(22));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(22))) = 'valid', 'после истёкшей выпускается новая');
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(21))) = 'used', 'истёкшая отменена новой');

-- Одна действующая ссылка: вторую открытую не вставить даже в обход функции.
select pg_temp.throws($q$insert into public.agent_invites (agent_id, token_hash, created_by, expires_at) values ('30000000-0000-0000-0000-000000000004', pg_temp.h(23), '20000000-0000-0000-0000-000000000003', now() + interval '1 day')$q$, 'agent_invites_one_open');
-- Тот же код второй раз не выпустить.
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', pg_temp.h(22))$q$, 'agent_invites_token_hash_key');

-- Повторная активация (сброс пароля): уже вошедшему агенту новая ссылка, имя и телефон меняются.
select public.issue_agent_invite('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', pg_temp.h(24));
select pg_temp.ok((select status = 'valid' and full_name = 'Арсен Маматов' and phone = '+996555000002'
                   from public.agent_invite_info(pg_temp.h(24))), 'новая ссылка показывает текущие имя и телефон');
select pg_temp.ok(public.consume_agent_invite(pg_temp.h(24), 'Арсен', '+996555000002') = '30000000-0000-0000-0000-000000000001',
  'активация с тем же своим телефоном проходит');
select pg_temp.ok((select full_name from public.profiles where id = '30000000-0000-0000-0000-000000000001') = 'Арсен', 'имя обновилось');
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(24), 'Арсен', '+996555000002')$q$, 'Ссылка недействительна');

-- Занятый телефон: номер другого агента и номер в другой записи (+996 vs тот же) отклоняются.
select public.issue_agent_invite('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', pg_temp.h(25));
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(25), 'Агент Второй', '+996000000004')$q$, 'profiles_phone_key');
select pg_temp.ok((select phone = '+996000000002' and full_name = 'Агент Второй' from public.profiles
                   where id = '30000000-0000-0000-0000-000000000002'), 'после отказа профиль не изменился');
-- Пустое имя после обрезки пробелов: профиль не меняется.
select pg_temp.throws($q$select public.consume_agent_invite(pg_temp.h(25), '   ', '+996000000002')$q$, 'profiles_full_name');
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(25))) = 'valid', 'после ошибки ссылка цела');

-- Отключили и снова включили агента: выпуск снова работает.
reset role;
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000002';
set local role service_role;
select pg_temp.throws($q$select public.issue_agent_invite('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', pg_temp.h(26))$q$, 'Агент отключён');
reset role;
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000002';
set local role service_role;
select public.issue_agent_invite('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', pg_temp.h(26));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(26))) = 'valid', 'после включения новая ссылка действует');
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(25))) = 'used', 'а выпущенная до отключения отменена');

-- release: только в течение 5 минут после погашения.
select public.consume_agent_invite(pg_temp.h(26), 'Агент Второй', '+996000000002');
update public.agent_invites set used_at = now() - interval '5 minutes' where token_hash = pg_temp.h(26);
select public.release_agent_invite(pg_temp.h(26));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(26))) = 'used', 'ровно через 5 минут ссылку не вернуть');
update public.agent_invites set used_at = now() - interval '4 minutes 59 seconds' where token_hash = pg_temp.h(26);
select public.release_agent_invite(pg_temp.h(26));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(26))) = 'valid', 'за секунду до 5 минут — возвращается');
-- release не оживляет отменённую и не трогает чужие ссылки.
select public.release_agent_invite(pg_temp.h(25));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(25))) = 'used', 'отменённая ссылка не оживает');
select public.release_agent_invite(pg_temp.h(99));
select pg_temp.ok((select count(*) from public.agent_invites where agent_id = '30000000-0000-0000-0000-000000000002'
                     and used_at is null and revoked_at is null) = 1, 'действующая ссылка по-прежнему одна');

-- Ссылку погасили, куратор тут же выпустил новую, потом пришёл release старой:
-- действующей остаётся только новая.
select public.consume_agent_invite(pg_temp.h(26), 'Агент Второй', '+996000000002');
select public.issue_agent_invite('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', pg_temp.h(27));
select public.release_agent_invite(pg_temp.h(26));
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(26))) = 'used'
  and (select status from public.agent_invite_info(pg_temp.h(27))) = 'valid', 'release старой не оживляет её рядом с новой');

-- Лимит попыток: ровно 15 минут назад — уже не считается, 14:59 — считается.
select pg_temp.ok((select bool_and(public.note_invite_attempt('9.9.9.9')) from generate_series(1, 20)), '20 попыток');
update public.invite_attempts set at = now() - interval '14 minutes 59 seconds' where client = '9.9.9.9';
select pg_temp.ok(not public.note_invite_attempt('9.9.9.9'), 'попытки 14:59 назад ещё держат лимит');
update public.invite_attempts set at = now() - interval '15 minutes' where client = '9.9.9.9';
select pg_temp.ok(public.note_invite_attempt('9.9.9.9'), 'ровно 15 минут назад — лимит снят');
select pg_temp.ok((select count(*) from public.invite_attempts where client = '9.9.9.9') = 21,
  'отклонённая попытка не записывается, принятые копятся');
-- Попытки старше суток вычищаются.
update public.invite_attempts set at = now() - interval '1 day 1 second' where client = '9.9.9.9';
select public.note_invite_attempt('8.8.8.8');
select pg_temp.ok((select count(*) from public.invite_attempts where client = '9.9.9.9') = 0, 'старые попытки удалены');

-- Ни одна функция приглашений не выполняется с ролью клиента.
reset role;
select pg_temp.ok(not exists (
  select 1 from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('agent_login_email', 'can_manage_agent', 'can_create_agent', 'issue_agent_invite',
                      'agent_invite_info', 'consume_agent_invite', 'release_agent_invite',
                      'revoke_agent_sessions', 'note_invite_attempt')
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
), 'функции приглашений закрыты для anon и authenticated');
set local role anon;
select pg_temp.throws($q$select public.consume_agent_invite(repeat('a', 64), 'x', '+996000000001')$q$, 'permission denied');
select pg_temp.throws($q$select public.release_agent_invite(repeat('a', 64))$q$, 'permission denied');
select pg_temp.throws($q$select public.note_invite_attempt('x')$q$, 'permission denied');
select pg_temp.throws($q$select public.can_manage_agent('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001')$q$, 'permission denied');
select pg_temp.throws($q$insert into public.invite_attempts (client) values ('x')$q$, 'permission denied');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-0000-0000-000000000001';
select pg_temp.throws($q$select public.release_agent_invite(repeat('a', 64))$q$, 'permission denied');
select pg_temp.throws($q$update public.agent_invites set used_at = null$q$, 'permission denied');
select pg_temp.throws($q$delete from public.invite_attempts$q$, 'permission denied');
reset role;
set local role service_role;

-- release возвращает не только ссылку, но и имя и телефон, которые успел записать consume:
-- иначе в профиле остался бы новый телефон, а входить агент мог бы только по старому.
select public.issue_agent_invite('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', pg_temp.h(28));
select public.consume_agent_invite(pg_temp.h(28), 'Другое Имя', '+996000000033');
select public.release_agent_invite(pg_temp.h(28));
select pg_temp.ok((select full_name = 'Агент Третий' and phone = '+996000000003' from public.profiles
                   where id = '30000000-0000-0000-0000-000000000003'),
  'после release имя и телефон агента прежние');

select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(28))) = 'valid', 'и ссылка снова действует');
-- Повторная попытка после release проходит, и release после успешной активации уже не нужен.
select public.consume_agent_invite(pg_temp.h(28), 'Агент Третий', '+996000000033');
select pg_temp.ok((select phone = '+996000000033' from public.profiles where id = '30000000-0000-0000-0000-000000000003'),
  'вторая попытка записала новый телефон');
-- Через 5 минут release ничего не откатывает.
update public.agent_invites set used_at = now() - interval '5 minutes' where token_hash = pg_temp.h(28);
select public.release_agent_invite(pg_temp.h(28));
select pg_temp.ok((select phone = '+996000000033' from public.profiles where id = '30000000-0000-0000-0000-000000000003'),
  'поздний release профиль не трогает');
-- Если прежний телефон уже занял другой агент, release не может его вернуть: ссылка
-- остаётся погашенной, профиль — с новым номером (без ошибки, что откатило бы всё).
select public.issue_agent_invite('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', pg_temp.h(29));
select public.consume_agent_invite(pg_temp.h(29), 'Агент Третий', '+996000000034');
select public.issue_agent_invite('30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', pg_temp.h(30));
select public.consume_agent_invite(pg_temp.h(30), 'Агент Ошский', '+996000000033');
do $$ begin perform public.release_agent_invite(pg_temp.h(29)); exception when others then null; end $$;
select pg_temp.ok((select count(*) = 1 from public.profiles where phone = '+996000000033'), 'номер по-прежнему у одного агента');

-- Заводит агентов только активный куратор с правом team.agents.manage, админ — нет.
select pg_temp.ok(public.can_create_agent('20000000-0000-0000-0000-000000000001'), 'куратор заводит агентов');
select pg_temp.ok(not public.can_create_agent('10000000-0000-0000-0000-000000000001'), 'админ агентов не заводит');
select pg_temp.ok(not public.can_create_agent('30000000-0000-0000-0000-000000000001'), 'агент не заводит');
select pg_temp.ok(not public.can_create_agent('99999999-0000-0000-0000-000000000001'), 'неизвестный не заводит');
reset role;
update public.profiles set status = 'deactivated' where id = '20000000-0000-0000-0000-000000000003';
delete from public.role_permissions where role = 'curator' and permission = 'team.agents.manage';
set local role service_role;
select pg_temp.ok(not public.can_create_agent('20000000-0000-0000-0000-000000000003'), 'отключённый куратор не заводит');
select pg_temp.ok(not public.can_create_agent('20000000-0000-0000-0000-000000000001'), 'куратор без права не заводит');
reset role;
insert into public.role_permissions (role, permission) values ('curator', 'team.agents.manage');
set local role service_role;

-- Лимит по коду ссылки: свой порог.
select pg_temp.ok((select bool_and(public.note_invite_attempt('code:x', 10)) from generate_series(1, 10)), '10 попыток по коду');
select pg_temp.ok(not public.note_invite_attempt('code:x', 10), '11-я по коду отклонена');
select pg_temp.ok(public.note_invite_attempt('code:y', 10), 'другой код не страдает');
reset role;
set local role authenticated;
select pg_temp.throws($q$select public.can_create_agent('20000000-0000-0000-0000-000000000001')$q$, 'permission denied');
select pg_temp.throws($q$select public.note_invite_attempt('x', 1000)$q$, 'permission denied');
reset role;
set local role service_role;

-- Отключение агента отменяет его ссылку: повторное включение её не оживляет.
reset role;
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000003';
set local role service_role;
select public.issue_agent_invite('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', pg_temp.h(171));
reset role;
update public.profiles set status = 'deactivated' where id = '30000000-0000-0000-0000-000000000003';
update public.profiles set status = 'active' where id = '30000000-0000-0000-0000-000000000003';
set local role service_role;
select pg_temp.ok((select status from public.agent_invite_info(pg_temp.h(171))) = 'used',
  'после отключения и включения старая ссылка не работает');

reset role;
rollback;

\echo invites tests: ok
