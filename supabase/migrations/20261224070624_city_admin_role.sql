-- Роль админа города (#42). Значение enum — отдельной миграцией: в той же транзакции,
-- где оно добавлено, его нельзя использовать.
alter type public.user_role add value if not exists 'city_admin';
