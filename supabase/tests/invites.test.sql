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
insert into auth.sessions (user_id) values
  ('30000000-0000-0000-0000-000000000001'), ('30000000-0000-0000-0000-000000000001'),
  ('30000000-0000-0000-0000-000000000003');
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

reset role;
rollback;

\echo invites tests: ok
