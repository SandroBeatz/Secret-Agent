# Тайный гость

Мини-CRM для программы «Тайный гость» в сети ресторанов (Нават, Капито, Скайберри): назначение визитов, опросник на телефоне, проверка, компенсация чека, аналитика и отчёты заведениям.

- Что делаем: [docs/SPEC.md](docs/SPEC.md)
- Как выглядит: [docs/design](docs/design/README.md)
- План работ: [issues](https://github.com/SandroBeatz/Secret-Agent/issues), по этапам

Сейчас в репозитории каркас: разделы трёх ролей открываются, но данных, входа и настоящих экранов ещё нет.

## Запуск

Нужен Node.js 22.22.2 или новее (версия указана в `.nvmrc`).

```bash
npm ci
npm run dev
```

Приложение откроется на http://localhost:5173. База для этого не нужна. Когда проект Supabase появится, скопируйте `.env.example` в `.env.local` и заполните обе переменные.

## База данных

Схема лежит в `supabase/migrations`, тестовые данные с вымышленными людьми — в `supabase/seed.sql` (пароль у всех `password123`), проверки правил схемы — в `supabase/tests`.

| Команда | Что делает |
|---|---|
| `supabase db start` | Локальный Postgres с миграциями и тестовыми данными. Нужен Docker |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/schema.test.sql` | Проверки схемы |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/rls.test.sql` | Проверки прав доступа: что видит и меняет каждая роль |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/invites.test.sql` | Проверки приглашений агентов |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/catalog.test.sql` | Проверки справочников: удаление, повторы, куратор локации |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/lifecycle.test.sql` | Проверки статусов задания и журнала |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/team.test.sql` | Проверки команды: списки, отключение агента и куратора |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/plan.test.sql` | Проверки плана периода: периоды, дедлайн, черновик, отправка кураторам |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/board.test.sql` | Проверки доски периода: карточки, агенты для назначения, переназначение, отмена |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/agent_tasks.test.sql` | Проверки заданий агента: список, карточка, принятие, отказ, права |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/visit.test.sql` | Проверки заполнения опросника: начало визита, отчёт, ответы, права |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/photos.test.sql` | Проверки фото: своя папка, без дублей, вопрос своей версии, права |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/photos_access.test.sql` | Права на фото и файлы: агент, другой агент, кураторы, после сдачи |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/submit.test.sql` | Отправка отчёта: только сервер, от имени агента, балл, повтор запроса |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/review.test.sql` | Проверка куратором: возврат со снимком ответов, очередь, история, права |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/admin_review.test.sql` | Проверка админом: принятие с выплатой, возврат куратору, права |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/payouts.test.sql` | Выплаты: реестр, отметки «Отправлено» и «Получил», история агента, права |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/notifications.test.sql` | Уведомления: кто что получает, напоминания без повторов; профиль, пароль, настройки пушей |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/push.test.sql` | Подписки на пуши: сохранение, переход к новому владельцу устройства, удаление |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/analytics.test.sql` | Показатели аналитики: совпадение с ручным расчётом, вопрос между версиями, границы доступа |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/location_card.test.sql` | Карточка локации: разделы, примечания и фото, официанты, границы доступа |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/agent_stats.test.sql` | Статистика агентов: визиты, срывы, возвраты, метки «щедрый» и «строгий», выгрузка ответов |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/venue_reports.test.sql` | Отчёты заведениям: список месяца, черновики, без имени агента, скрытые примечания, заморозка при отправке, уведомление «месяц готов» |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/ai_usage.test.sql` | ИИ-резюме: только админ, не для отправленного отчёта, лимит 100 генераций в сутки |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/venue_emails.test.sql` | Письма заведениям: только готовый отчёт, без двойной отправки, успех замораживает отчёт, доставка и недоставка |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/archive_reports.test.sql` | Архивные отчёты: только админ, без агента, выплат и уведомлений, повтор визита отклоняется |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/managers.test.sql` | Управляющий: только отправленные отчёты своих заведений, без скрытого, времени и данных агентов |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/questionnaires.test.sql` | Проверки опросников: копия, черновик новой версии, бренды, версии заданий |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/builder.test.sql` | Проверки конструктора: сохранение черновика, условия, проверки перед публикацией |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/time_marks.test.sql` | Отметки времени: агент пишет только в свой отчёт в работе, неверные отметки отклоняются, вопрос на время сохраняется и копируется в новую версию |
| `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/city_admins.test.sql` | Админ города: все разделы админа только в своём городе, чужой город пуст, сетевое закрыто, у админа сети ничего не пропало |
| `psql -v race_conn="host=… port=… dbname=… user=postgres" -f supabase/tests/lifecycle_race.test.sql` | Гонки двух одновременных смен статуса (нужен dblink и суперпользователь, в CI не запускается) |
| `psql -v race_conn="host=… port=… dbname=… user=postgres" -f supabase/tests/team_race.test.sql` | Гонка отключения агента с началом визита (как выше, в CI не запускается) |
| `cd supabase/functions && deno test` | Тесты серверных функций (Edge Functions) |
| `npm run db:types` | Типы TypeScript из схемы проекта Supabase в `src/lib/database.types.ts`. Нужен `supabase link` |

Права доступа задают миграции `rls` (какие строки видит каждая роль) и `grants` (какие таблицы и колонки роли вообще могут читать и писать). В новых проектах Supabase таблицы по умолчанию закрыты от API, а в локальном CLI открыты, поэтому новой таблице в той же миграции выдавайте права явно и пишите политики, а новой функции явно выдавайте право вызова: по умолчанию его нет ни у кого. Изменения схемы — только новой миграцией, старые не правятся. Проверки схемы идут в GitHub Actions вместе с остальными.

## Серверные функции

Код в `supabase/functions` выполняется в Supabase Edge Functions на Deno. Только там есть ключ `service_role`, в браузер он не попадает.

- `agent-invite` — приглашения агентов: куратор заводит агента и выпускает одноразовую ссылку на 7 дней, агент по ней задаёт имя, телефон и пароль. Вход агента — по телефону: в Supabase Auth у него технический email `<цифры телефона>@agent.invalid`, потому что вход по телефону там требует СМС.

- `curator-invite` — приглашения кураторов: админ заводит куратора (имя, email, город) и получает ссылку, по которой тот задаёт пароль. Письмо не отправляется, ссылку админ передаёт сам. С `role: 'manager'` так же заводится управляющий заведения (#41): вместо города — список заведений.
- `manager-photo` — фото отчёта для управляющего (#41): путь в хранилище содержит id агента, поэтому функция сама проверяет, что фото есть в его отправленном отчёте, и отдаёт файл.

- `submit-report` — отправка отчёта агентом: заново проверяет полноту (`src/lib/reportCheck.ts`), считает балл (`src/lib/scoring.ts`) и через `submit_report` в одной транзакции переводит задание к куратору и записывает балл. Эти два модуля импортирует и браузер, поэтому экран и сервер считают одинаково.

- `send-push` — пуши (#28): база вызывает её на каждое новое уведомление, если у получателя есть подписки. Функция проверяет секрет вызова и настройки пушей, отправляет Web Push и удаляет недействительные подписки. Ключи лежат в Supabase Vault: `push_hook_url` (адрес функции), `push_hook_secret`, `vapid_public_key`, `vapid_private_key`. Открытый VAPID-ключ публичный и записан также в `src/lib/push.ts`.

- `venue-summary` — черновик резюме и рекомендаций отчёта заведению от OpenAI (#39). Читает отчёт от имени пользователя (права проверяет база), учитывает генерацию в `ai_usage` (100 в сутки на сеть). Ключ: `supabase secrets set OPENAI_API_KEY=…`, модель по желанию: `OPENAI_MODEL=…`. Без ключа — демо-режим: текст собирается по шаблону из данных отчёта (`demo.ts`), OpenAI не вызывается.

- `send-venue-report` — письмо с PDF отчёта заведению управляющему через Resend (#40). PDF собирает браузер и кладёт в хранилище `venue-pdfs`, функция отправляет его от имени админа (права проверяет база) с ключом идемпотентности: двойное нажатие не отправит второе письмо. Успешное письмо отмечает отчёт отправленным. Без `RESEND_API_KEY` функция работает в демо-режиме: письмо не уходит, отчёт отмечается отправленным. Секреты: `RESEND_API_KEY`, `RESEND_FROM` («Нават <reports@домен>», домен подтверждён в Resend), на тестовом стенде `EMAIL_TEST_RECIPIENT` — тогда все письма уходят на этот адрес, а реальный получатель пишется в теме.

- `resend-webhook` — события доставки от Resend: «доставлено» и «не дошло» (тогда админам уходит уведомление). Подпись проверяется секретом `RESEND_WEBHOOK_SECRET`; адрес функции указывается в Resend → Webhooks, события `email.delivered`, `email.bounced`, `email.failed`.

Развёртывание: `supabase functions deploy agent-invite --no-verify-jwt` и так же `curator-invite`, `submit-report`, `send-push`, `venue-summary`, `send-venue-report`, `resend-webhook` и `manager-photo`. Функции сами проверяют, кто их вызывает.

## Развёртывание

Vercel собирает `main` в рабочую версию, а каждый pull request — в предпросмотр. Настройки сборки лежат в `vercel.json`: `npm run build`, папка `dist`, все адреса отдаются `index.html`, чтобы работали прямые ссылки на разделы. В Vercel задаются только публичные `VITE_SUPABASE_URL` и `VITE_SUPABASE_PUBLISHABLE_KEY`, серверные ключи туда не попадают.

## Проверки

| Команда | Что делает |
|---|---|
| `npm run format:check`, `npm run lint`, `npm run typecheck` | Формат, линтер, типы |
| `npm test` | Модульные тесты |
| `npm run e2e` | Сборка и проверка в браузере, десктоп и телефон. Один раз перед первым запуском: `npx playwright install chromium` |

Те же проверки идут в GitHub Actions на каждый pull request.

## Языки

Интерфейс на русском и кыргызском. Строки лежат в `src/i18n/ru.ts` и `src/i18n/ky.ts`, у обоих файлов одинаковые ключи. Кыргызский перевод пока черновой и ждёт вычитки носителем (#102). Добавил строку в `ru.ts` — добавь её и в `ky.ts`: без неё не соберётся `tsc`, а `src/i18n/ky.test.ts` сверит ключи и плейсхолдеры. Формы множественного числа: в русском `_one`, `_few`, `_many`, в кыргызском `_one`, `_other`.

## Агенты-проверяющие

В `.claude/agents` описаны три агента для Claude Code: `code-reviewer`, `tester` и `ui-ux-tester`. Когда какой запускать, написано в [CLAUDE.md](CLAUDE.md).

## Важно

Репозиторий публичный. Не добавляйте сюда заполненные отчёты, имена и телефоны агентов, ключи.
