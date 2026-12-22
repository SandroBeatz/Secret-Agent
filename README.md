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
| `npm run db:types` | Типы TypeScript из схемы проекта Supabase в `src/lib/database.types.ts`. Нужен `supabase link` |

Права доступа задаёт RLS в миграции `rls`: новую таблицу закрывайте политиками там же, где создаёте, а новой функции выдавайте право вызова явно (по умолчанию его нет ни у кого). Изменения схемы — только новой миграцией, старые не правятся. Проверки схемы идут в GitHub Actions вместе с остальными.

## Развёртывание

Vercel собирает `main` в рабочую версию, а каждый pull request — в предпросмотр. Настройки сборки лежат в `vercel.json`: `npm run build`, папка `dist`, все адреса отдаются `index.html`, чтобы работали прямые ссылки на разделы. В Vercel задаются только публичные `VITE_SUPABASE_URL` и `VITE_SUPABASE_PUBLISHABLE_KEY`, серверные ключи туда не попадают.

## Проверки

| Команда | Что делает |
|---|---|
| `npm run format:check`, `npm run lint`, `npm run typecheck` | Формат, линтер, типы |
| `npm test` | Модульные тесты |
| `npm run e2e` | Сборка и проверка в браузере, десктоп и телефон. Один раз перед первым запуском: `npx playwright install chromium` |

Те же проверки идут в GitHub Actions на каждый pull request.

## Агенты-проверяющие

В `.claude/agents` описаны три агента для Claude Code: `code-reviewer`, `tester` и `ui-ux-tester`. Когда какой запускать, написано в [CLAUDE.md](CLAUDE.md).

## Важно

Репозиторий публичный. Не добавляйте сюда заполненные отчёты, имена и телефоны агентов, ключи.
