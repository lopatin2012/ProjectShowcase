# AGENTS.md — Витрина проектов

Компактная шпаргалка для агентов. Пользовательские возможности и команды — в `README.md`,
подробные решения и история правок — в `MEMORY.md`.

## Стек и запуск

- React 19 + TypeScript 7 + Vite 8, без роутера и UI-библиотек. Весь state экранов
  (`login` / `workspace` / `admin`) — в `src/App.tsx`. Бэкенд — `server/` на встроенных модулях
  Node (`http`, `node:sqlite`, внешних зависимостей нет); общая нормализованная база
  `data/showcase.sqlite`, данные приложения в localStorage не хранятся. Нужен Node 24+.
- Шрифты Manrope + Golos Text подключены локально через `@fontsource-variable/*` (`src/main.tsx`).
- Команды: `npm run dev` (5173), `npm run build` (`tsc --noEmit && vite build`), `npm run preview`
  (4173, API встроен Vite-плагином), `npm run serve` (`node server/index.mjs`), `npm run typecheck`,
  `npm run lan` (build + `node server/index.mjs` на `0.0.0.0:4173`).
- `tsconfig.json`: `strict`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax` — типы
  импортировать через `import type`.
- Для коллег по сети использовать `npm run lan` и `http://<IP>:4173/`, не dev-сервер 5173.
  `SHOWCASE_DB_PATH` переопределяет путь к SQLite (в тестах задавать временный файл).
- Windows/Vite: занятый порт 5173 может отдавать устаревшие модули после правок. Убить listener
  (`Get-NetTCPConnection -LocalPort 5173 -State Listen` → `Stop-Process -Id <PID> -Force`) и
  перезапустить dev/preview.

## Архитектура и данные

- `src/App.tsx` держит `session`, `projects`, `directions`, `accounts`; `AdminPanel` рендерится
  только при `session.role === 'admin'`, кнопка «Админка» скрыта у остальных.
- **Авторизация серверная**: `server/security.mjs` (scrypt-хеши, сессионные токены, HttpOnly
  cookie `showcase_session` SameSite=Lax, валидация), таблицы SQLite `users`, `sessions`,
  `login_attempts`. `src/lib/auth.ts` — async API-клиент (`authenticate`, `fetchCurrentAuth`,
  `fetchAccounts`, `fetchUsers`, `createUser`, `updateUserByAdmin`, `deleteUser`,
  `updateAccountProfile`, `logoutRequest`, `changePassword`); `src/lib/bootstrap.ts`
  (`bootstrapApp`, вызывается из `main.tsx` до рендера) восстанавливает сессию и данные. В
  localStorage НЕ хранить пароли/пользователей/сессию. Роли: `admin`, `developer`, `engineer`,
  `shift`; админ `admin/admin` по умолчанию (сменить в админке). После CRUD пользователей/профиля
  обновлять `accounts` через async `fetchAccounts()` (`refreshAccounts` в `App`).
- `src/lib/projectsStore.ts` — модели и миграции: `ProjectRecord` (`memberIds`, `ownerId`,
  `completed`, `customer` — необязательный заказчик, без reward/baseCost), `TaskRecord` (`baseCost`, `startDate`, `endDate`, `completed`,
  `creatorId: string | null`, `assigneeIds: string[]` + легаси зеркало
  `assigneeId = assigneeIds[0] ?? null`), рекурсивные операции над деревом задач,
  `getProjectCalculatedSum`, `getProjectShowcaseWeight`, фильтр периода, `getProjectStatus` /
  `getTaskStatus` + `STATUS_LABELS` (`active|completed|overdue` → «В работе» / «Завершено» /
  «Просрочено»). Ключи: `project-showcase:projects:v1`, `project-showcase:directions:v1`.
- Данные хранятся в нормализованных таблицах SQLite (`projects`, `project_members`, `tasks`,
  `task_assignees`, `directions`, `app_meta` + `users`, `sessions`, `login_attempts`);
  `app_state` — только для одноразовой миграции старых JSON/паролей, затем очищается.
  Версии схемы — в `schema_migrations` (миграции 1–9 в `server/database.mjs`: `initial_schema`,
  `users_email`, `email_outbox_retry_and_html`, `notification_preferences_digest`, `filter_presets`,
  `soft_delete_projects_and_tasks`, `project_comments`, `project_attachments`, `locked_reopen_tasks`;
  `openDatabase` возвращает `schemaVersion`; он же в `/api/admin/metrics` → `db.schemaVersion`).
  `projects`/`tasks` имеют `deleted_at`/`deleted_by`, `tasks.locked` — системная завершённая задача
  «Возврат проекта в работу» (не редактируется, не удаляется, не возобновляется; bulk её пропускает),
  персональные фильтры — таблица `filter_presets(user_id,name,filters,created_at...)`.
  Клиент НЕ использует localStorage для данных (только `remembered-login`); `persistence.ts` удалён.
  Общие константы/пути/типы API — `shared/api-contracts.ts` (импортируют и клиент, и сервер).
- `src/lib/dataApi.ts` — типизированный REST-клиент + `knownRevision` + `ApiError` (`status`, `code`,
  `currentProject`); `src/lib/routing.ts` — история/маршруты `/`, `/projects/:id`, `/admin`, `/dashboard`
  (`getLocation`, `navigate`, `parseProjectIdFromPath`, `subscribeLocation`);
  `src/lib/workspaceFilters.ts` — сериализация фильтров витрины в query (`period`, `sort`, `q`,
  `directions`, `statuses`, `assignees`) и обратно; `src/lib/sync.ts` —
  баннер `.db-banner` (info/error/offline). `src/lib/bootstrap.ts` до рендера грузит
  `/api/auth/me` → `/api/bootstrap` → `/api/accounts`. `main.tsx` ждёт bootstrap.
  `App.tsx` слушает `popstate`/`showcase:navigate`, `Workspace` синхронизирует выбранный проект с
  `routeProjectId` и показывает `MyDashboard` при `routeDashboard` (кнопка «Мои проекты и задачи»);
  `AdminPanel` и `PrintReport` грузятся через `React.lazy`/`Suspense`. Календарь сроков —
  `DeadlinesCalendar.tsx` (месячная сетка, события проектов/задач, клик ведёт в проект).
- REST API (`server/api.mjs` + `server/routes/*.mjs`): `/api/bootstrap`, `/api/revision`, `/api/projects` GET/POST,
  `/api/projects/:id` PATCH/DELETE (`expectedVersion`), `/api/projects/:id/complete|reopen`,
  `/api/projects/:id/tasks` POST, `/api/projects/:id/tasks/:taskId` PATCH/DELETE, `/api/directions`
  GET/POST, `/api/directions/:id` PATCH/DELETE, `/api/accounts`, `/api/users*`, `/api/auth/*`,
  `/api/admin/backup` (админ, `VACUUM INTO` + отдача `.sqlite`), `/api/admin/restore` (админ, raw
  SQLite: integrity/схема/наличие admin, ATTACH + транзакция, сохраняет текущую сессию админа,
  остальные сессии удаляет; переносит `filter_presets` и `deleted_at/deleted_by`, а для старых
  копий без новых колонок/таблиц использует только необходимые поля). Также:
  `GET|POST /api/filter-presets`, `DELETE /api/filter-presets/:id` (только свои пресеты, до 30);
  `GET /api/projects/:id/history` (аудит проекта + задач с `details.projectId`); корзина
  администратора `GET /api/admin/trash`, `POST /api/admin/trash/projects/:id/restore`,
  `POST /api/admin/trash/tasks/:id/restore`; `DELETE` проекта/задачи — мягкое удаление
  (`deleted_at/deleted_by`, задачи поддеревом через recursive CTE). Комментарии проекта:
  `GET|POST /api/projects/:id/comments`, `DELETE /api/projects/:id/comments/:commentId`
  (`server/routes/comments.mjs`, ссылка вложения только http/https). Файлы комментариев:
  `POST /api/projects/:id/attachments?name=...` (raw body, `ATTACHMENT_MAX_BYTES`/15 МБ,
  `project_attachments.data` BLOB), `GET .../attachments/:attachmentId` (скачивание как attachment,
  RFC 5987 filename), `DELETE .../attachments/:attachmentId`; при удалении комментария файл
  удаляется, непривязанные файлы старше суток чистит `cleanupHistory`; restore переносит
  `project_comments`/`project_attachments`. Массовые действия с задачами:
  `POST /api/projects/:id/tasks/bulk` (`complete|reopen|set-end-date|set-assignees|delete`,
  автор/начальник/админ, delete требует `deleteTask`). Плановый отчёт: `server/services/reports.mjs`
  (`buildPortfolioReport`, `sendPortfolioReport`, таймер `REPORT_INTERVAL_MS`, получатели
  `REPORT_EMAIL_TO`). Экспорт CSV на клиенте — `src/lib/csvExport.ts` (`buildProjectsCsv`,
  кнопка «Экспорт CSV» на витрине).
  Минимальная длина новых паролей — 8 (`MIN_PASSWORD_LENGTH` в
  `security.mjs`: создание/смена/сброс; вход старых коротких паролей работает); сброс пароля
  пользователя — `PATCH /api/users/:id` с `password` (сессии пользователя удаляются); `login`/`me`
  возвращают `isDefaultAdminPassword` для предупреждения `.db-banner--warning`.
  Старых `/api/state`/`/api/storage/:key` нет. Все мутации проверяют `expectedVersion`; при
  несовпадении `409 {code:'VERSION_CONFLICT', currentProject|currentDirection}`. Любая мутация
  проекта/задачи поднимает `version` проекта и `projects_revision`; направления —
  `directions_revision`. Автозадачи «Перенос даты завершения» и «Возврат проекта в работу» — на
  сервере в транзакции. Валидация (`sanitizeProjectServer`/`sanitizeTaskServer`/
  `sanitizeDirectionServer`), права, rate limit логина, same-origin `Origin`, security-заголовки.
- **Совместная работа**: `App` опрашивает `/api/revision` каждые 7 с и по `focus`/
  `visibilitychange`; при отличии ревизии делает `fetchBootstrap` и обновляет projects/directions
  без перезагрузки (info-баннер). `Workspace` все мутации async через `dataApi`; при 409 заменяет
  проект на `error.currentProject`, закрывает модалку и показывает баннер; при 401 — сессия
  истекла. `ProjectRecord`/`DirectionRecord` имеют `version` (fallback 1 в sanitize).
- **Модули сервера**: `server/api.mjs` — композиция middleware (БД, сервисы, фоновые таймеры, health/404, обработка ошибок); `server/routes/{auth,users,notifications,admin,backup,projects,tasks,directions}.mjs` — HTTP-маршруты; `server/services/{state,projects,notifications,mail,maintenance,auth}.mjs` — бизнес-логика и хранилище; `server/database.mjs` (схема/версионированные миграции/statements), `server/http.mjs` (proxy/HTTP), `server/validation.mjs` (sanitize), `server/audit.mjs`, `server/notifications.mjs`, `server/roles.mjs` (`shared/role-matrix.json`), `server/serializers.mjs`. Windows-задачи (`deploy/windows/install-autostart.ps1`) регистрируют сервер, ежедневный `run-backup.ps1` и `run-healthcheck.ps1` (раз в 5 минут); все `.ps1` — UTF-8 с BOM.
- **Права на API и роли**: `ROLE_CAPABILITIES` в `server/roles.mjs` (через `ctx.hasCapability` в `server/api.mjs`/`server/routes/*.mjs`) и `src/lib/permissions.ts`:
  admin — всё; developer — создаёт направления/проекты, удаляет свои проекты; engineer — создаёт
  проекты, но не удаляет проекты и не создаёт направления; shift — не создаёт проекты/направления и
  не удаляет задачи. Все роли (как участники/исполнители) добавляют задачи и редактируют/завершают
  задачи, если они владелец проекта, создатель, исполнитель или админ; удаление задачи — админ,
  владелец проекта или создатель, и роль не shift. Не-админ создаёт проект только с собой владельцем
  и в `memberIds`, удаляет/изменяет только свой проект, не меняет `ownerId`; reopen и
  изменения/удаление направлений — только админ. В UI кнопки скрыты по тем же `capabilities`.
  Источник матрицы — `shared/role-matrix.json`; UI/API/документация читают его, `docs/roles-and-permissions.md`
  генерируется `npm run roles:doc` (проверка `roles:doc:check` в `npm test`). Тесты ролей —
  `tests/server/roles-audit-notifications.test.mjs`.
  **Напоминания о сроках:** `generateDeadlineReminders` шлёт проектные напоминания только
  `project.ownerId` (автору), а задачные — только `assigneeIds` (если исполнителей нет —
  `task.creatorId`, затем `project.ownerId`); обычные участники и создатель-не-исполнитель
  напоминаний не получают.
  **Автор проекта и передача прав:** в UI `ownerId` называется «Автор». `POST /api/projects/:id/transfer-owner`
  (`{expectedVersion, newOwnerId}`) доступен только текущему автору (`ownerId === auth.user.id`),
  добавляет нового автора в `memberIds`, старый остаётся участником, пишет уведомление и аудит
  `project.owner_transferred`; кнопка `.project-transfer-button` в `ProjectDetail` показывается
  только при `viewerId === project.ownerId`, окно — `TransferOwnerModal` (`#transfer-owner`).
  Админ может сменить автора только через `PATCH /api/projects/:id` (форма редактирования).
- **Аудит/уведомления/почта**: `audit_log` (до 10000 записей, `writeAudit`, `GET /api/audit` только
  админ, UI «Журнал аудита» в `AdminPanel`), `notifications` + `email_outbox` (`createNotifications`,
  `notifications_revision` в `/api/revision` и `/api/bootstrap`, API `/api/notifications*`, колокольчик
  `NotificationsMenu` в `AppHeader`, клик открывает проект через `focusProjectId` в `Workspace`).
  `users.email` необязателен (миграция `ALTER TABLE`); `server/mailer.mjs` — SMTP на `net`/`tls` без
  зависимостей, `server/alerting.mjs` — алерты/кулдаун; `scripts/check-health.mjs` и
  `scripts/backup-db.mjs` шлют письма при сбоях (`SMTP_*`, `ALERT_EMAIL_TO`, `ALERT_COOLDOWN_SECONDS`,
  `ALERT_STATE_FILE`, `APP_URL`); в compose сервис `monitor` (volume `showcase-monitor` для состояния
  алертов, read-only volume бэкапов, `check-backup-age.mjs` с `BACKUP_MAX_AGE_HOURS`).
  `cleanupHistory()` (старт + `HISTORY_CLEANUP_INTERVAL_MS`) чистит сессии/login_attempts/старые
  notifications/outbox/audit (`NOTIFICATION_RETENTION_DAYS`, `EMAIL_OUTBOX_RETENTION_DAYS`,
  `AUDIT_RETENTION_DAYS`) и просроченную корзину (`TRASH_RETENTION_DAYS`, по умолчанию 30);
  `TRUST_PROXY` (`true` или список IP/CIDR) управляет доверием
  `X-Forwarded-Proto`/`X-Forwarded-For` в `isSecureRequest`/`clientIp`; в compose
  `TRUST_PROXY=${TRUST_PROXY:-true}`. Admin-only диагностика почты: `GET /api/admin/mail/status`,
  `POST /api/admin/mail/test`, `POST /api/admin/mail/retry`, UI-секция «Диагностика почты» в
  `AdminPanel`. Новые поля/таблицы не забывать в `restore` (уведомления/outbox чистятся, аудит
  сохраняется) и в `publicAccount/publicUser`; `publicAccount` отдаёт email только с
  `{ includeEmail: true }` (login/me/profile/self). `/api/health` не раскрывает путь к БД.
  `SMTP_REQUIRE_TLS` (default true) запрещает отправку без TLS/STARTTLS; `email_outbox.next_attempt_at`
  и `EMAIL_RETRY_BACKOFF_SECONDS` (60,300,900,3600) — backoff, после 5 попыток in-app/audit/email
  алерт админу (`mail.outbox_failed`). `backup-db.mjs` проверяет `PRAGMA integrity_check` и копирует
  в `BACKUP_OFFSITE_DIR`; `check-backup-age.mjs` проверяет целостность, таблицы и админа в копии.
  **Итерация 4:** общий лимит входа `MAX_LOGIN_IP_ATTEMPTS=25` на IP + 5 на IP+логин; Node 24
  в Dockerfile/CI; job `container-smoke` (Caddy validate, compose config, docker run health/login/
  bootstrap) перед публикацией образа; `deploy-host.sh` делает pre-deploy бэкап, шлёт алерты
  через `send-alert.mjs` и откатывает образ по `PREV_IMAGE_ID`; уведомления — `notification_preferences`,
  `notification_dedupe`, `generateDeadlineReminders` (`REMINDER_INTERVAL_MS`), delete/clear-read/
  pagination/preferences API, настройки/фильтр в `NotificationsMenu`, `document.title`; аудит —
  фильтры `actor`/`from`/`to`, `GET /api/audit/export?format=csv|json`, запись `400`/`403` в
  middleware catch, UI экспорт/детали. Тесты — `tests/server/notifications-audit.test.mjs`.
  **Итерация 6:** `ACCESS_LOG` (JSON access-логи) + `GET /api/admin/metrics` + алерты 5xx; `scripts/check-system.mjs`
  (`DB_MAX_SIZE_MB`, `DISK_MIN_FREE_MB`) и healthcheck по heartbeat у `backup`/`monitor`; HTML-шаблоны
  `server/emailTemplates.mjs`, multipart `mailer.mjs`, `email_digest_queue`/`digest` предпочтение и
  `processEmailDigests`; `npm audit`/CodeQL/Dependency Review; unit-тесты `tests/unit/*.test.mjs`
  (Node 24 TS; импорт `../data/projects.ts`), layout E2E `tests/e2e/layout.test.mjs`; фильтры проектов
  и задач в `projectsStore.ts`/`Workspace`/`ProjectDetail` (`#board-*`, `#task-*`).
  **Итерация 7:** плановое обслуживание SQLite — `runSqliteMaintenance` (PRAGMA optimize; VACUUM по
  `SQLITE_VACUUM_INTERVAL_DAYS`/`SQLITE_VACUUM_MIN_FREE_RATIO`; таймеры в API, `.unref()`),
  `POST /api/admin/maintenance/sqlite` (`{vacuum:true}` force), кнопка в `AdminPanel`, аудит
  `maintenance.sqlite`/`maintenance.sqlite_failed`, `db.lastVacuumAt` в `/api/admin/metrics`.
  **Итерация 8:** `ProjectPeriod` поддерживает `year:${number}`; в `Workspace#board-period` есть
  optgroup «Конкретный год» (`getPeriodYears`), фильтр показывает проекты, пересекающие год
  (`startDate <= YYYY-12-31` и `endDate === null || endDate >= YYYY-01-01`).
  **Итерация 9:** роли `head` («Начальник подразделения», capability `manageAnyProject` +
  `reopenProject`) и `direction_lead` («Руководитель направления»); `ASSIGNABLE_ROLES` сервера
  берётся из `shared/role-matrix.json` через `server/roles.mjs`; UI-проверки проектов/задач
  учитывают `manageAnyProject`, возврат — `reopenProject`.
  **Итерация 10:** мультивыбор фильтров (`MultiSelectFilter`, `#board-direction/status/assignee`,
  `#task-status-filter`, `#task-assignee-filter` — кнопки с поповером чекбоксов, опции `data-value`);
  `filterProjects`/`filterTaskTree` принимают массивы (`directionIds/statuses/assigneeIds`, «ИЛИ»
  внутри, «И» между); `PrintReport` (портал в `body`, виден только в `@media print`, кнопка «Печать в
  PDF» → `window.print()`); `.workspace-main` на всю ширину; палитра направлений расширена до 17
  цветов (синхронно в `directionsStore.ts` и `server/validation.mjs`). E2E `report-filters.test.mjs`.
  **Итерация 11:** секция «Motion polish» в конце `workspace.css` — анимации открытия модалок,
  поповеров/фильтров/даты, панели уведомлений и настроек, карточек админки, витрины и задач;
  только `transform`/`opacity`, `animation-fill-mode: backwards`; в `prefers-reduced-motion`
  анимации не отключаются полностью, а заменяются на `softFadeIn ... backwards` без смещения
  (важно для Windows/VDI с выключенными эффектами анимации; `backwards`, а не `both`, чтобы
  opacity-анимация не создавала постоянный stacking context); панели `.board-filters`/
  `.task-filters` держат `z-index: 20` над витриной; фоновые анимации входа из `login-page.css`
  не трогать.
- При добавлении полей в модели обязательно обновить клиентские `sanitizeProject`/`sanitizeTask`
  и серверные `sanitizeProjectServer`/`sanitizeTaskServer`/`sanitizeDirectionServer`: старые данные
  из SQLite должны получать безопасные значения по умолчанию.
- `src/lib/directionsStore.ts` — палитра и хелперы направлений (без localStorage load/save/reconcile;
  миграция старых направлений выполняется на сервере). `src/data/projects.ts` — только helpers
  форматирования и типы `Category`/`TileInk`; легаси-мозаика и демо-данные удалены.
  `src/lib/projectsStore.ts` — типы, статусы, суммы, фильтр периода, `sortProjectsByDate` и
  `findTask`. Палитра направлений (`DIRECTION_COLORS`, 17 цветов) должна совпадать с
  `DIRECTION_COLOR_IDS` в `server/validation.mjs` (проверяет `tests/server/direction-colors.test.mjs`).
- `src/lib/avatar.ts` — загрузка аватара: PNG/JPG/WebP/GIF ≤ 8 МБ → canvas 256×256 WebP/JPEG
  data URL. В `sanitizeAvatar` принимаются только `data:image/(png|jpeg|webp|gif);base64,` ≤ ~2.5 МБ.

## Доменные правила, которые легко сломать

- Расчётная сумма проекта = `importance × дни × Σ baseCost всех задач/подзадач` (0 без задач).
- Размер плитки на витрине зависит **только от `importance`** (не от суммы, длительности или задач):
  в паре ширина `round(12·impA/(impA+impB))`, clamp 5..7 колонок; одиночная плитка — 12 колонок.
  Все плитки занимают одну строку сетки, а высота ряда подстраивается под содержимое
  (`grid-auto-rows: minmax(168px, auto)`, без двухрядных высоких плиток) — блоки направлений
  остаются компактными и динамичными. Раскладка плиток — `layoutGroupTiles` в
  `ProjectShowcase.tsx` с явными `gridColumn/gridRow` (`span 1`).
- **Динамическая укладка блоков направлений (masonry):** `ProjectShowcase` измеряет высоты
  `.showcase-group` (`offsetHeight`, `ResizeObserver`) и через `useLayoutEffect` расставляет их в
  `--showcase-columns` колонок по принципу «самая короткая колонка» (`grid-auto-rows: 1px`,
  `grid-row: start / span height`), поэтому короткие блоки подтягиваются под высокие без пустых
  дыр. Число колонок — `floor((width + 16) / (520 + 16))`, на ≤720 px — 1 колонка (CSS
  `!important` сбрасывает inline `grid-column/grid-row`).
- Витрина по умолчанию: период `year` (365 дней), сортировка `date-desc` по `startDate`.
  Активные проекты (`endDate === null`) видны всегда; завершённые — если `endDate` не раньше начала
  периода (month=30 дней, quarter=91). Пустой результат → `.showcase-empty` с кнопкой «За всё время».
  Селекторы `#board-period` (`month|quarter|year|all`) и `#board-sort` (`date-desc|date-asc`).
- Коэффициент важности проекта меняется только в окне «Изменить»; на странице проекта он read-only.
- При создании проекта текущий пользователь автоматически попадает в `memberIds` (чип «вы»,
  `.is-locked`, клик игнорируется); в `mode='edit'` участников можно менять. `Workspace` дополнительно
  гарантирует id создателя в `memberIds`.
- На задачу можно назначить только участников проекта, **нескольких** (`TaskFormModal` получает
  `assignees` = `accounts`, отфильтрованные по `project.memberIds`; `#task-assignee` — select
  добавления, выбранные — чипы `.task-assignee-chip`). При отвязке участника его id убирается из
  `assigneeIds` задач (`clearTaskAssignees`), при удалении пользователя — `removeUserFromProjects` +
  `refreshAccounts`.
- Краткое отображение людей: `AvatarStack` (`UserAvatar.tsx`) — первые 3 аватара + `.avatar-stack__more`
  «+N», полные имена в `title`/`aria-label`. На плитке витрины — `.showcase-tile__people` (участники
  проекта, `ProjectShowcase` получает `accounts`), на карточке задачи — `.task-tag--assignee` с
  `AvatarStack max=3` + `.sr-only` текст «Исполнитель/Исполнители: …».
- **Статусы, автор и владельцы**: `completed` ставится только кнопкой «Завершить» (проект — автор
  `ownerId` или админ, при этом `endDate` становится сегодняшним; задача — админ, автор проекта
  или `creatorId` задачи, endDate не меняется). Иначе `endDate < сегодня` → «Просрочено», иначе
  «В работе»; completed всегда «Завершено». При редактировании просроченного проекта/задачи со
  сменой `endDate` `Workspace` автоматически добавляет в корень проекта задачу «Перенос даты
  завершения» (`baseCost: 5`, срок = новый срок или сегодня, creatorId = редактор, assignee = владелец
  проекта). `ProjectFormModal` select автора — `#project-owner`, автор автоматически в
  `memberIds`; поле заказчика `#project-customer` стоит рядом с названием в
  `.form-row--name-customer` (не увеличивает высоту модалки); создатель задачи — `TaskFormModal`
  prop `owner` / `.task-owner-info`.
- **Возврат в работу** — только админ (или `head`): при `canReopenProject` показывается
  `.project-reopen-button` «Вернуть в работу» → `completed: false`, `endDate = max(endDate, todayIso)`
  и автоматическая корневая задача «Возврат проекта в работу» с `completed: true`, `locked: true`
  (creatorId = админ, assignee = владелец проекта, description с ФИО админа и датой). В `TaskTree`
  у `locked`-задачи скрыты выбор, завершение/возобновление, подзадача, правка и удаление; PATCH/DELETE
  и bulk на сервере её отклоняют/пропускают. Заказчик отображается в `.project-hero__customer`
  только если не пустой.
- Задача не завершена и `endDate < сегодня` → тег `.task-tag--status.task-tag--overdue`
  «Просрочено: N дней» (`getTaskOverdueDays`); завершённые не считаются просроченными. Подзадачи
  наследуют даты родителя.
- Удалять направление с проектами нельзя; удаление пользователя чистит команды и назначения
  (если удалён владелец проекта — владение переходит первому участнику или `admin`).
- UI статусов/автора/владельцев: `.project-status--*` в шапке проекта, `.showcase-tile__status--*` на
  плитке, `.showcase-tile[data-status='overdue']` с пульсирующей рамкой/свечением (`::before` и
  `.showcase-tile__face::after`, в reduced-motion — мягкая opacity-пульсация);
  `.project-owner .member-pill--owner` (подпись «Автор»), `.project-transfer-button` только
  у автора, `.task-tag--owner` («Владелец: …»),
  `.task-tag--assignee` (видимая подпись «Исполнитель:/Исполнители:» + `AvatarStack`).
  Модалка проекта должна по-прежнему помещаться в 1366×768 (`.project-form gap: 8px`).

## UI, DOM и CSS-грамоты

- `DatePicker` — кастомный поповер, а не `<input type="date">`. Триггеры — кнопки
  `#project-start/#project-end`, `#task-start/#task-end`; дни — `.date-picker__day[data-date]`;
  режимы `days | months | years`: клик по `.date-picker__title-button` открывает
  `.date-picker__month-grid` (`.date-picker__month[data-month]`), клик по году —
  `.date-picker__year-grid` (`.date-picker__year[data-year]`, диапазоны по 12 лет); выбор месяца
  возвращает дни, года — месяцы; `minDate` блокирует прошлые месяцы/годы.
  Escape (capture) закрывает только календарь. Не добавлять `overflow-y: auto` на `.modal__body` —
  обрежет поповер календаря.
- `ProjectFormModal`: компактная модалка `.modal--project` + `.project-form`; должна целиком
  помещаться без прокрутки на 1366×768 (высота ~722 px), 1440×900, 1536×864. `Modal` принимает
  `className`. Поля ФИО — `PersonNameFields` (id-префиксы `profile`, `user-edit`, `admin-user`).
- Логин: на странице входа нет демо-мозаики и демо-счётчиков. Заставка `.login-intro` показывается
  при каждой загрузке/обновлении страницы (модульный флаг `introShownOnPage`, НЕ `sessionStorage`),
  при `prefers-reduced-motion` — спокойный fade. Фон `.login-ambient` (3 orbs + 5 tiles) — чистый CSS,
  анимации `transform/opacity`; не отключать их в reduced-motion (пользователь просил движение).
  `ProjectMosaic.tsx`, `mosaicLayout.ts`, `mosaic.css`, `geometry.ts` и демо-данные удалены из
  репозитория.
- Производительность: `backdrop-filter` нигде не используется (после жалоб на тормоза по сети);
  анимации только `transform/opacity`, без `filter` и `will-change` на десятках элементов. Если
  добавлять `backdrop-filter` — сначала `-webkit-backdrop-filter`, потом `backdrop-filter` (Vite 8
  иначе теряет unprefixed-свойство) и не над анимированным фоном.
- CSS рабочего пространства разбит на модули `src/styles/workspace-*.css` (`core`,
  `detail-forms`, `admin-showcase`, `calendar-directions`, `components`, `notifications`, `filters`,
  `print`, `motion-overlays`, `productivity`, `dashboard`), импортируемые в `main.tsx` в исходном порядке — он сохраняет
  каскад/переопределения; новые правила добавлять в подходящий модуль или в конец
  `workspace-motion-overlays.css` и следить за специфичностью media-query. Глобальные стили
  `.checkbox` лежат в `login-card.css`.
- Шапка: `.app-header__login` без ellipsis (ФИО целиком), роль скрывается ≤1100 px, текст ≤900 px,
  ≤600 px остаётся кнопка-аватар 38 px, открывающая `ProfileModal`.

## Тестирование

- Тесты в репозитории: `tests/server/*.test.mjs` (node:test, HTTP через `createApiMiddleware` на
  временной БД; helper `tests/helpers/api-server.mjs`), `tests/e2e/*.test.mjs` (playwright-core +
  системный Chrome/Chromium, `CHROME_PATH`; сами поднимают `server/index.mjs` на временной БД и
  требуют собранный `dist/`). Скрипты: `npm run test:server`, `npm run test:e2e`,
  `npm test` = server-тесты + `scripts/smoke-test.mjs` + `scripts/migration-test.mjs`
  (`npm run build` обязателен перед smoke/e2e). CI workflow запускает `build`, `npm test`,
  `npm run test:e2e`. В temp `visual-check` остаются ручные сценарии `auth-security-test.mjs`,
  `sync-conflict-test.mjs`, `password-backup-test.mjs`. `dist/` — артефакт сборки.
  Дополнительные автотесты: `tests/server/api-contracts.test.mjs`, `schema-migrations.test.mjs`,
  `load.test.mjs`, `productivity.test.mjs`; `tests/unit/projectsLoad.test.mjs`; E2E `routing.test.mjs`,
  `productivity.test.mjs`, `dashboard.test.mjs`, `comments-bulk.test.mjs`, `accessibility.test.mjs`,
  `mobile.test.mjs`, `visual.test.mjs` (эталоны
  `tests/e2e/visual-baselines.json`; обновление — `UPDATE_VISUAL_BASELINES=1 npm run test:e2e`).
  Проверка контрактов/миграций/нагрузки входит в `npm test`, остальные E2E — в `test:e2e`.
- CSP standalone-сервера: `font-src 'self' data:` — Vite инлайнит часть шрифтов как `data:`; не
  сужать обратно до `'self'` (иначе консоль/E2E ловят CSP-ошибки). `img-src 'self' data: blob:` —
  аватар читается через `FileReader` (data URL), `blob:` оставлен на случай blob-превью.
- Линтер/форматтер: Biome (`biome.json`, `npm run lint/format/format:check`) для TS/TSX/JS/MJS,
  Prettier для CSS/MD/YAML/HTML; `.prettierignore` исключает код. В `biome.json` отключены
  `useExhaustiveDependencies`, `useSemanticElements`, `noStaticElementInteractions`,
  `noNonNullAssertion`, `noExplicitAny`. Dependabot — `.github/dependabot.yml` (npm, actions,
  docker). CI `build-test`: `npm ci` → `lint` → `format:check` → `build` → `npm test` →
  `npm run test:e2e`.
- CI/CD — `.github/workflows/ci-cd.yml`: `build-test`, `docker` (публикация
  `ghcr.io/<owner>/projectshowcase` на push main/тегах; на PR собирает образ без push), `deploy`
  (SSH: scp compose/Caddy/скриптов → GHCR login → `scripts/deploy-host.sh`; только при
  `DEPLOY_ENABLED=true` и секретах `DEPLOY_*`; опционально проверка `vars.DEPLOY_HEALTH_URL`).
  `Dockerfile` multi-stage, runtime без `node_modules`, копирует `scripts/backup-db.mjs`, создаёт
  `/data` и `/backups`; БД в volume `/data` (`SHOWCASE_DB_PATH=/data/showcase.sqlite`). **Не
  исключать `scripts/` в `.dockerignore`** (иначе Docker build падает на `COPY scripts/backup-db.mjs`).
- Docker/HTTPS/автобэкапы/мониторинг: `docker-compose.yml` (`name: project-showcase` — обязателен
  из-за кириллического пути; сервисы `showcase`, `caddy` с `Caddyfile` и `APP_DOMAIN`/`ACME_EMAIL`
  на 80/443, `backup` с `backup-db.mjs` каждые `BACKUP_INTERVAL_SECONDS` в volume
  `showcase-backups`), `.env.example` → `.env`; healthcheck в Dockerfile/compose, `npm run backup`,
  `npm run healthcheck` (`HEALTHCHECK_URL`), `scripts/deploy-host.sh`, systemd-юнит
  `deploy/project-showcase.service` + `deploy/install-host.sh` (автозапуск/авторазворачивание стека
  при загрузке сервера). Для Windows-хоста — `deploy/windows/install-autostart.ps1` (задача
  планировщика `ProjectShowcase` при запуске, запускает `start-showcase.ps1`; `.ps1` держать в
  UTF-8 **с BOM**, иначе Windows PowerShell 5.1 ломает кириллицу/парсинг). Ошибки API 5xx
  логируются в `server/api.mjs` (композиция middleware).
- **Грабли:** не заменять сравнение ISO-дат тернарником на `Math.max` (Biome `useMathMinMax`
  ошибочно предлагает это для строк; в `server/services/projects.mjs` стоят `biome-ignore`).
- Внешние Playwright-сценарии (папка `visual-check` вне репозитория, `playwright-core` + локальный
  Chrome): `profiles-test`, `assignments-test`, `creator-link-test`, `board-filter-size-test`,
  `tasks-users-test`, `directions-test`, `layout-fix-test`, `perf-test`, `people-db-test`,
  `status-owners-test`, `reopen-customer-test`. Они не входят в репозиторий и запускаются против preview:
  `$env:TEST_URL='http://127.0.0.1:4173/'; node <file>.mjs`. При изменении UI/текстов/селекторов
  обновлять и эти сценарии.
- После введения статусов старые внешние тесты могут искать «Выполнить/Выполнено», «Просрочка: N
  дней», «Задача выполнена» и участников-владельца в общем списке `.project-members`; актуальные
  подписи — «Завершить/Завершено», «Просрочено: N дней», «Задача завершена», владелец отдельным
  блоком `.project-owner` и не дублируется в списке участников.
- Старые внешние сценарии, сидящие `session/users/credentials` в localStorage, больше не работают:
  авторизация только через серверный `POST /api/auth/login` и HttpOnly cookie. Для свежих сценариев
  запускать preview/сервер с временным `SHOWCASE_DB_PATH`; актуальные проверки — `npm test` и
  UI-сценарий `auth-security-test.mjs` (временный файл в visual-check). Для API-запросов в тестах
  сохранять `set-cookie` из логина и передавать `Cookie`.
- Тесты используют русские `getByRole`/тексты, `#project-name`, `#task-start`, `#task-base-cost`,
  `#admin-user-*`, `.showcase-group`, `.showcase-tile`, `.member-chip`, `.task-tag--*`. Вводный
  оверлей входа перехватывает клики до ~1.8 с — Playwright сам ждёт, либо явно ждать
  `.login-intro` detached.

## Проверка изменений

- Перед завершением задачи (коммитом/пушем) проверять внесённые изменения с помощью субагента:
  передать ему условие задачи, список изменённых файлов и `git diff` (или `git diff main...HEAD`
  для уже закоммиченной ветки), попросить проверить логику, регрессии, соответствие правилам из
  `AGENTS.md`, забытые тесты/документацию (раздел «Документация»: `README.md`, `MEMORY.md`) и
  риски. Субагент работает только на чтение, ничего не меняет и не коммитит; найденные замечания
  нужно исправить или явно объяснить, почему они не применимы.
- Тесты, сборку, `lint`/`format:check` и коммит запускает основной агент; субагент проверяет
  достаточность тестов и результаты прогона. Для простых правок (документация, текст, небольшие
  CSS/TS-изменения) достаточно одного субагента и краткого отчёта по диффу; для изменений логики,
  API, схемы БД или UI-раскладки дополнительно проверять затронутые тесты и ключевые сценарии из
  раздела «Тестирование», а после исправлений по замечаниям — повторно проверять итоговый дифф.

## Документация

- `README.md` — пользовательское описание, команды, формулы, структура.
- `MEMORY.md` — подробные принятые решения, ключи, селекторы, грабли и статус проверок.
  После изменения поведения/формул/структуры обновлять оба файла.
