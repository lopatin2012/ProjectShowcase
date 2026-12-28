# MEMORY.md — Витрина проектов

Короткая память для следующих сессий: только устойчивые факты и решения. Обновлять в конце этапа, не раздувать.

## Статус

- Готовы: страница входа, рабочее пространство, витрина реальных проектов по своим направлениям,
  задачи с неограниченной вложенностью, сроками и просрочкой, кастомный календарь, пользователи и
  роли, админка, аватары участников на плитках и несколько исполнителей на задачах, общая БД SQLite.
- Палитра из `logo_en.png`: синий `#2E4591`, лайм `#BACF33`, оранжевый `#F9BB20`, белый на тёмно-синем.
- Стек: React 19 + TypeScript 7 + Vite 8, без UI-библиотек; бэкенд — встроенные Node-модули
  (`http`, `node:sqlite`), без внешних зависимостей; шрифты Manrope + Golos Text локально.
- Запуск: `npm install` → `npm run dev` (5173); `build`, `preview` (4173), `serve`, `lan` (4173),
  `typecheck`. Требуется Node 24+ из-за `node:sqlite`.

## Авторизация и данные

- **Авторизация теперь серверная**: `admin` / `admin` по умолчанию (пароль меняется в админке,
  хранится в таблице `users` как `scrypt$salt$hash`). `src/lib/auth.ts` — async API-клиент
  (`authenticate`, `fetchCurrentAuth`, `logoutRequest`, `changeAdminPassword`,
  `updateAccountProfile`, `fetchAccounts`, `fetchUsers`, `createUser`, `updateUserByAdmin`,
  `deleteUser`); сессия `Session { login, role, userId? }` в `HttpOnly` cookie
  `showcase_session` (`SameSite=Lax`, `Max-Age` 30 дней при «Запомнить меня», иначе session-cookie),
  в БД `sessions` хранится SHA-256 хеш токена. В localStorage остаётся только `remembered-login`.
  `src/lib/bootstrap.ts` (`bootstrapApp`) до рендера вызывает `/api/auth/me`, при сессии —
  `hydratePersistenceFromServer()` и `/api/accounts`; `main.tsx` ждёт bootstrap.
- Подсказка с паролем и бейдж «Витрина проектов» в карточке входа скрыты по просьбе пользователя.
- Пользователи (таблица `users`): id, login/login_lower, password_hash (scrypt), role, lastName,
  firstName, middleName, avatar, is_admin, created_at. Роли создаваемых — `developer` (Разработчик),
  `engineer` (Инженер), `shift` (Сменный). API: `GET /api/users` (админ; возвращает `{users, admin:
{login, isDefaultPassword}}`, без паролей), `POST /api/users`, `PATCH /api/users/:id`,
  `DELETE /api/users/:id` (админ; удаляет сессии пользователя и чистит проекты/задачи, возвращает
  `projects`). Валидация на сервере: фамилия и имя обязательны, отчество необязательно, логин 3–32
  без пробелов, уникальность без учёта регистра, пароль ≥ 4 символов.
- `GET /api/accounts` (любой авторизованный) возвращает `AccountOption[]`: админ (id `admin`) +
  созданные пользователи без паролей. `sanitizeAvatar` на сервере и клиенте принимает только
  `data:image/(png|jpeg|webp|gif);base64,` до ~2.5 МБ.
- **Права на сервере** (`server/api.mjs`, `authorizeProjectsChange` / `authorizeDirectionsChange`):
  админ может всё; не-админ создаёт проект только с собой владельцем и в `memberIds`, редактирует/
  удаляет только свой проект, не может менять `ownerId`, возвращать проект в работу (это только
  админ), добавлять/менять/удалять задачи может владелец проекта или создатель задачи (новую задачу —
  участник проекта с `creatorId = self`), исполнители должны быть участниками проекта; добавлять
  направления можно, менять/удалять — только админ. Клиент прячет кнопки «Изменить/Удалить/
  Завершить/Добавить задачу/Подзадача/редактировать/удалить задачу» по тем же правилам:
  `ProjectDetail.canManageProject = viewerIsAdmin || viewerId === ownerId`, `canCreateTasks =
canManageProject || memberIds.includes(viewerId)`; `ProjectFormModal` select владельца
  `disabled` для не-админа (create — текущий пользователь, edit — исходный владелец).
- Ролевой доступ в UI: `App.tsx` рендерит `AdminPanel` только при `session.role === 'admin'`; кнопка
  «Админка» скрыта у остальных. `accounts` в `App` обновляется через `refreshAccounts()` (async
  `/api/accounts`) после CRUD пользователей и сохранения профиля; при удалении пользователя сервер
  возвращает обновлённые `projects`, `App` кладёт их в состояние.
- Профиль: кнопка `.app-header__user` открывает `ProfileModal` — `AvatarEditor` (`#profile-avatar`)
  - `PersonNameFields` + «Сохранить профиль» → `App.handleSaveProfile` (async) →
    `updateAccountProfile` (PATCH `/api/auth/profile`) → `refreshAccounts()`. Пользователь сам меняет
    ФИО/аватар; роль/логин не меняются. Вторая форма `ProfileModal` — «Смена пароля»:
    `#profile-current-password`, `#profile-new-password`, `#profile-confirm-password` → prop
    `onChangePassword` → `App.handleChangePassword` → `changePassword()` (POST
    `/api/auth/change-password`), минимум **8 символов**, завершает остальные сессии пользователя;
    после смены пароля админом `App` снимает предупреждение о пароле по умолчанию.
- **Пароли и восстановление доступа:** `MIN_PASSWORD_LENGTH = 8` в `server/security.mjs` для новых
  паролей (смена, создание, сброс); старые короткие пароли продолжают работать на входе.
  Админ сбрасывает пароль пользователю через `PATCH /api/users/:id` с необязательным полем
  `password` (валидация ≥ 8, `updateUserPassword` + `deleteUserSessions`); UI —
  `UserEditModal` поле `#user-edit-password` (пусто = не менять), после успеха сообщение «пароль
  сброшен». Роль/ФИО/аватар сохраняются. `LoginCard` экран «Забыли пароль?» направляет к
  администратору (сброс пароля в «Админке» → «Пользователи» → «Изменить пользователя»).
  `/api/auth/login` и `/api/auth/me` возвращают `isDefaultAdminPassword`; `App` держит
  `adminDefaultPassword` и показывает `.db-banner.db-banner--warning` на рабочем пространстве,
  пока у админа пароль `admin`; `AdminPanel` также показывает предупреждение в карточке
  «Учётная запись» (`AdminPanel` prop `onAdminPasswordChanged` снимает флаг). Смена пароля админа
  в админке использует `changePassword()` (бывш. `changeAdminPassword`).
- Аватары: `src/lib/avatar.ts` `fileToAvatarDataUrl(file)` — PNG/JPG/WebP/GIF до 8 МБ, квадратный
  центр-кроп 256×256 на canvas (фон `#12265f`), экспорт WebP q0.86 (fallback JPEG). `AvatarEditor`:
  скрытый `input[type=file]`, превью `UserAvatar size="lg"`, кнопки «Загрузить/Изменить фото»,
  «Удалить», ошибки типа файла. `UserAvatar` (`.avatar--xs/sm/md/lg`, `data-role` цвета, фото или
  инициалы) используется в шапке, списке пользователей, чипах/пилюлях участников, теге исполнителя.
- Удаление пользователя: `AdminPanel` вызывает проп `onDeleteUser(id)` → `App.handleDeleteUser`:
  `deleteUser(id)` + `removeUserFromProjects(projects, id)` + `refreshAccounts()` (убирает из
  `memberIds` и снимает с задач). При редактировании проекта `Workspace.handleSaveProject` сам
  вызывает `clearTaskAssignees` для отвязанных участников.
- Админ-редактирование пользователя: в списке `.user-row` кнопка «Изменить пользователя «login»»
  открывает `UserEditModal` (ФИО, `#user-edit-role`, `AvatarEditor #user-edit-avatar`) →
  `updateUserByAdmin` → `AdminPanel` обновляет локальный `users` и вызывает `onAccountsChanged()`.
- `DirectionRecord` (ключ `project-showcase:directions:v1`, `src/lib/directionsStore.ts`): id, name,
  colorId, createdAt. **Предустановленных направлений нет** — список пуст до создания пользователем.
  Палитра `DIRECTION_COLORS` (17 оттенков: blue, sky, navy, teal, lime, olive, orange, amber, gold,
  coral, rose, magenta, violet, indigo, cyan, emerald, mint); те же id продублированы в
  `DIRECTION_COLOR_IDS` (`server/validation.mjs`) и проверяются тестом
  `tests/server/direction-colors.test.mjs`.
  `directionToCategory()` даёт витрине hue/sat/light/ink; `getDirectionAccent()` — цвет чипов/точек.
- `ProjectRecord` (ключ `project-showcase:projects:v1`): id, name, `categoryId` (id направления),
  description, startDate, endDate|null, importance 1–10, **ownerId** (владелец проекта),
  **completed: boolean** (подтверждено кнопкой «Завершить»), **customer: string** (необязательный
  заказчик, пустая строка по умолчанию), **memberIds: string[]** (привязанные аккаунты), createdAt,
  tasks[]; **reward у проекта нет**. `ProjectInput` включает `ownerId`, `customer` и
  `memberIds`. В `sanitizeProject` старые проекты без ownerId получают `memberIds[0] ?? 'admin'`,
  без completed — `false`, без customer — `''` (trim, max 160); `memberIds` фильтруются как
  уникальные непустые id. При удалении
  пользователя-владельца `removeUserFromProjects` передаёт владение первому оставшемуся участнику
  или `admin`.
- `TaskRecord`: id, title, description, **baseCost 1–10**, **startDate**, **endDate** (ISO, обе
  обязательны, end ≥ start), **completed: boolean**, **creatorId: string | null** (владелец задачи —
  кто создал; для легаси null), **assigneeIds: string[]** (несколько исполнителей),
  `assigneeId: string | null` (легаси-зеркало `assigneeIds[0] ?? null`), createdAt, children[]
  (рекурсия любой глубины). `TaskInput` — поля формы задачи, включая `assigneeIds` (creatorId
  проставляет `Workspace` при создании, при редактировании не меняется). В `sanitizeTask` старые
  задачи с одним `assigneeId` мигрируют в `assigneeIds` (уникальные непустые), `assigneeId`
  пересчитывается; `updateTask`/`clearTaskAssignees` поддерживают зеркало.
  Хелперы: `clearTaskAssignees(tasks, userIds)`, `removeUserFromProjects(projects, userId)`.
- **Статусы** (`projectsStore.ts`): `WorkStatus = 'active' | 'completed' | 'overdue'`,
  `STATUS_LABELS` = «В работе» / «Завершено» / «Просрочено», `getProjectStatus(project, todayIso)`
  (completed → completed; endDate < today → overdue; иначе active), `getTaskStatus(task, todayIso)`.
  `endDate` у проекта может быть null (срок не задан — всегда active до завершения).
  Миграция в `sanitizeTask`: старые задачи без baseCost получают 5;
  без дат — start = дата createdAt (локальная), end = сегодня (или start, если он в будущем),
  completed = false — чтобы старые задачи не стали сразу просроченными.
  `getTaskOverdueDays(task, todayIso)` = дней от endDate до сегодня, 0 если completed или срок не вышел;
  `setTaskCompleted(tasks, id, completed)`; `updateTask()` принимает полный `TaskInput`.
- Миграция: `reconcileDirections()` при старте создаёт направления только для categoryId, реально
  используемых проектами (старые id `digital/people/innovation/efficiency/clients/infrastructure`
  получают прежние названия и ближайший цвет палитры). Проект без направления попадает в блок
  «Без направления» (fallback в `ProjectShowcase.tsx`). `sanitizeProject` не подставляет направление.
- `src/data/projects.ts` — только чистые helpers форматирования дат/длительности/периодов и типы
  `Category`/`TileInk`; легаси-демо-данные (`CATEGORIES`/`PROJECTS`), `ProjectMosaic`,
  `mosaicLayout`, `geometry` и `mosaic.css` удалены. Реальные проекты/задачи/суммы — в
  `src/lib/projectsStore.ts`.

## Формулы

- Дни: завершённые — end−start; идущие — сегодня−start.
- `база задач = Σ baseCost всех задач и подзадач`.
- `расчётная сумма проекта = importance × дни × база задач` (0, если задач нет).
- `вес плитки витрины = importance` (только коэффициент важности; сумма/длительность/задачи не влияют).
- Легаси-формулы с reward и демо-данные удалены вместе с `ProjectMosaic`.

## Свои направления и форма проекта

- В форме проекта (создание/редактирование) вместо 6 предустановленных чипов — чипы только из
  `directions`: выбранное направление + пунктирный чип «+ Своё направление». Если направлений нет,
  блок создания открыт сразу с подсказкой. В инлайн-создании: название (до 40 символов, уникальное
  без учёта регистра, Enter добавляет, Escape закрывает только создатель), палитра цветов
  (`DirectionColorPicker`), кнопки «Добавить»/«Отмена». Созданное направление сразу выбирается.
- В админке карточка «Направления» на всю ширину (`panel-card--wide`): список с числом проектов,
  переименование/перекраска inline, удаление только неиспользуемых (с ConfirmDialog), форма добавления.
  Валидация пустого/дублирующего названия. `App.tsx` хранит `directions`, `handleAddDirection` возвращает
  созданную запись; `handleDeleteDirection` дополнительно защищает используемые направления.
- `ProjectFormModal`: получает `accounts` и `currentAccountId`; выбор направления,
  **«Пользователи проекта»** (`.member-picker` / `.member-chip[aria-pressed]` с логином и ролью;
  admin + созданные пользователи, выбранные id уходят в `memberIds`), описание, даты (`DatePicker`),
  важность; базовой стоимости нет. **Создатель автоматически привязан**: в `mode='create'` его id
  сразу в `memberIds`, чип `.is-selected.is-locked` с бейджем `.member-chip__you` «вы», клик по нему
  игнорируется; при `mode='edit'` чип обычный (можно отвязать). Подсказка в create: «Вы автоматически
  привязаны к проекту. Его участников можно назначать на задачи.». `Workspace.handleSaveProject` при
  создании дополнительно гарантирует `memberIds` с `currentAccount.id` первым/включённым.
- **Коэффициент важности меняется только в окне редактирования проекта** (слайдер в модалке).
  На странице проекта inline-редактора нет: статистика read-only — сумма, «Коэффициент важности N из 10»,
  число задач (`.project-stats--detail`). Подсказка в форме говорит про окно «Изменить».

## Витрина реальных проектов

- После входа без проектов в `<main>` ровно одна кнопка по центру «Добавить проект»; справа вверху
  «Админка» и «Выйти».
- С проектами — `ProjectShowcase.tsx`: блоки в порядке списка `directions`, затем (при необходимости)
  «Без направления». Шапка с цветной точкой, названием и числом проектов; внутри CSS-grid 12 колонок
  с плитками (цвет/ink направления, сумма `∑`, описание, метрики, период и дни).
  Раскладка (`layoutGroupTiles`) идёт по дате-сортированному списку парами/одиночными плитками с
  явными `gridColumn/gridRow`: в паре ширина делится по важности `round(12*impA/(impA+impB))`,
  clamp 5..7 колонок; одиночная плитка — 12 колонок. Все плитки занимают 1 строку сетки
  (`grid-row: span 1`), высота ряда подстраивается под содержимое
  (`grid-auto-rows: minmax(168px, auto)`), без двухрядных (360px) плиток — блоки направлений
  остаются компактными (важность влияет на ширину, не на пустую высоту). Узкие (≤5 колонок) —
  `.showcase-tile--narrow` (на десктопе сумма под названием).
  Сетка блоков `auto-fill minmax(520px,1fr)`, на ≤720 px плитки в одну колонку (`!important`).
  В шапке проекта точка и название направления берутся из `directions`.
- Фильтр и сортировка витрины (`Workspace`): состояние `period: ProjectPeriod = 'year'` и
  `sort: ProjectDateSort = 'date-desc'`; селекторы `#board-period` (month/quarter/year/all — «За месяц»,
  «За квартал», «За год», «За всё время») и `#board-sort` (date-desc/date-asc — «Сначала новые»,
  «Сначала старые»). `filterProjectsByPeriod(projects, period, todayAnchor)` в `projectsStore.ts`:
  ongoing (`endDate === null`) показываются всегда, завершённые — если `endDate >= getPeriodStartIso`
  (month=30 дней, quarter=91, year=365, all=null). Сортировка по `startDate`, затем `createdAt`, затем
  имени. Шапка борда и `.board-controls__summary` считают видимые проекты и их сумму; при пустом
  результате — `.showcase-empty` с кнопкой «Показать за всё время» (`setPeriod('all')`).
- Задачи: «Добавить задачу» в корень, «Подзадача» у любой задачи, редактирование/удаление поддерева,
  сворачивание. В форме задачи (`TaskFormModal`, поля `#task-title`, `#task-description`, `#task-start`,
  `#task-end`, `#task-completed`, `#task-base-cost`): `DatePicker` для обеих дат (не clearable,
  у окончания `minDate = startDate`; при переносе начала позже окончания окончание подтягивается к
  началу), чекбокс «Задача выполнена», слайдер «Базовая стоимость» 1–10. Новые корневые задачи по
  умолчанию на сегодня; подзадачи наследуют даты родителя (`defaultStartDate`/`defaultEndDate` в
  `Workspace`). На карточке (`TaskTree.tsx`): период `.task-card__period`, теги «Базовая стоимость: N»,
  статус (`Выполнено` / `Просрочка: N дней` / `В работе`), счётчик подзадач; кнопка
  `.task-action--complete` переключает выполнение (`onToggleTask`), выполненные карточки
  `.task-card--done` с зачёркнутым названием, просроченные — `.task-card--overdue`.
  `TaskTree` получает `todayIso` через `toLocalIsoDate()`.
- **Владельцы, статусы и завершение**:
  - В `ProjectFormModal` в шапке блока пользователей (`.project-members-head`) компактный select
    `#project-owner` («Автор:»), по умолчанию текущий пользователь; выбор автора добавляет его
    в `memberIds`, при сохранении владелец и создатель гарантированно в `memberIds`. Высота
    `.modal--project` ~746 px (`.project-form gap: 8px`, короткие подсказки, узкий select
    `.project-owner-select`), чтобы помещаться на 1366×768.
  - `ProjectDetail`: статус-бейдж `.project-status.project-status--{active|completed|overdue}` в
    `.project-hero__eyebrow`; строка заказчика `.project-hero__customer` («Заказчик: …») только при
    `project.customer`; блок «Автор» (`.project-owner .member-pill--owner`) отдельно
    от «Участники проекта» (список excludes owner, иначе `.project-members__empty`); кнопка
    `.project-complete-button` «Завершить» видна только владельцу (`ownerId === viewerId`) или
    админу и только пока `!completed`. `Workspace.handleCompleteProject` ставит `completed: true` и
    `endDate: todayIso` (guard по роли повторно).
  - **Возврат проекта в работу** (только админ): при `project.completed && viewerIsAdmin` в
    `ProjectDetail` показывается `.project-reopen-button` «Вернуть в работу» →
    `Workspace.handleReopenProject` (guard `isAdmin && completed`) ставит `completed: false`,
    `endDate = max(endDate, todayIso)` (чтобы проект остался «В работе»), и добавляет в корень
    проекта задачу «Возврат проекта в работу» (baseCost 5, startDate todayIso, endDate = новый
    endDate проекта, creatorId = текущий админ, assignee = владелец проекта если в memberIds иначе
    админ, description «Проект «…» возвращён в работу администратором ФИО ДД.ММ.ГГГГ.»).
  - **Заказчик проекта**: в `ProjectFormModal` рядом с названием в `.form-row--name-customer`
    (сетка 1.5fr/1fr, на ≤600px одна колонка) поле `#project-customer` «Заказчик необязательно»
    (maxLength 120, trim при сохранении). Высота компактной модалки не меняется (~746px).
  - `TaskTree`: статус-тег `.task-tag--status.task-tag--{active|done|overdue}` (для overdue текст
    `Просрочено: N дней`, для completed «Завершено», active «В работе»); тег владельца
    `.task-tag--owner` («Владелец: ФИО», avatar) показывается, если creator найден; тег исполнителей
    `.task-tag--assignee` содержит видимую подпись «Исполнитель:/Исполнители:» + `AvatarStack max=3`
    - `.sr-only` полный список. Кнопка `.task-action--complete` «Завершить»/«Завершено» рендерится
      только если `viewerIsAdmin || viewerId === projectOwnerId || viewerId === task.creatorId`;
      `Workspace.handleToggleTask` повторяет guard. Завершение задачи не меняет её `endDate`.
  - `TaskFormModal`: проп `owner: AccountOption | null` (create — текущий пользователь, edit — по
    `task.creatorId`) показывается в `.task-owner-info` «Владелец задачи: …»; чекбокс переименован в
    «Задача завершена». `Workspace.handleSaveTask` при создании ставит `creatorId: currentAccount.id`.
  - **Перенос срока просроченного**: в `Workspace.handleSaveProject` (edit) если
    `getProjectStatus(selectedProject, todayIso) === 'overdue'` и `endDate` изменился (и новый не
    null) — создаётся корневая задача «Перенос даты завершения» (createRescheduleTask: baseCost 5,
    startDate todayIso, endDate = max(новый срок, todayIso), completed false, creatorId = текущий
    пользователь, assigneeIds = владелец, если он в memberIds, иначе текущий пользователь,
    description «Проект «…»: дата завершения перенесена с … на …»). Аналогично в
    `Workspace.handleSaveTask` (edit): если задача была overdue и её `endDate` изменился, в корень
    проекта добавляется такая же задача с description «Задача «…» в проекте «…»: срок перенесён…».
  - `ProjectShowcase`: в `.showcase-tile__top` справа `.showcase-tile__side` с суммой и
    `.showcase-tile__status--{active|completed|overdue}` (статус-бейдж на плитке).
- Привязка пользователей и исполнители: на странице проекта блок `.project-members` с пилюлями
  `.member-pill` (или `.project-members__empty`). `ProjectDetail` передаёт `accounts` в `TaskTree`.
  `AvatarStack` (`UserAvatar.tsx`, `.avatar-stack` / `.avatar-stack__item` / `.avatar-stack__more`)
  показывает первых `max=3` человек и «+N»; `title`/`aria-label` содержат полный список имён.
  На плитке витрины в `.showcase-tile__meta-info` рядом с периодом — `.showcase-tile__people`
  (участники проекта; `ProjectShowcase` получает `accounts` из `Workspace`).
  В `TaskFormModal` проп `assignees` = только участники проекта; `#task-assignee` — select
  добавления исполнителя («Не назначен» / «Добавить ещё исполнителя…» + `ФИО — Роль`, уже
  выбранные option disabled), выбранные показываются чипами `.task-assignee-chip` с кнопкой
  удаления; состояние `assigneeIds`. На карточке задачи тег `.task-tag--assignee` содержит
  `AvatarStack max=3` + скрытый `.sr-only` текст «Исполнитель/Исполнители: ФИО · Роль…»
  (для скринридера и старых regex-тестов). При пустом списке участников select disabled + подсказка.
  `Workspace` передаёт `projectAssignees = accounts.filter(account => selectedProject.memberIds.includes(account.id))`.
  При отвязке участника от проекта его id убирается из `assigneeIds` задач (`clearTaskAssignees`).

## Календарь и анимации

- `DatePicker.tsx` заменяет нативные `input[type=date]`: кнопка-триггер `#project-start`/`#project-end`
  с `ДД.ММ.ГГГГ`, поповер с месяцами (Пн–Вс), «Сегодня», «Очистить» (для необязательной даты),
  блокировкой дат < minDate, авто-открытием вверх при нехватке места, Escape закрывает только календарь.
- Плавность: у кнопок/карточек единые transition на transform/box-shadow/цвета с
  `cubic-bezier(.22,1,.36,1)`, без анимации filter; фон task-card плоский; плитки витрины плавно
  приподнимаются на 3 px. У новых элементов (чипы, свотчи, строки направлений) такие же плавные transition.
  (Легаси-мозаика входа с её hover-правками больше не подключена.)

## Админка

- Доступна только админу. Карточка «Пользователи» (`panel-card--wide`, `.users-admin`: список
  `.users-list` с строкой админа (`currentAccount`) и созданными пользователями — аватар, ФИО,
  `@login · создан дата`, бейдж роли, кнопки «Изменить» и «Удалить»). Форма создания:
  `AvatarEditor #admin-user-avatar`, `PersonNameFields` (`#admin-user-last-name`, `-first-name`,
  `-middle-name`), `#admin-user-login`, `#admin-user-password`, `#admin-user-role`, кнопка «Создать
  пользователя». Валидация в `createUser`: «Введите фамилию», «Введите имя», затем логин/пароль/роль.
  После успеха поля и превью аватара очищаются; `onAccountsChanged()` обновляет `App.accounts`.
  Удаление не-админов через ConfirmDialog (текст предупреждает про исключение из команд и снятие с
  задач). Редактирование — `UserEditModal`.
- Смена пароля админа, сводка (проекты, задачи, макс. вложенность, сумма), экспорт JSON (включает
  `directions` и `projects`, без пароля и пользователей), очистка всех проектов с подтверждением
  (направления остаются).

## Проверка

- `npm run build` / `typecheck` проходят; production-сборка проверяется в Chrome (Playwright).
- `directions-test.mjs` (актуальный): нет предустановленных направлений; создание своих направлений в
  форме (цвет, дубликаты, Enter/Escape), выбор и блоки на витрине, порядок блоков, read-only важность
  на странице проекта и изменение только через «Изменить», CRUD направлений в админке, запрет удаления
  используемых, экспорт, миграция старых проектов, мобильный 390×844.
- `perf-test.mjs` (актуальный): заставка перед входом (показ один раз за сессию вкладки, скрытие,
  отсутствие демо-мозаики/счётчиков), CSS-фон `.login-ambient`, отсутствие backdrop-filter,
  пропуск заставки и статичный фон при `prefers-reduced-motion`, вход end-to-end.
- `layout-fix-test.mjs` (актуальный): полное ФИО в шапке без обрезки на 1440/1024/820, шапка в одну
  строку, выравнивание полей Фамилия/Имя/Отчество в админке, проектная модалка целиком в viewport
  без прокрутки на 1440×900 / 1366×768 / 1536×864.
- `profiles-test.mjs` (актуальный): личный профиль админа (ФИО + загрузка аватара, шапка, reload),
  создание пользователей с Фамилия/Имя/Отчество (отчество необязательно), валидация, аватар при
  создании, редактирование пользователя админом (ФИО/роль/аватар, удаление аватара, ошибка типа
  файла), отображение имён/аватаров в команде проекта и исполнителе задачи, обычный пользователь сам
  меняет аватар/ФИО в профиле (шапка/проект/задача обновляются, reload), легаси-пользователи без
  имён/аватара, мобильный 390×844 (кнопка профиля-аватар в шапке, профиль, детали) — всё зелёное.
- `board-filter-size-test.mjs` (актуальный): по умолчанию период «За год», переключение
  month/quarter/year/all, сортировка date-desc/date-asc по датам начала, размер плиток только от
  важности (низкая важность с суммой 320 уже высокой с суммой 0; смена важности в модалке меняет
  ширину), пустой период и кнопка «Показать за всё время», мобильный 390×844.
- `creator-link-test.mjs` (актуальный): админ создаёт проект — admin сразу выбран/«вы»/locked, его
  нельзя снять кликом, проект сохраняет `memberIds:['admin']`, админ доступен как исполнитель;
  обычный пользователь Иван создаёт проект — автоматически привязан только он, админ не привязан;
  в edit-режиме чип разблокирован; персист после reload.
- `assignments-test.mjs` (требует обновления под мультивыбор исполнителей): привязка
  admin/ivan/petr/anna к проекту, команда, только привязанные пользователи в `#task-assignee`,
  назначение/снятие, очистка при отвязке/удалении, проект без команды (select disabled), миграция
  `assigneeId`→`assigneeIds`, мобильный 390×844. Старые проверки `option:checked` и выбора
  «Не назначен» для очистки относятся к одиночному select; теперь очистка — кнопкой × на чипе.
- `npm test`: `scripts/smoke-test.mjs` (статики+заголовки, 401 без сессии, неверный пароль, вход
  admin → HttpOnly cookie, granular `/api/projects`/`/api/directions`/`/tasks`, 409 conflict,
  автозадача переноса, `/api/users` без паролей, 403 обычному пользователю, персист после
  перезапуска) + `scripts/migration-test.mjs` (старая SQLite с plaintext credentials/users и JSON
  projects/directions → scrypt-хеши + нормализованные таблицы, `app_state` пуст, rate limit 429).
- `password-backup-test.mjs` (temp visual-check, актуальный): предупреждение о пароле `admin`,
  смена пароля админа через `ProfileModal` (валидация ≥8, снятие предупреждения), создание
  пользователя, сброс пароля админом через `UserEditModal` (старый пароль не работает), вход с
  новым паролем, смена пароля пользователем в профиле, скачивание `.sqlite`-бэкапа (проверка
  заголовка SQLite), восстановление после изменения данных (лишний проект исчезает, данные
  возвращаются), ошибка на некорректный файл.
- `smoke-test.mjs` также проверяет min 8 символов, сброс пароля админом + инвалидацию сессий,
  смену своего пароля, `/api/admin/backup` (403 для пользователя, заголовок SQLite), restore
  (удаление проекта после бэкапа, сохранение сессии админа, 400 на мусорный файл).
- `sync-conflict-test.mjs` (temp visual-check, актуальный): два браузера admin; A создаёт
  проект/меняет/добавляет задачу — B видит изменения по focus-синку и 7-секундному polling без
  перезагрузки; устаревшее сохранение B получает 409, показывает уведомление и обновлённые данные,
  повторное сохранение проходит (`version` растёт 1→5).
- `auth-security-test.mjs` (файл в temp `visual-check`, актуальный): UI-вход через серверную
  сессию (cookie HttpOnly, нет auth-ключей в localStorage), создание пользователей в админке,
  ограничения владельца (edit/delete/complete только owner/admin, 403 при прямом API-запросе),
  смена пароля админа и вход с новым паролем, очистка кэша при выходе.
- Старые сценарии `profiles-test`, `assignments-test`, `creator-link-test`, `board-filter-size-test`,
  `tasks-users-test`, `directions-test`, `layout-fix-test`, `perf-test`, `status-owners-test`,
  `reopen-customer-test` рассчитаны на localStorage-авторизацию/сид и требуют переписывания под
  серверный логин (если используются вручную).
- `reopen-customer-test.mjs` (актуальный): необязательный заказчик (создание/редактирование/скрытие
  при пустом поле), кнопка «Вернуть в работу» только у админа, возврат завершённого проекта в
  работу со статусом «В работе» и авто-задачей «Возврат проекта в работу» (creatorId admin,
  assignee = владелец проекта, описание с ФИО админа и датой), у владельца-не-админа кнопки нет.
- `status-owners-test.mjs` (актуальный): выбор владельца в `#project-owner` (с авто-привязкой к
  проекту), владелец отдельным блоком, статусы плитки/шапки/задач «В работе/Завершено/Просрочено»,
  завершение проекта владельцем (completed + endDate = today), завершение задачи, владелец задачи
  (creatorId) в теге и форме, запрет завершения не-владельцу, автоматическое создание задач
  «Перенос даты завершения» при смене срока просроченного проекта и просроченной задачи.
- `people-db-test.mjs` (актуальный): плитка проекта показывает 3 аватара участников + «+2»/«+1»;
  задача с 4 исполнителями (выбор через `#task-assignee` + чипы) показывает 3 аватара + «+1»;
  `assigneeIds`/легаси `assigneeId` сохраняются в БД; созданный через UI проект и задача видны в
  новом браузере без localStorage и после reload; админка видит пользователей из БД; мобильный
  390×844 без переполнения.
- `directions-test.mjs`, `tasks-users-test.mjs` и др. проходят на чистой БД до сценариев с
  несколькими контекстами; при общей БД новый пустой контекст подхватывает серверные данные
  (это ожидаемо) — между независимыми сценариями сбрасывать БД через
  `PUT /api/state {"values":{}}` (или запускать тесты с временным `SHOWCASE_DB_PATH`).
- `tasks-users-test.mjs` (актуальный): даты задачи (обязательные, дефолты, наследование подзадачей,
  авто-подтягивание окончания, minDate), просрочка «Просрочка: N дней» у невыполненной задачи,
  переключение «Выполнено» на карточке и в форме, статус «В работе», персист после reload, миграция
  старой задачи без дат и старой сессии админа; админ создаёт пользователей всех трёх ролей,
  валидация, вход под каждой ролью, отсутствие «Админки» у не-админа, удаление пользователя и запрет
  входа, мобильный 390×844 — всё зелёное.
- `feature-test.mjs` / `final-test.mjs` устарели (рассчитаны на пресеты и inline-важность) — при
  необходимости переписать под свои направления.
- `meta-check.mjs` и стресс-прогоны старой `ProjectMosaic` неактуальны — компонент не подключён к входу.

## Страница входа, производительность и доступ по сети

- **Заставка перед входом** (`LoginScreen` в `App.tsx`, стили в `login-page.css`): `.login-intro`
  (z-index 60, role=status): логотип `BrandMark` с пружинным появлением, заголовок «Витрина проектов»,
  подзаголовок и полоса загрузки `introBarFill` 1.25 c; затем `.is-leaving` (0.42 c) и удаление из DOM.
  Показывается при каждой загрузке/обновлении страницы (модульный флаг `introShownOnPage`, без
  `sessionStorage`: раньше флаг в sessionStorage скрывал заставку при повторных заходах — пользователь
  её не видел). Таймеры: 1400 c (playing) + 420 c (leaving). Повторно после выхода из системы в той
  же вкладке не проигрывается; после F5 — проигрывается снова. При `prefers-reduced-motion` заставка
  не пропускается: CSS оставляет только fade (`introOverlayIn`/`introOverlayOut`), без движения
  логотипа/полосы; фоновые пятна/плитки при этом ПРОДОЛЖАЮТ плавно двигаться (пользователь жаловался,
  что фон не двигается — не отключать ambient-анимации в reduced-motion).
- **Фон входа**: демо-мозаика и демо-счётчики (`topbar__meta`, футер-мотто) убраны с `LoginScreen`.
  Вместо них `.login-ambient`: 3 градиентных `.login-ambient__orb` + 5 `.login-ambient__tile`
  (позиции/поворот/задержки в CSS-переменных), CSS-анимации только `transform`/`opacity`
  (`ambientOrbBlue` 14s, `ambientOrbLime` 18s, `ambientOrbOrange` 15s; плитки 8.5–11s, подъём на 52px,
  поворот +13°, opacity 0.45→0.68 — движение реально заметно: за 1.5 c сдвиг > 8 px).
  `ProjectMosaic.tsx`, `mosaicLayout.ts`, `mosaic.css`, `geometry.ts` и демо-данные из
  `data/projects.ts` удалены из репозитория; `main.tsx` больше не импортирует `mosaic.css`.
  В `App.tsx` нет импортов `ProjectMosaic`, `CATEGORIES`, `PROJECTS` и демо-расчётов.
- Для коллег по LAN использовать `npm run lan` (build + `node server/index.mjs` на `0.0.0.0:4173`),
  не dev-сервер 5173: dev отдаёт много модулей и HMR, по сети тормозит. Адрес `http://<IP>:4173/`.
  Node-сервер раздаёт `dist/` и API с общей SQLite-базой.
- Тяжёлые эффекты убраны: `backdrop-filter` удалён из `.login-card`, `.app-header`,
  `.modal-backdrop` (фон сделан плотнее); `.login-page__grain` удалён; `livePulse` — только
  opacity/transform; все анимации без `filter`.
- `ProjectShowcase.tsx`: `useMemo` для группировки/раскладки по `[projects, directions, sort]`;
  веса больше не считаются в сортировке — сортировка по датам, размер только из `importance`.
- Тест `perf-test.mjs`: проверяет заставку (включая повтор после reload), отсутствие
  `.mosaic`/`.topbar__meta`, CSS-фон и реальное движение orbs/tiles, отсутствие backdrop-filter,
  reduced-motion (calm fade + статичный фон) и вход end-to-end.

## UI-нюансы (правки после отзывов)

- `Modal` принимает `className`; форма проекта — `.modal--project` + `.project-form` (компактные
  отступы, поля 42px, textarea 54px, убран нижний hint, короткий подзаголовок). Модалка проекта
  помещается целиком без прокрутки на 1440×900, 1366×768 (~722px) и 1536×864; у backdrop с
  проектной модалкой padding 10px (`:has(.modal--project)`). Не добавлять `overflow-y:auto` на
  `.modal__body` — обрежет поповер `DatePicker`.
- `PersonNameFields`: в `.person-name-row` у `.form-label` `min-height: 34px` и flex-wrap — поля
  Фамилия/Имя/Отчество выровнены по верху даже когда «Отчество необязательно» переносится на 2 строки;
  на ≤600px `min-height: 0` (одна колонка).
- Шапка: `.app-header__login` без `max-width`/ellipsis — ФИО видно полностью; `.app-header__role`
  скрывается на ≤1100px, роль и имя — на ≤900px, на ≤600px остаётся только кнопка-аватар 38px.

## База данных, безопасность и синхронизация

- `server/api.mjs`: `createApiMiddleware()` открывает SQLite (`node:sqlite`, `DatabaseSync`, WAL,
  `foreign_keys=ON`) и создаёт НОРМАЛИЗОВАННЫЕ таблицы: `projects` (version, completed, customer,
  owner_id...), `project_members(project_id,user_id,position)`, `tasks(id, project_id, parent_id,
position, ..., creator_id, version)`, `task_assignees(task_id,user_id,position)`, `directions`
  (version), `app_meta(key,value)` (ревизии `projects_revision`/`directions_revision`, маркер
  миграции), плюс auth-таблицы `users`, `sessions`, `login_attempts`; `app_state` остаётся только
  как источник для одноразовой миграции и очищается. `server/security.mjs` — scrypt-хеши,
  `timingSafeEqual`, случайный токен сессии (в БД sha256), HttpOnly/SameSite=Lax cookie
  `showcase_session`, валидация профилей/логинов/аватаров.
- Миграция при старте (`migrateLegacyAuth` + `migrateNormalizedData`): старые
  `credentials/admin-profile/users` → `users` с хешами; старые JSON `projects`/`directions` из
  `app_state` → нормализованные таблицы (DFS задач с `parent_id`), `version=1`, ревизии=1; после
  миграции ключи `app_state` удаляются.
- REST API: `/api/health`; `/api/auth/login|logout|me|change-password|profile`;
  `/api/accounts`; `/api/users*` (админ); `/api/bootstrap` (проекты+направления+revision),
  `/api/projects` GET/POST, `/api/projects/:id` PATCH/DELETE, `/api/projects/:id/complete|reopen`,
  `/api/projects/:id/tasks` POST, `/api/projects/:id/tasks/:taskId` PATCH/DELETE,
  `/api/directions` GET/POST, `/api/directions/:id` PATCH/DELETE, `/api/revision` GET (лёгкий
  polling), `/api/admin/backup` GET и `/api/admin/restore` POST (только админ). Старых `/api/state`
  и `/api/storage/:key` больше нет.
- **Бэкап/восстановление:** backup делает `VACUUM INTO` во временный файл и стримит `.sqlite`
  (`Content-Disposition: project-showcase-backup-YYYY-MM-DD.sqlite`); restore принимает сырое тело
  (`application/octet-stream`, лимит 128 МБ), проверяет `PRAGMA integrity_check = ok`, колонки
  таблиц `users/projects/project_members/tasks/task_assignees/directions/app_meta` и наличие
  `users.id='admin'`, затем `ATTACH DATABASE` и в транзакции (`PRAGMA defer_foreign_keys=ON`)
  заменяет данные, удаляет сессии кроме текущего `auth.tokenHash`, поднимает обе ревизии;
  невалидный файл → 400 без изменения базы. UI в `AdminPanel` («Данные и резервные копии»):
  `downloadDatabaseBackup()`/`restoreDatabaseBackup(file)` из `dataApi`, кнопка «Скачать резервную
  копию базы», `#admin-restore-file` + «Восстановить из копии» + ConfirmDialog; `App.handleRestoreBackup`
  заново грузит bootstrap/accounts/auth-me. JSON-экспорт проектов сохранён отдельной кнопкой.
- Оптимистичная блокировка: у проекта/направления есть `version`; все PATCH/POST/DELETE задач и
  проектов требуют `expectedVersion`, при несовпадении — `409` с `code: 'VERSION_CONFLICT'` и
  `currentProject`/`currentDirection`. Любая мутация проекта/задачи увеличивает версию проекта и
  `projects_revision`; мутация направления — `directions_revision`. Автозадачи «Перенос даты
  завершения» (просроченный проект/задача со сменой срока) и «Возврат проекта в работу» создаются
  на сервере в одной транзакции с изменением; удаление пользователя нормализованно чистит
  `project_members`/`task_assignees`/владельца. Права проверяются в каждом эндпоинте (админ всё;
  не-админ: свой проект, свои задачи/задачи проекта, участник может добавить задачу, владелец не
  меняется, reopen и directions PATCH/DELETE — админ). Same-origin `Origin` check, rate limit
  логина, security-заголовки в `server/index.mjs`.
- Клиент: `src/lib/dataApi.ts` — типизированный REST-клиент (`fetchBootstrap`, `fetchRevision`,
  `createProject/updateProject/completeProject/reopenProject/deleteProject`,
  `createTask/updateTask/deleteTask`, `createDirection/updateDirection/deleteDirection`),
  отслеживает `knownRevision` (кроме `fetchRevision`) и бросает `ApiError` (`status`, `code`,
  `currentProject/currentDirection`). `src/lib/sync.ts` — глобальный баннер-уведомление
  (`.db-banner`, info/error/offline, info скрывается через 5с). `src/lib/bootstrap.ts` загружает
  `/api/auth/me` → `/api/bootstrap` → `/api/accounts` до рендера и удаляет старые
  localStorage-ключи; `src/lib/persistence.ts` удалён, monkey-patch `Storage.prototype` и
  localStorage-кэш проектов/направлений больше НЕ используются.
- `App.tsx`: проекты/направления в state из bootstrap; опрос `/api/revision` каждые 7 с + по
  `focus`/`visibilitychange`; при отличии ревизии — `fetchBootstrap` и обновление state без
  перезагрузки (info-уведомление «Данные обновлены с сервера»); 401 → выход с сообщением «Сессия
  истекла». `Workspace` мутации async через `dataApi`: при `409` заменяет проект на
  `error.currentProject`, закрывает модалку и показывает уведомление; при успехе заменяет проект в
  state. `AdminPanel`/`ProjectFormModal` работают с async-направлениями; `ProjectRecord` и
  `DirectionRecord` содержат `version` (sanitize fallback 1).
- **Тесты в репозитории (этап «Тесты»):**
  - `tests/helpers/api-server.mjs` — поднимает `createApiMiddleware` на ephemeral-порту с временной
    SQLite-БД, helpers `request/login/createUser/createDirection`, даты.
  - `tests/server/auth.test.mjs` — вход/default-password flag, смена своего пароля (min 8),
    создание пользователя, сброс пароля админом + инвалидация сессий, rate limit 429.
  - `tests/server/projects.test.mjs` — права (владелец/админ/участник), `409 VERSION_CONFLICT`
    с `currentProject`, задачи и каскадное удаление, автозадачи переноса срока, complete/reopen,
    очистка при удалении пользователя.
  - `tests/server/backup.test.mjs` — admin-only backup, SQLite-заголовок, restore, инвалидация
    чужих сессий, сохранение сессии админа, 400 на мусорный файл.
  - `tests/e2e/helpers.mjs` + `tests/e2e/app.test.mjs` — Playwright-core на системном
    Chrome/Chromium (`CHROME_PATH` переопределяет путь; на Linux `--no-sandbox`), сами поднимают
    `server/index.mjs` на временной БД и свободном порту: сценарий 1 — вход, предупреждение о
    пароле `admin`, создание пользователя/проекта/задачи, завершение/возврат проекта, смена своего
    пароля; сценарий 2 — focus-синхронизация, 409-конфликт с баннером, скачивание/восстановление
    `.sqlite`-бэкапа через UI.
  - `package.json`: `test` = `node --test "tests/server/*.test.mjs"` + smoke + migration;
    `test:server`, `test:e2e`; devDependency `playwright-core`. CI workflow добавлен шаг
    `npm run test:e2e` после `npm test` (нужен собранный `dist/`).
  - CSP в `server/index.mjs` исправлен: `font-src 'self' data:` (Vite инлайнит часть шрифтов
    в data: URL; иначе E2E ловит CSP-ошибки в консоли).
- **Чистка легаси:** удалены `ProjectMosaic.tsx`, `mosaicLayout.ts`, `geometry.ts`, `mosaic.css`
  (и импорт в `main.tsx`), демо-данные и старые формулы из `data/projects.ts`; из клиентских
  `projectsStore.ts`/`directionsStore.ts` удалены неиспользуемые localStorage load/save,
  sanitize/migrate/reconcile и tree-mutation helpers; из `server/api.mjs` удалены мёртвые
  `authorizeProjectsChange`/`authorizeDirectionsChange`/`flattenTasks`/`projectMetadataSignature`;
  из `auth.ts` удалена неиспользуемая `DEFAULT_ADMIN_PASSWORD`.
- Внешние тестовые сценарии в temp `visual-check` (`auth-security-test.mjs`,
  `sync-conflict-test.mjs`, `password-backup-test.mjs`, `quick-status-auth.mjs`) остаются как
  ручные проверки, но основные сценарии теперь дублируются в `tests/`.
- Старые внешние Playwright-сценарии с сидом localStorage и старым `/api/state` неактуальны.

## Грабли

- `backdrop-filter` убран из основных поверхностей ради производительности; если где-то понадобится
  снова — сначала `-webkit-backdrop-filter`, потом `backdrop-filter` (иначе Vite 8 минифицирует
  unprefixed-вариант и размытие в Chrome пропадает), и не вешать его над анимированным фоном.
- Фокус после асинхронной ошибки входа — через `requestAnimationFrame` (input ещё disabled).
- `getByRole('dialog')` при открытом календаре вернёт 2 элемента (модалка + поповер) — в тестах
  использовать `.modal` или `.date-picker__popover`; кнопки создания направления искать внутри
  `.direction-creator` / `.direction-create`.
- Vite 8 держит lock dev-сервера: если порт 5173 занят старым процессом, он может отдавать устаревшие
  модули (watcher не подхватил правки) — убить listener на 5173 (`Get-NetTCPConnection`) и перезапустить.
- В fullPage-скриншотах Playwright sticky-шапка может попадать в середину страницы — это артефакт съёмки.

## Линтер, форматтер, CI/CD и эксплуатация

- **Biome 2.6** (`biome.json`) линтит и форматирует `src/**/*.{ts,tsx}`, `server/**/*.{mjs,mts}`,
  `scripts/**/*.mjs`, `tests/**/*.mjs`, `vite.config.ts`. Правила: `preset: recommended`,
  отключены `style/noNonNullAssertion`, `suspicious/noExplicitAny`, `correctness/useExhaustiveDependencies`,
  `a11y/useSemanticElements`, `a11y/noStaticElementInteractions` (кастомные ARIA-контролы и backdrop).
  Организация импортов включена. **Prettier 3** (`singleQuote`, `trailingComma: all`, `printWidth: 100`)
  форматирует `**/*.{css,md,yml,yaml,html}`; `.prettierignore` исключает код/тесты/локальные файлы.
  Скрипты: `lint` (`biome lint .`), `format` (`biome format --write . && prettier --write ...`),
  `format:check`; CI (`build-test`) запускает `lint`, `format:check`, `build`, `npm test`,
  `npm run test:e2e`.
- **Dependabot** (`.github/dependabot.yml`): еженедельные PR для `npm` (группы production/development),
  `github-actions` и `docker`, лимит 5 PR.
- **Docker/HTTPS:** `Dockerfile` runtime копирует `scripts/backup-db.mjs`, создаёт `/data` и
  `/backups` (owned node), `VOLUME ["/data","/backups"]`. Важно: `.dockerignore` НЕ должен исключать
  `scripts/` — иначе `COPY scripts/backup-db.mjs` падает (`failed to compute cache key ... not found`).
  Docker job в CI запускается и на PR (сборка без push), поэтому ошибки контекста/Dockerfile видны до
  merge; `push` только вне PR. `docker-compose.yml` (`name: project-showcase`,
  важно из-за кириллического пути проекта — иначе compose ругается на пустое имя): сервисы
  `showcase` (порт `0.0.0.0:${SHOWCASE_PORT:-4173}` для LAN/Caddy, healthcheck `/api/health`),
  `caddy` (`caddy:2-alpine`, порты 80/443, `Caddyfile`, `APP_DOMAIN`/`ACME_EMAIL`, volumes
  caddy-data/caddy-config, HSTS), `backup` (тот же образ, `sh -c` цикл: `backup-db.mjs` каждые
  `BACKUP_INTERVAL_SECONDS`, healthcheck отключён, volumes showcase-data/showcase-backups). У всех
  сервисов logging `json-file` с ротацией (`max-size: 10m`, `max-file: '3'`).
  `Caddyfile`: reverse_proxy `showcase:4173`, encode zstd/gzip, HSTS, `-Server`.
  `.env.example` (`APP_DOMAIN`, `ACME_EMAIL`, `SHOWCASE_PORT`, `BACKUP_*`), `.env` в gitignore.
- **Автобэкапы:** `scripts/backup-db.mjs` (`npm run backup`) открывает SQLite, `PRAGMA busy_timeout=5000`,
  `VACUUM INTO backup-<ISO>.sqlite`, chmod 600, удаляет копии старше `BACKUP_RETENTION_DAYS` (30).
  В Docker работает сервис `backup` (volume `showcase-backups`); ручной запуск на хосте пишет в
  `data/backups`. Восстановление — через админку (загрузка `.sqlite`) или заменой файла БД.
- **Мониторинг:** healthcheck в Dockerfile/compose; `scripts/check-health.mjs` (`npm run healthcheck`,
  `HEALTHCHECK_URL`, таймаут 5с, ненулевой exit code при ошибке); ошибки API `5xx` логируются в
  `server/api.mjs` `console.error('[api] ...')`; deploy-host делает healthcheck через
  `docker compose exec -T showcase node -e fetch(...)`. Для внешнего мониторинга — Uptime Kuma/
  Healthchecks.io на `https://<APP_DOMAIN>/api/health`.
- **Автодеплой и автозапуск:** `.github/workflows/ci-cd.yml` deploy job (при `DEPLOY_ENABLED=true`)
  загружает по scp `docker-compose.yml`, `Caddyfile`, `scripts/deploy-host.sh`, `backup-db.mjs`,
  `check-health.mjs`, логинится в GHCR и запускает `bash scripts/deploy-host.sh`; опционально
  проверяет `vars.DEPLOY_HEALTH_URL`. `scripts/deploy-host.sh`: `docker compose pull` (при ошибке —
  предупреждение и локальные образы), `docker compose up -d --remove-orphans`, ожидание healthcheck
  до 60с. `deploy/project-showcase.service` (systemd, `Type=oneshot`, `RemainAfterExit=yes`,
  `EnvironmentFile=.env`, `ExecStop=/usr/bin/env docker compose down`) при загрузке сервера
  запускает `deploy-host.sh` **автоматически**; для приватного GHCR под root нужен
  `sudo docker login ghcr.io` или `GHCR_USER`/`GHCR_TOKEN` в `.env` (deploy-host логинится сам,
  если они заданы; при неудачном pull поднимается локальный образ);
  `deploy/install-host.sh` (запуск от root, проверяет `docker`/`docker compose`/`systemctl`) копирует
  compose/Caddy/скрипты в `/opt/project-showcase`, создаёт `.env` из примера (можно передать
  `APP_DOMAIN`/`ACME_EMAIL` env-переменными), подставляет путь в unit, `systemctl enable/restart`.
  Скрипты проверены `bash -n` через Git Bash. На сервере один раз выполнить
  `sudo bash deploy/install-host.sh` и заполнить `.env`. Для Windows-хоста есть
  `deploy/windows/install-autostart.ps1` (PowerShell от админа): собирает `dist`, регистрирует
  задачу планировщика `ProjectShowcase` при запуске Windows (SYSTEM, перезапуск при сбое),
  открывает TCP 4173 в брандмауэре, запускает `start-showcase.ps1` (цикл `node server/index.mjs`,
  лог `data/logs/server.log`).
- **Грабли форматирования:** Biome `complexity/useMathMinMax` предлагает заменить
  `dateA < dateB ? dateA : dateB` на `Math.max`, но ISO-даты — строки (`Math.max` даёт `NaN`);
  в `server/api.mjs` (`sanitizeTaskServer`, `makeRescheduleTask`) оставлены тернарники с
  `// biome-ignore lint/complexity/useMathMinMax: ISO date strings compare lexicographically`.
  Не применять unsafe-fix Biome к строкам дат.

## Подготовка к GitHub

- `README.md` переписан под GitHub: возможности, стек, быстрый старт, скрипты, БД/API, структура,
  формулы, ограничения безопасности; скриншоты `docs/preview-board.png`, `docs/preview-project.png`,
  референс мозаики перенесён в `docs/design-reference.jpeg`.
- Добавлены `.nvmrc` (24), `engines.node >= 24` и скрипт `start` в `package.json`,
  `.github/workflows/ci.yml` (`npm ci` + `npm run build` на Node 24).
- `.gitignore` расширен: `/data/` (**только корневая** — `src/data/projects.ts` должен быть в git!),
  `*.sqlite*`, `dist/`, `node_modules/`, `.env*`, логи, IDE/OS-файлы. Рабочую БД
  `data/showcase.sqlite` не коммитить; локальные `.env` не нужны (только `SHOWCASE_DB_PATH`).
- Лицензия: MIT (`LICENSE`, поле `license` в `package.json`), раздел «Лицензия» в README.
- CI/CD: `.github/workflows/ci-cd.yml` (вместо `ci.yml`): `build-test` (npm ci, build, smoke),
  `docker` (Dockerfile → GHCR `ghcr.io/<owner>/projectshowcase:latest/sha/tag` на push main/теги),
  `deploy` (SSH, `docker compose pull/up`, включается variable `DEPLOY_ENABLED=true`, секреты
  `DEPLOY_HOST/USER/SSH_KEY`, опц. `DEPLOY_PORT/PATH`). `scripts/smoke-test.mjs` (`npm test`) —
  проверка статики/API/SQLite без Playwright; `Dockerfile`, `.dockerignore`, `docker-compose.yml`
  (volume `showcase-data` → `/data`).

## Роли, аудит, уведомления и алертинг

- **Документация матрицы:** `docs/roles-and-permissions.md` (отдельный файл с таблицей, уточнениями
  и местами изменения; ссылка из README и упоминание в админке).
- **Матрица ролей** (`ROLE_CAPABILITIES` в `server/api.mjs`, `src/lib/permissions.ts`): `admin` —
  всё; `developer` — создаёт направления и проекты, удаляет свои проекты и задачи; `engineer` —
  создаёт проекты, не удаляет проекты и не создаёт направления; `shift` — не создаёт проекты и
  направления, не удаляет задачи; все роли (включая сменного) могут добавлять задачи как участники
  проекта и редактировать/завершать задачи, если они владелец проекта, создатель, исполнитель или
  администратор. UI скрывает кнопки по тем же правилам (`capabilities` в `Workspace`/`ProjectDetail`/
  `TaskTree`/`ProjectFormModal`), сервер возвращает `403` при обходе. Задачи удаляют только
  администратор, владелец проекта или создатель (и роль не `shift`).
- **Email пользователя:** колонка `users.email` (миграция `ALTER TABLE` при старте), необязательное
  поле в профиле/админке (`ProfileModal`, `UserEditModal`, `AdminPanel`), валидация в
  `normalizeEmail`/`validateEmail` (`server/security.mjs` и `src/lib/auth.ts`). В `auth.ts` также
  восстановлены русские подписи ролей и сообщения (файл ранее содержал `???`).
- **Аудит:** таблица `audit_log` (id, created_at, actor__, action, entity__, summary, details JSON,
  ip), лимит 10000 записей (`trimAudit`). `writeAudit(req, ...)` вызывается в логине (успех,
  неудача, блокировка rate limit), логауте, смене пароля/профиля, CRUD пользователей, проектов,
  задач, направлений, скачивании/восстановлении бэкапа. `GET /api/audit?limit=&offset=&action=&q=`
  только администратор; UI — секция «Журнал аудита» в `AdminPanel` (поиск, фильтр действия,
  «Показать ещё»). При restore `audit_log` не затирается, запись `backup.restored` добавляется после.
- **Уведомления:** таблица `notifications` (id, user_id, type, title, message, project_id, task_id,
  actor_id, created_at, read_at) + `email_outbox` (очередь писем). `createNotifications(...)`
  исключает автора действия, пишет in-app записи, бампает `notifications_revision` (входит в
  `/api/revision` и `/api/bootstrap` `notifications`), а при настроенном SMTP и наличии email
  кладёт письмо в outbox. События: создание пользователя (welcome), проект создан/изменён
  (новые участники/владелец)/завершён/возвращён/удалён, задача создана/назначена/изменена
  (завершение/срок)/удалена, сброс пароля/смена роли админом. API: `GET /api/notifications`,
  `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`. UI: `NotificationsMenu`
  (колокольчик с бейджем в `AppHeader`, «Прочитать все», клик открывает проект через
  `focusProjectId` в `Workspace`). Polling в `App` обновляет уведомления при изменении ревизии.
- **Почта/алертинг:** `server/mailer.mjs` — SMTP-клиент без зависимостей (`net`/`tls`, EHLO,
  STARTTLS, AUTH PLAIN/LOGIN, UTF-8 base64, несколько получателей); `server/alerting.mjs` —
  `sendAlert`, состояние/кулдаун. Переменные: `SMTP_HOST/PORT/SECURE/USER/PASS/FROM`,
  `SMTP_TLS_REJECT_UNAUTHORIZED`, `SMTP_TIMEOUT_MS`, `ALERT_EMAIL_TO`, `ALERT_COOLDOWN_SECONDS`,
  `ALERT_STATE_FILE`, `APP_URL`. `scripts/check-health.mjs` проверяет `/api/health`, шлёт алерт при
  падении и письмо о восстановлении (кулдаун), `scripts/backup-db.mjs` шлёт алерт при ошибке.
  `/api/health` проверяет `SELECT 1` и возвращает `uptimeSeconds`. В `docker-compose.yml` добавлен
  сервис `monitor` (цикл `check-health.mjs`), SMTP-переменные проброшены в `showcase`, `backup`,
  `monitor`; `Dockerfile` копирует `scripts/check-health.mjs` (и `server/` с mailer/alerting).
  Outbox-воркер в API чистит очередь каждые 10с (`EMAIL_OUTBOX_MAX_ATTEMPTS=5`), таймер `.unref()`.
- **Монитор/бэкапы/прокси/диагностика (итерация 2):**
  - `docker-compose.yml`: `monitor` хранит состояние алертов в volume `showcase-monitor`
    (`ALERT_STATE_FILE=/state/alert-state.json`), видит бэкапы read-only (`showcase-backups:/backups:ro`),
    перед циклом `sleep 5`, затем `check-health.mjs` и `check-backup-age.mjs`; `Dockerfile` создаёт
    `/state` (node) и копирует `check-backup-age.mjs`. `scripts/check-backup-age.mjs`
    (`npm run check-backup-age`) ищет свежий `backup-*.sqlite` в `BACKUP_DIR`/`SHOWCASE_BACKUP_DIR`
    и шлёт алерт при отсутствии или возрасте > `BACKUP_MAX_AGE_HOURS` (36), с кулдауном и письмом
    о восстановлении; ключ состояния `backup-age:<dir>`.
  - **Очистка истории:** `cleanupHistory()` в `server/api.mjs` вызывается при старте и раз в
    `HISTORY_CLEANUP_INTERVAL_MS` (по умолчанию 6 ч): удаляет истёкшие `sessions` и `login_attempts`,
    осиротевшие `notifications`, уведомления старше `NOTIFICATION_RETENTION_DAYS` (90), отправленные
    и окончательно неудачные (`attempts >= 5`) `email_outbox` старше `EMAIL_OUTBOX_RETENTION_DAYS`
    (30), `audit_log` старше `AUDIT_RETENTION_DAYS` (365; 0 — не удалять по возрасту, лимит 10000
    остаётся). Экспортируется `middleware.cleanupHistory` для тестов; таймер `.unref()`, чистится в
    `middleware.close()`.
  - **TRUST_PROXY:** `parseTrustProxyConfig(process.env.TRUST_PROXY)`: пусто/false — не доверять
    `X-Forwarded-*`; `true/1/yes/all/*` — доверять; иначе список IP/CIDR через запятую (IPv4 CIDR и
    точные IPv6). `clientIp(req, proxyConfig)` берёт первый валидный IP из `X-Forwarded-For` только
    от доверенного прокси (нормализует `::ffff:`), `isSecureRequest(req, proxyConfig)` учитывает
    `X-Forwarded-Proto: https` только от доверенного прокси. В compose `showcase`:
    `TRUST_PROXY=${TRUST_PROXY:-true}`; порт приложения публикуется на `0.0.0.0` (LAN/Caddy),
    поэтому при прямом доступе из недоверенной сети лучше задать конкретный CIDR Caddy или закрыть
    порт файрволом; для standalone за локальным прокси — `127.0.0.1,::1`. В `.env.example` описано.
  - **Диагностика почты:** admin-only API `GET /api/admin/mail/status` (конфиг SMTP без пароля,
    `alertRecipients`, `outbox` counts + последние 15 писем со статусами sent/pending/failed,
    `lastError`, `attempts`), `POST /api/admin/mail/test` (`{to}`, по умолчанию email админа или
    первый `ALERT_EMAIL_TO`; прямая отправка `sendMail`, ошибка → 502, аудит `mail.test_sent`/
    `mail.test_failed`), `POST /api/admin/mail/retry` (сброс `attempts=0/last_error=''` у
    неотправленных, фоновый запуск `processEmailOutbox`, аудит `mail.outbox_retried`). UI в
    `AdminPanel` — секция «Диагностика почты» (`mail-facts`, `mail-outbox-list`, тестовая отправка,
    «Повторить очередь»). В `dataApi.ts` — `fetchMailStatus`, `sendTestMail`, `retryMailOutbox` и
    подписи действий аудита `mail.*`.
- **Итерация 3 (первые 5 улучшений):**
  - **SMTP TLS:** `getMailConfig` читает `SMTP_REQUIRE_TLS` (по умолчанию `true`); `sendMail`
    после EHLO/STARTTLS проверяет `encrypted` и при `requireTls && !encrypted` бросает ошибку до
    `AUTH`/`MAIL FROM`. В compose/`.env.example` проброшен `SMTP_REQUIRE_TLS`; в тестах plaintext
    фейкового SMTP включается только с `SMTP_REQUIRE_TLS=false`.
  - **Приватность:** `/api/health` больше не отдаёт `path` к БД; `publicAccount(user, { includeEmail })`
    отдаёт email только для login/me/profile/self в `/api/accounts`, `/api/users` (админ) — как раньше
    с email.
  - **Бэкапы:** `backup-db.mjs` после `VACUUM INTO` проверяет копию `PRAGMA integrity_check`
    (readOnly), при `BACKUP_OFFSITE_DIR` (отличном от основного каталога) копирует туда файл с
    chmod 600 и той же ротацией; ошибка проверки/копирования → алерт и exit 1.
    `check-backup-age.mjs` проверяет свежесть, `integrity_check`, наличие таблиц (`users`,
    `projects`, `project_members`, `tasks`, `task_assignees`, `directions`, `app_meta`) и админа;
    повреждённая копия даёт сообщение «повреждена или несовместима».
  - **Очередь писем с backoff:** в `email_outbox` добавлена колонка `next_attempt_at` (миграция
    `ALTER TABLE`); `listPendingOutbox` учитывает `next_attempt_at <= now`; `markOutboxFailed`
    ставит `next_attempt_at` по `EMAIL_RETRY_BACKOFF_SECONDS` (по умолчанию `60,300,900,3600`),
    после 5-й попытки — пусто (failed). При окончательном провале `notifyAdminsAboutOutboxFailure`
    создаёт in-app уведомление админам (`Письмо не отправлено`), пишет аудит
    `mail.outbox_failed` (с `actorLogin='system'`, `writeAudit` допускает `req=null`) и запускает
    `sendAlert` (best-effort). `resetOutboxAttempts` сбрасывает и `next_attempt_at`;
    `getMailDiagnostics` отдаёт `nextAttemptAt` и `requireTls`; `middleware.processEmailOutbox =
processEmailOutbox` для тестов.
  - **Тесты:** `tests/server/ops.test.mjs` расширен проверками health без path, email-приватности
    `/api/accounts`, `check-backup-age` (fresh/stale/missing/corrupt), `backup-db.mjs` (integrity +
    offsite), backoff + алерт после 5 попыток; `tests/server/mailer.test.mjs` — отказ plaintext при
    `SMTP_REQUIRE_TLS` по умолчанию. Всего 19 серверных тестов + 3 E2E.
- **Итерация 4 (оставшиеся рекомендованные пункты):**
  - **Rate limit:** к лимиту 5 попыток на IP+логин добавлен общий лимит `MAX_LOGIN_IP_ATTEMPTS = 25`
    неудачных попыток за 10 мин на IP (ключ `ip-limit|<ip>`, отдельный от ключа `ip|login`);
    `checkLoginRateLimit` проверяет оба, `registerFailedLogin` инкрементит оба, успешный вход чистит
    только ключ логина; сообщение при IP-лимите содержит «с этого IP».
  - **Node/CI:** `Dockerfile` возвращён на `node:24-bookworm-slim` (совпадает с CI, `.nvmrc`,
    `engines`). В `ci-cd.yml` добавлена job `container-smoke` (после `build-test`): `caddy validate`
    Caddyfile, `docker compose config --quiet`, `docker build`, запуск контейнера, проверка
    `/api/health` (`ok:true`, нет `path`), логина admin/admin и `/api/bootstrap`; job `docker` теперь
    `needs: [build-test, container-smoke]`, deploy зависит от docker.
  - **Деплой:** `scripts/send-alert.mjs` (CLI-обёртка `sendAlert`, вызывается в образе через
    `docker compose run --rm --no-deps --entrypoint node backup scripts/send-alert.mjs`). `scripts/deploy-host.sh`
    перед обновлением делает pre-deploy бэкап (`docker compose run ... backup scripts/backup-db.mjs`,
    можно пропустить `DEPLOY_SKIP_BACKUP=true`; ошибка бэкапа останавливает деплой и шлёт алерт),
    запоминает `IMAGE_REF` и `PREV_IMAGE_ID` контейнера showcase; при ошибке `docker compose pull`
    шлёт алерт и продолжает на локальных образах; при неудачном `up`/healthcheck перетегирует
    предыдущий image ID в `IMAGE_REF`, пересоздаёт стек и снова проверяет health (алерты о откате/
    провале отката). `install-host.sh` и deploy-workflow копируют/загружают
    `check-backup-age.mjs` и `send-alert.mjs`.
  - **Уведомления:** таблицы `notification_preferences` (`in_app`, `email`, `muted_types`) и
    `notification_dedupe` (`user_id`, `dedupe_key`, `created_at`; чистка в `cleanupHistory` >30 дней).
    `createNotifications` принимает `dedupeKey`, уважает prefs (muted types, inApp/email отдельно;
    алерты `alert` всегда in-app) и возвращает число созданных in-app. API:
    `GET /api/notifications?limit=&offset=` (теперь с `total`), `DELETE /api/notifications/:id`,
    `POST /api/notifications/clear-read`, `GET|PATCH /api/notifications/preferences` (аудит
    `notification.preferences_updated`). `generateDeadlineReminders()` запускается при старте и раз
    в `REMINDER_INTERVAL_MS` (по умолчанию час; `middleware.generateDeadlineReminders` для тестов):
    задачи/проекты со сроком сегодня, завтра или просроченные → уведомления `reminder` с dedupe
    ключами (`task-due:<id>:<endDate>`, `task-overdue:<id>:<today>`, аналогично проектам);
    получатели — исполнители задачи (fallback создатель задачи, затем автор проекта) / только автор
    проекта (участники проекта напоминаний не получают; см. итерацию 14).
    Bootstrap отдаёт `notificationsTotal`; UI `NotificationsMenu` — фильтр «Только непрочитанные»,
    удаление, «Очистить прочитанные», «Показать ещё», настройки in-app/email/категорий;
    `App` показывает число непрочитанных в `document.title` (`(N) Витрина проектов`).
  - **Аудит:** `buildAuditFilter(url)` поддерживает `action`, `q`, `actor` (LIKE по логину/ФИО),
    `from`/`to` (ISO date или timestamp; date-only expands до начала/конца UTC-дня). Новый
    `GET /api/audit/export?format=csv|json` (admin-only, attachment, CSV с BOM, аудит
    `audit.exported`). Middleware в catch для `400`/`403` пишет `validation.error`/
    `security.access_denied` (actor из cookie, method/path/status/error в details); не маскирует
    исходную ошибку. UI админки: фильтры автор/период, кнопки экспорта CSV/JSON, раскрытие
    `entry.details` (`.audit-row__details-toggle`/`.audit-row__details`). В `dataApi.ts` —
    `downloadAuditExport`, `AuditFilterParams`, подписи новых действий.
  - **Тесты:** новый `tests/server/notifications-audit.test.mjs` (prefs/удаление/clear-read/
    пагинация, напоминания и дедупликация, общий IP-лимит, аудит 403/400/фильтры/CSV/JSON);
    `tests/e2e/features.test.mjs` дополнен проверками title фильтра/настроек уведомлений, фильтров
    и деталей аудита. Всего 23 серверных теста + 3 E2E. CI Run проверяет container-smoke/Caddy.
- **Тесты:** `tests/server/roles-audit-notifications.test.mjs` (матрица ролей, аудит/фильтры,
  уведомления/прочтение/ревизии), `tests/server/mailer.test.mjs` (фейковый SMTP, AUTH PLAIN, UTF-8),
  `tests/server/ops.test.mjs` (очистка истории, `check-backup-age.mjs`, `TRUST_PROXY` и forwarded
  IP/протокол, диагностика почты и тестовая отправка), `tests/e2e/features.test.mjs` (колокольчик,
  переход к проекту, журнал аудита, матрица ролей, панель диагностики почты). `tests/helpers/api-server.mjs`
  возвращает `middleware`/`db` для тестов; `tests/helpers/fake-smtp.mjs` — общий фейковый SMTP.

- **Итерация 5 (первые 4 предложенных пункта):**
  - **Windows-контур:** добавлены `deploy/windows/load-env.ps1` (читает `.env`), `run-backup.ps1`
    (ежедневный `backup-db.mjs` + лог `data/logs/backup.log`), `run-healthcheck.ps1`
    (`check-health.mjs` + `check-backup-age.mjs`, лог `data/logs/health.log`). `install-autostart.ps1`
    регистрирует три задачи: `ProjectShowcase` (при старте), `ProjectShowcaseBackup` (ежедневно
    03:00) и `ProjectShowcaseHealthCheck` (каждые 5 минут); скрипты сохранены в UTF-8 с BOM,
    проверены парсером PowerShell; `run-backup.ps1` проверен на временной БД.
  - **Стабилизация E2E:** в `tests/e2e/app.test.mjs` добавлены явные ожидания обновления заказчика
    после сохранения pageA и появления заказчика A после конфликта pageB; опция Node `retry` в
    `node --test` не работает, поэтому введён `runWithRetry` (`tests/e2e/helpers.mjs`, 2 попытки с
    пересозданием server/browser) для всех E2E-тестов на случай редкого флейка CI (наблюдался в
    Run #33 и #38: тест конфликта падал на `.project-hero__customer`, после перезапуска проходил).
  - **Единый источник ролей:** `shared/role-matrix.json` (roles/labels, capabilities, matrix, notes)
    читается сервером через `server/roles.mjs` (capabilities/`ROLE_LABELS` в `api.mjs`, новый
    `GET /api/roles`), клиентом через `src/lib/roleMatrix.ts`/`src/lib/permissions.ts` (таблица в
    `AdminPanel` генерируется из JSON), документация — `scripts/generate-roles-doc.mjs`
    (`npm run roles:doc`, `roles:doc:check` в `npm test`); `tsconfig` включает `resolveJsonModule`,
    Dockerfile копирует `shared/` в build/runtime.
  - **Рефакторинг `server/api.mjs`:** из ~3600 строк вынесены `server/http.mjs` (httpError,
    sendJson, readBody/readJsonBody, proxy/client IP, isSecureRequest, assertSameOrigin),
    `server/validation.mjs` (sanitize/validator helpers), `server/database.mjs` (openDatabase,
    миграции, schema, resolveDbPath), `server/serializers.mjs` (publicAccount/publicUser/
    sessionPayload/isDefaultAdminPassword), `server/audit.mjs` (фильтры/CSV/map), `server/notifications.mjs`
    (mapNotificationRow, backoff parser, типы), `server/roles.mjs`. В `api.mjs` осталось ~2600 строк
    (createApiMiddleware и маршруты), все 23 серверных + 3 E2E зелёные.

- **Итерация 6 (наблюдаемость, почта/уведомления, качество CI, продуктовые фильтры, E2E):**
  - **Наблюдаемость:** `ACCESS_LOG` в `api.mjs` — JSON access-логи по `res.finish` (method/path/status/durationMs/ip); `server/index.mjs` включает `ACCESS_LOG=true` по умолчанию, compose пробрасывает `ACCESS_LOG`/`ERROR_ALERT_COOLDOWN_SECONDS`. `GET /api/admin/metrics` (admin-only) отдаёт uptime, память, размер БД/WAL, diskFreeBytes, счётчики сущностей, HTTP requests/4xx/5xx/lastError; 5xx пишут in-app уведомление админу, аудит `server.error`, письмо-алерт с кулдауном. `scripts/check-system.mjs` (`npm run check-system`) проверяет размер БД (`DB_MAX_SIZE_MB`) и свободное место (`DISK_MIN_FREE_MB`, `DISK_PATH`) с алертом/восстановлением; включён в monitor и Windows health-check. В compose у `backup` и `monitor` добавлены healthcheck по heartbeat-файлам, `monitor` монтирует `showcase-data:/data:ro`, `Dockerfile` копирует `check-system.mjs`.
  - **Почта/уведомления:** `server/emailTemplates.mjs` — HTML-шаблоны уведомлений и дайджеста; `mailer.mjs` поддерживает `html` и формирует `multipart/alternative`. В `email_outbox` добавлена колонка `html`; `email_digest_queue` + предпочтение `digest` в `notification_preferences` (миграции `ALTER TABLE`). `processEmailDigests()` раз в `EMAIL_DIGEST_INTERVAL_MS` собирает накопленные уведомления пользователя в одно письмо «Дайджест уведомлений (N)» и ставит в outbox; expose `middleware.processEmailDigests`; очистка старых digest-записей в `cleanupHistory`, очистка при restore. UI: чекбокс «Собирать письма в дайджест», в диагностике почты счётчик `digestQueued`.
  - **Качество/безопасность CI:** шаг `npm audit --audit-level=high` в `build-test`; workflow `.github/workflows/codeql.yml` (JS/TS) и `.github/workflows/dependency-review.yml` (PR, fail-on-severity high). `npm test` теперь включает unit-тесты `tests/unit/projectsStore.test.mjs` (Node 24 импортирует TS напрямую; `projectsStore.ts` импортирует `../data/projects.ts`) и `roles:doc:check`. E2E `tests/e2e/layout.test.mjs` — layout-регрессия (нет горизонтального скролла на 1366×768 и 390×844, модалка проекта помещается в 768 px, мобильные фильтры/empty state); во всех E2E используется реальный `runWithRetry(..., 2)` (Node-опция `retry` игнорируется), добавлены явные ожидания в тесте конфликта; всего 28 серверных + 3 unit + 4 E2E.
  - **Продуктовые фильтры:** в `projectsStore.ts` добавлены `filterProjects` (query по названию/описанию/заказчику, направление, статус, исполнитель задач с учётом подзадач) и `filterTaskTree` (query/status/assignee с сохранением контекста родителей). В `Workspace` — панель `.board-filters` (`#board-search`, `#board-direction`, `#board-status`, `#board-assignee`, сброс, empty-state с кнопкой сброса); в `ProjectDetail` — `.task-filters` (`#task-search`, `#task-status-filter`, `#task-assignee-filter`, счётчик, сброс при смене проекта).
  - **Тесты:** 27 серверных тестов + 3 unit + 4 E2E; добавлены проверки `check-system`, `check-health` (алерт/кулдаун/восстановление через фейковый SMTP), метрик/access-логов, HTML-письма, дайджеста.

- **Исправление загрузки аватара:** `fileToAvatarDataUrl` читает файл через `FileReader.readAsDataURL`
  (а не `URL.createObjectURL(blob:)`), поэтому не блокируется CSP standalone-сервера
  (`img-src 'self' data: blob:`). Тип файла при пустом `file.type` определяется по расширению;
  E2E `layout.test.mjs` проверяет загрузку PNG в профиль. Также влит пользовательский коммит
  `30a29b5` (порт showcase открыт на `0.0.0.0` для LAN; см. предупреждение о `TRUST_PROXY`).
- **Итерация 22 (masonry-укладка блоков направлений):**
  - Проблема: на широком экране блок «Маркировка» из 6 проектов занимал несколько рядов, а под
    короткими блоками (1–2 проекта) оставались огромные пустые области до следующего ряда grid.
  - `ProjectShowcase.tsx`: `containerRef` + `ResizeObserver` считают число колонок
    `floor((width + 16) / (520 + 16))` (≤720 px — 1); `groupElementsRef` измеряют `offsetHeight`
    каждой `.showcase-group` (не `getBoundingClientRect`, чтобы не ловить scale анимации входа);
    `useLayoutEffect` раскладывает блоки в самую короткую колонку и задаёт inline
    `gridColumn`/`gridRow: start / span height`; при изменении размеров/контента пересчёт.
  - CSS `.showcase-groups`: `grid-template-columns: repeat(var(--showcase-columns, 1), minmax(0,1fr))`,
    `grid-auto-rows: 1px`, `row-gap: 0`, `column-gap: 16px`; на ≤720 px
    `.showcase-group { grid-column: 1 / -1 !important; grid-row: auto !important; }`.
- **Итерация 21 (компактная динамическая раскладка витрины):**
  - `layoutGroupTiles` в `ProjectShowcase.tsx` больше не делает ряды двухрядными при важности ≥ 6:
    все плитки `grid-row: span 1`, ширина по важности сохранена (5..7 из 12 в паре, 12 одиночная).
  - CSS `.showcase-group__tiles`: `grid-auto-rows: minmax(168px, auto)` вместо фиксированных 180px;
    высота ряда зависит от содержимого (описания/тегов), пустые «гигантские» карточки ушли.
  - Удалён класс/правило `.showcase-tile--tall` (3 строки названия); `.showcase-tile--narrow` остался.
  - Визуальный эталон `board` обновлён (`UPDATE_VISUAL_BASELINES=1`).
- **Итерация 20 (системная задача возврата проекта):**
  - Миграция 9 `locked_reopen_tasks`: `tasks.locked INTEGER NOT NULL DEFAULT 0`; существующие
    задачи «Возврат проекта в работу» помечаются `locked = 1`, `completed = 1`.
  - `reopenTask` в `server/routes/projects.mjs` создаётся `completed: true`, `locked: true`
    (уведомление «Вам назначена задача» по ней удалено); `insertTaskRow`/`updateProjectRecord`/
    `updateTaskRecord` пишут `completed` и `locked` из auto-задачи; `TaskRecord.locked`.
  - Сервер: PATCH/DELETE заблокированной задачи → 400; bulk игнорирует locked и при пустом
    результате → 400; POST задачи всегда `locked: false`; restore переносит колонку `locked`
    (для старых копий — default 0) и нормализует задачи с заголовком возврата.
  - UI `TaskTree`: `canToggle = !task.locked && …`; скрыты чекбокс выбора, завершение/возобновление,
    подзадача, правка и удаление; карточка получает `.task-card--locked`.
  - Тесты: `projects.test.mjs` (completed/locked + отказ PATCH/DELETE/bulk), E2E `app.test.mjs`
    (статус «Завершено» и отсутствие кнопок у задачи возврата), `schema-migrations.test.mjs` (версия 9).
  - `Workspace`: эффект синхронизации `routeSearch` игнорирует устаревшее обновление `location`,
    если `window.location.search` уже равен `lastWrittenSearchRef` (устранён флейк сброса/выбора
    пресета фильтров в E2E).
- **Итерация 19 (загрузка файлов в комментариях):**
  - Миграция 8 `project_attachments`: таблица `project_attachments(id, project_id FK cascade,
comment_id, uploaded_by, file_name, mime_type, size, data BLOB, created_at)` +
    `project_comments.attachment_id`.
  - `server/routes/comments.mjs`: `POST /api/projects/:id/attachments?name=...` (raw body через
    `readBodyBuffer`, лимит `ATTACHMENT_MAX_BYTES`/15 МБ, имя очищается от путей/управляющих
    символов), `GET /api/projects/:id/attachments/:attachmentId` (отдаёт BLOB с
    `Content-Disposition: attachment` и `filename*`), `DELETE` (непривязанный файл).
    `POST comments` принимает `attachmentId` (проверка владельца/проекта, привязка через
    `attachProjectAttachmentToComment`); `GET comments` отдаёт `attachment` metadata с
    `downloadUrl`; удаление комментария удаляет его файл. `cleanupHistory` чистит непривязанные
    файлы старше суток; restore БД копирует `project_comments`/`project_attachments` (старые копии
    без таблиц/колонок поддержаны).
  - UI `ProjectComments.tsx`: input `#project-comment-file` (файл до 15 МБ), кнопка «Убрать файл»,
    при отправке сначала `uploadProjectAttachment`, затем комментарий с `attachmentId` (при ошибке
    комментария загруженный файл удаляется), в ленте — ссылка скачивания с именем и размером.
    `dataApi`: `uploadProjectAttachment`, `deleteProjectAttachment`, типы
    `ProjectCommentAttachment`. CSS — `.project-comments__file-row`, `__attachment-size`.
  - Тесты: серверный `productivity.test.mjs` (upload/download/delete файла), E2E
    `comments-bulk.test.mjs` (setInputFiles + скачивание), `schema-migrations.test.mjs` (версия 8).
- **Итерация 18 (комментарии/вложения, массовые задачи, CSV и плановый отчёт):**
  - Миграция 7 `project_comments` (id, project_id FK cascade, author_id, text, attachment_url,
    attachment_name, created_at). `server/routes/comments.mjs`: `GET|POST /api/projects/:id/comments`,
    `DELETE .../comments/:commentId` (автор/админ/manageAnyProject); URL вложения только http/https;
    уведомление участникам, аудит `project.comment_added/deleted`. UI `ProjectComments.tsx` на
    странице проекта (лента, форма, ссылка-вложение, удаление), стили в `workspace-productivity.css`.
  - `POST /api/projects/:id/tasks/bulk` в `server/routes/tasks.mjs`: действия
    `complete|reopen|set-end-date|set-assignees|delete`, права автора/начальника/админа (delete —
    также `deleteTask`), валидация срока и участников, аудит `task.bulk_updated`/`task.bulk_deleted`;
    UI в `ProjectDetail`: чекбоксы `.task-select` в `TaskTree`, `.task-bulk-bar` (завершить,
    возобновить, `DatePicker` нового срока, мультивыбор исполнителей, «В корзину» с
    подтверждением), `Workspace.handleBulkTasks` → `bulkUpdateTasks`.
  - Экспорт CSV: `src/lib/csvExport.ts` (`buildProjectsCsv` — строки проектов/задач, `;`, BOM,
    экранирование), кнопка «Экспорт CSV» на витрине (использует текущие фильтры/период).
  - Плановый отчёт: `server/services/reports.mjs` (`buildPortfolioReport`, `sendPortfolioReport`
    через `sendMail`; таймер `REPORT_INTERVAL_MS` по умолчанию 7 дней, получатели
    `REPORT_EMAIL_TO`/`ALERT_EMAIL_TO`, аудит `report.sent`; `middleware.buildPortfolioReport`,
    `middleware.sendPortfolioReport`), `.env.example` дополнен.
  - Тесты: серверный `productivity.test.mjs` (комментарии, bulk-действия, отчёт), unit
    `csvExport.test.mjs`, E2E `comments-bulk.test.mjs`; visual baseline обновлён.
- **Итерация 17 (личный кабинет и календарь сроков):**
  - `src/lib/routing.ts`: `isDashboardPath`, `DASHBOARD_PATH='/dashboard'`; App пропускает
    `/dashboard` как известный маршрут, передаёт `routeDashboard` в `Workspace`; Workspace
    синхронизация URL фильтров пропускает запись пути при `routeDashboard`.
  - `MyDashboard.tsx` (маршрут `/dashboard`, кнопка «Мои проекты и задачи» в `.board-head__actions`):
    сводка (мои проекты, активные/просроченные задачи, задачи без исполнителя в моих проектах),
    список «Мои проекты» (статус, направление, период, длительность, задачи, сумма), «Мои задачи»
    (просроченные, ближайшие 7 дней, остальные активные, последние 10 завершённых), «Без
    исполнителя» по моим проектам; клики открывают проект. Back → `/${filterSearch}`.
  - `DeadlinesCalendar.tsx`: месячная сетка (Пн–Вс, 42 ячейки), события — дедлайны незавершённых
    проектов (`endDate`) и задач; маркеры по типу, выбор дня, список событий дня, клик по событию
    открывает проект, кнопка «Сегодня», стрелки месяцев. Стили —
    `src/styles/workspace-dashboard.css` (импортирован после productivity).
  - Тест `tests/e2e/dashboard.test.mjs` (сид через API, разделы, календарь, переход в проект,
    history back, reload `/dashboard`, возврат на витрину); accessibility-тест дополнен аудитом
    личного кабинета; visual baseline обновлён (новая кнопка на витрине).
- **Итерация 16 (URL-фильтры, сохранённые фильтры, история проекта, корзина):**
  - **URL-состояние фильтров:** `src/lib/workspaceFilters.ts` (`parseWorkspaceFilters`/
    `serializeWorkspaceFilters`): `period`, `sort`, `q`, `directions`, `statuses`, `assignees`.
    `Workspace` инициализирует состояние из `routeSearch`, пишет изменения через
    `navigate(..., {replace:true})` (query сохраняется на `/projects/:id`), слушает back/forward
    через `routeSearch`; открытие проекта/назад/удаление сохраняют query. App передаёт
    `routeSearch={location.search}`.
  - **Сохранённые фильтры:** миграция 5 `filter_presets`; API
    `GET|POST /api/filter-presets`, `DELETE /api/filter-presets/:id` (per-user, до 30, уникальное
    имя, серверная валидация фильтров); UI — select `#board-filter-presets`, кнопка «Сохранить
    фильтр» (`FilterPresetModal`, `#filter-preset-name`), кнопка удаления выбранного пресета;
    `dataApi`: `fetchFilterPresets`/`createFilterPreset`/`deleteFilterPreset`.
  - **История проекта:** API `GET /api/projects/:id/history` (requireAuth, проект существует;
    записи `audit_log` где `entity_type='project' AND entity_id=?` ИЛИ
    `entity_type='task' AND json_extract(details,'$.projectId')=?`; limit/offset/total);
    `ProjectHistory.tsx` — раскрываемая лента на странице проекта (событие, время, автор, summary,
    `<details>` с JSON, «Показать ещё»), `fetchProjectHistory` в `dataApi`.
  - **Корзина:** миграция 6 `soft_delete_projects_and_tasks` (`deleted_at`/`deleted_by` в projects
    и tasks); `DELETE /api/projects/:id` и `DELETE .../tasks/:taskId` теперь мягкие
    (`softDeleteProjectRow`, `softDeleteTaskSubtree` recursive CTE), активные выборки
    (`listProjectRows`, `listAllTaskRows`, `countProjectsByCategory`) фильтруют `deleted_at=''`.
    `GET /api/admin/trash`, restore endpoints восстанавливают проект или задачу с поддеревом
    (`restoreProjectRow`, `restoreTaskSubtree`), аудит `project.restored`/`task.restored`.
    `cleanupHistory` чистит корзину старше `TRASH_RETENTION_DAYS` (30). `AdminPanel` — секция
    «Корзина» с восстановлением; `App.handleTrashRestored` обновляет bootstrap; подтверждения
    удаления говорят о корзине. Restore БД переносит `filter_presets` и `deleted_at/deleted_by`
    (опционально для старых копий).
  - **CSS:** `src/styles/workspace-productivity.css` (пресеты, история, корзина) импортирован
    после motion-overlays. Тесты: `tests/server/productivity.test.mjs`,
    `tests/e2e/productivity.test.mjs`; schema-migrations обновлён до версии 6; visual baseline
    перегенерирован.
- **Итерация 15 (инженерные улучшения: модульность, routing, lazy, миграции, тесты):**
  - **Сервер разбит на модули:** `server/api.mjs` (~400 строк) — композиция middleware (БД,
    сервисы, таймеры, health, catch/reportServerError). `server/routes/{auth,users,notifications,admin,backup,projects,tasks,directions}.mjs`
    — обработчики маршрутов (фабрики `*Routes(ctx)` возвращают `false`, если маршрут не их);
    `server/services/{state,projects,notifications,mail,maintenance,auth}.mjs` — state/revision,
    project store, уведомления/напоминания, почта/outbox/дайджест, очистка/обслуживание/метрики,
    auth/rate-limit. Поведение и экспорты `middleware` сохранены; все серверные тесты зелёные.
  - **Общие контракты:** `shared/api-contracts.ts` — `API_ROUTES`, хелперы путей
    (`apiProjectPath`, `apiProjectActionPath`, `apiTaskPath`, `apiDirectionPath`,
    `apiNotificationReadPath`), `VERSION_CONFLICT_CODE`, лимиты (`MIN_PASSWORD_LENGTH`,
    `MAX_NAME_LENGTH`, `MAX_EMAIL_LENGTH`, `MAX_AVATAR_DATA_LENGTH`, `MAX_BACKUP_BYTES`),
    `SESSION_COOKIE`, `DEFAULT_ADMIN_LOGIN`/`ADMIN_ACCOUNT_ID`, типы `ApiRevision`/`ApiErrorPayload`.
    Импортируется клиентом (`auth.ts`, `dataApi.ts`) и сервером (`security.mjs`, `api.mjs`,
    `routes`, `services`); Node 24 исполняет `.ts` напрямую. Контрактный тест
    `tests/server/api-contracts.test.mjs` проверяет маршруты/формы ответов/409.
  - **CSS разбит:** `workspace.css` (6789 строк) разделён без изменения каскада на
    `src/styles/workspace-{core,detail-forms,admin-showcase,calendar-directions,components,notifications,filters,print,motion-overlays}.css`,
    импортируемые в `main.tsx` в исходном порядке.
  - **Версионированные миграции БД:** `schema_migrations(version,name,applied_at)`; миграции
    1 `initial_schema`, 2 `users_email`, 3 `email_outbox_retry_and_html`,
    4 `notification_preferences_digest` в `server/database.mjs`; `openDatabase` возвращает
    `schemaVersion`, он добавлен в `/api/admin/metrics` (`db.schemaVersion`). Тест
    `tests/server/schema-migrations.test.mjs` проверяет применение и идемпотентность.
  - **Роутинг и deep links:** `src/lib/routing.ts` (`getLocation`, `navigate`, `projectPath`,
    `parseProjectIdFromPath`, `isAdminPath`, `subscribeLocation`, событие `showcase:navigate`).
    `App` владеет `location` (popstate/custom event): `/admin` открывает `AdminPanel` (только
    админу, иначе replace на `/`), `/projects/:id` передаётся в `Workspace.routeProjectId`;
    открытие проекта/назад/удаление/создание/уведомления синхронизируют URL; выход и истёкшая
    сессия возвращают на `/`; неизвестные пути заменяются на `/`; deep link после логина
    сохраняется. E2E `routing.test.mjs` проверяет reload, back/forward, `/admin`, logged-out
    deep link и lazy-чанк админки.
  - **Ленивая загрузка и polling:** `AdminPanel` и `PrintReport` через `React.lazy`/`Suspense`
    (Vite выделяет отдельные чанки); `syncFromServer` обёрнут в `useCallback`, интервал
    `/api/revision` (7 с) пропускается при `document.hidden`, при возврате срабатывает
    `visibilitychange`.
  - **Новые проверки:** нагрузочные `tests/unit/projectsLoad.test.mjs` (600 проектов, дерево 25
    уровней) и `tests/server/load.test.mjs` (120 проектов, ветка 15 уровней);
    E2E `accessibility.test.mjs` (имена кнопок/полей, label, alt, дубли id, aria-modal, фокус в
    модалке; исправлены дубли id в `BrandMark` через `useId` и добавлен `aria-label` файловому
    input в `AvatarEditor`), `mobile.test.mjs` (390×844: детали, уведомления, модалка, календарь,
    фильтр; исправлено перекрытие `.db-banner`: `pointer-events:none` и `.modal-backdrop z-index:300`),
    `visual.test.mjs` (сигнатуры 16×9 средних цветов для board/detail/modal в
    `tests/e2e/visual-baselines.json`, обновление `UPDATE_VISUAL_BASELINES=1`, допуск meanDiff≤10).
- **Итерация 14 (адресаты напоминаний и анимация просроченных проектов):**
  - `generateDeadlineReminders` в `server/api.mjs`: напоминания о сроке/просрочке проекта
    (`Проект просрочен`, `Срок проекта сегодня/завтра`) отправляются только `project.ownerId`,
    а не `[ownerId, ...memberIds]`; напоминания по задаче — только `assigneeIds` (уникальные);
    если исполнителей нет — `task.creatorId`, иначе `project.ownerId`. Создатель задачи, не
    назначенный исполнителем (например, администратор, вернувший проект в работу), больше не
    получает уведомления о просрочке этой задачи. Тест `notifications-audit.test.mjs` проверяет,
    что участник-исполнитель получает только задачи, а автор проекта — только проект.
  - `ProjectShowcase`: на `.showcase-tile` добавлен `data-status={status}`. Для
    `.showcase-tile[data-status='overdue']` — пульсирующая рамка/свечение `::before`
    (`overdueTileRingPulse`, opacity+scale) и внутреннее свечение `.showcase-tile__face::after`
    (`overdueTileOverlayPulse`, opacity); в `prefers-reduced-motion` — мягкая пульсация opacity
    (`overdueTileSoftPulse`). E2E `report-filters.test.mjs` проверяет `data-status="overdue"` и
    анимации псевдоэлементов.
- **Итерация 13 (выбор месяца и года в DatePicker):** `DatePicker` получил режимы
  `days | months | years`. Клик по заголовку `.date-picker__title-button` («Месяц Год») открывает
  сетку месяцев `.date-picker__month-grid` (12 кнопок `.date-picker__month[data-month]`, стрелки
  меняют год); клик по году в заголовке открывает `.date-picker__year-grid` из 12 лет
  `.date-picker__year[data-year]` (стрелки листают диапазоны по 12 лет). Выбор месяца возвращает
  дни выбранного года, выбор года ведёт к выбору месяца; `minDate` блокирует недоступные месяцы и
  годы. При открытии календаря режим сбрасывается на `days`, `data-year`/`data-month` сохранены на
  `.date-picker__title`. E2E `layout.test.mjs` проверяет переход 2026 → месяцы → 2025 → март →
  выбор 15.03.2025.
- **Итерация 12 (автор проекта и передача прав владения):**
  - В UI «Владелец проекта» переименован в «Автор»: `ProjectDetail` (`.project-owner`),
    `PrintReport`, `ProjectFormModal` («Автор:»); уведомления и серверные сообщения говорят
    «автор проекта».
  - Новый API `POST /api/projects/:id/transfer-owner` (`{expectedVersion, newOwnerId}`): доступен
    **только текущему автору** (`existing.ownerId === auth.user.id`; админ/начальник/участник без
    авторства получают `403`), проверяет `expectedVersion` (`409 VERSION_CONFLICT`), валидирует
    целевого пользователя и запрещает передачу себе; новый автор автоматически добавляется в
    `memberIds`, старый остаётся участником; инкремент версии/`projects_revision`, уведомление
    «Вы назначены автором проекта», аудит `project.owner_transferred` (`AUDIT_ACTION_LABELS`).
    Админ по-прежнему может сменить автора через `PATCH /api/projects/:id` в форме редактирования.
  - UI: кнопка `.project-transfer-button` «Передать права» в `.project-hero__actions` видна только
    при `viewerId === project.ownerId`; `TransferOwnerModal` (`#transfer-owner`, предпросмотр
    выбранного, ошибка, «Передать права») вызывает `transferProjectOwner` в `dataApi.ts`;
    `Workspace.handleTransferProject` обновляет проект, закрывает окно и показывает info-баннер.
  - В `shared/role-matrix.json` добавлена строка «Передать права автора проекта» (только автор),
    обновлены примечания; `docs/roles-and-permissions.md` перегенерирован.
  - Тесты: `tests/server/projects.test.mjs` (права, валидация, 409, уведомление, аудит, смена
    автора), E2E `tests/e2e/transfer-owner.test.mjs` (кнопка только у автора, передача через окно,
    новый автор видит кнопку).
- **Итерация 11 (анимации открытия):** в конец `workspace.css` добавлена секция Motion polish:
  модалки (`backdropFadeIn`/`dialogLiftIn`), поповеры дат и мультифильтров (`popoverDropIn`/
  `popoverLiftIn` + каскад опций), панель уведомлений, настройки/фильтры/список уведомлений,
  баннеры и формы, вход на доску/страницу проекта, панели фильтров, группы и плитки витрины, узлы
  задач, карточки админки с каскадной задержкой, `role-matrix[open]`, детали аудита, строки outbox.
  Все ключевые кадры используют только `transform`/`opacity`, финал — `backwards`, чтобы не
  оставлять постоянный `transform`. В конце секции — `@media (prefers-reduced-motion: reduce)`:
  вместо `animation: none` используется `softFadeIn 0.3s ease backwards` (плавное проявление без
  смещения, задержки каскада сбрасываются), чтобы на Windows/VDI с отключёнными эффектами
  анимации окна не открывались мгновенно; `backwards` (а не `both`) важен, чтобы анимация
  `opacity` не создавала постоянный stacking context и не перекрывала выпадающие фильтры.
  Дополнительно `.board-filters`/`.task-filters` имеют `position: relative; z-index: 20`, чтобы
  `.multi-select__popover` (z-index 80) был выше `.showcase-group`/плиток. Переходы кнопок
  уведомлений отключаются, фоновые анимации входа не трогаются. E2E `layout.test.mjs` проверяет
  `dialogLiftIn`, `softFadeIn` и что поповер в reduced-motion остаётся поверх плиток.
- **Итерация 10 (мультивыбор фильтров, печать в PDF, полная ширина, палитра):**
  - `filterProjects` и `filterTaskTree` принимают массивы `directionIds`/`statuses`/`assigneeIds`
    (старые одиночные поля сохранены для совместимости): внутри измерения — «ИЛИ», между
    измерениями — «И». `MultiSelectFilter` (`src/components/MultiSelectFilter.tsx`) — кнопка-триггер
    с `id` (`#board-direction`, `#board-status`, `#board-assignee`, `#task-status-filter`,
    `#task-assignee-filter`), поповер с чекбоксами, «Все …», «Готово», закрытие по Escape/клику вне;
    опции `data-value`. Используется в `Workspace` и `ProjectDetail`.
  - `PrintReport` (`src/components/PrintReport.tsx`) — портал в `document.body`, на экране
    `display:none`, при `@media print` показывается только `.print-report` (`body > *:not(.print-report)
{display:none}`). Содержит параметры фильтрации, сводку, проекты по направлениям, факты,
    владельца/участников/заказчика, задачи (при фильтре исполнителей — отфильтрованное дерево) с
    исполнителями, статусами и базовой стоимостью. Кнопка «Печать в PDF» в `.board-head__actions`
    вызывает `window.print()` (в окне печати — «Сохранить как PDF»), заголовок вкладки на время печати
    меняется на «Витрина проектов — портфель проектов». Печатные стили — в конце `workspace.css`.
  - `.workspace-main` без `max-width: 1220px` (полная ширина, боковые поля `clamp(16px, 2.4vw, 44px)`);
    `.board-head__actions` вмещает печать и добавление проекта.
  - В палитру направлений добавлены 9 цветов (итого 17), синхронно в `directionsStore.ts` и
    `server/validation.mjs`.
  - Тесты: unit `projectsStore.test.mjs` (мультифильтры, сортировка, палитра), серверный
    `direction-colors.test.mjs`, E2E `report-filters.test.mjs` (мультивыбор на доске и в задачах,
    полная ширина на 1920px, печатный отчёт и `@media print`).
- **Итерация 9 (роли «Начальник подразделения» и «Руководитель направления»):** в
  `shared/role-matrix.json` добавлены роли `head` («Начальник подразделения») и `direction_lead`
  («Руководитель направления»), capability `manageAnyProject`. `head`: создаёт направления/проекты,
  редактирует/завершает/удаляет любые проекты и задачи, возвращает проект в работу
  (`reopenProject`), без пользователей/аудита/бэкапов/изменения направлений. `direction_lead`:
  уровень разработчика (создаёт направления/проекты, управляет своими проектами и задачами).
  Сервер: `security.mjs` берёт `ASSIGNABLE_ROLES` из `server/roles.mjs` (shared JSON);
  `api.mjs` использует `manageAnyProject`/`reopenProject` в проверках проектов/задач/возврата;
  UI `Workspace`/`ProjectDetail`/`TaskTree`/`AdminPanel` (динамический select ролей), CSS-бейджи
  `role-badge--head`/`--direction_lead`. Документация перегенерирована (`roles:doc`), тесты
  `roles-audit-notifications.test.mjs` (29 серверных) и E2E обновлены.
- **Итерация 8 (фильтр по конкретному году):** `ProjectPeriod` расширен шаблоном `year:${number}`;
  `getPeriodYear`, `getPeriodYears(projects, currentYear)` (текущий год, 4 предыдущих и все годы
  начала/окончания проектов, сортировка по убыванию), `getPeriodStartIso` возвращает `YYYY-01-01`;
  `filterProjectsByPeriod` для конкретного года включает проекты, пересекающие год
  (`startDate <= YYYY-12-31 && (endDate === null || endDate >= YYYY-01-01)`). В `Workspace#board-period`
  добавлен `<optgroup label="Конкретный год">` с годами из `getPeriodYears`. Unit-тест в
  `tests/unit/projectsStore.test.mjs` проверяет 2024/2025/2026 и список лет.
- **Итерация 7 (плановое обслуживание SQLite):** `runSqliteMaintenance({forceVacuum, actor, req})`
  в `server/api.mjs`: `PRAGMA optimize` при каждом запуске; `VACUUM` + `PRAGMA wal_checkpoint(TRUNCATE)`
  при `forceVacuum` или если прошло `SQLITE_VACUUM_INTERVAL_DAYS` (7) с `sqlite_last_vacuum_at` и
  `freelist_count/page_count >= SQLITE_VACUUM_MIN_FREE_RATIO` (0.15). Результат (optimized/vacuumed/
  skippedVacuumReason/freeRatio/beforeBytes/afterBytes/error) пишется в аудит `maintenance.sqlite`
  (`maintenance.sqlite_failed`), в метриках `db.lastVacuumAt`. Таймеры: первый запуск через 60 с,
  далее `SQLITE_MAINTENANCE_INTERVAL_MS` (24 ч), `.unref()`, очищаются в `close()`. Ручной запуск:
  `POST /api/admin/maintenance/sqlite` (`{vacuum:true}` — force) и кнопка «Обслуживание SQLite (VACUUM)»
  в `AdminPanel` (секция данных). Тест — `tests/server/ops.test.mjs` (права, VACUUM/optimize, аудит,
  повторный запуск skipped=not_due).

## Что ещё остаётся (актуальный бэклог)

Сделано: роли/права, аудит, in-app уведомления, email-уведомления и алерты, монитор с сохраняемым
состоянием, алерт устаревания бэкапов, очистка истории, TRUST_PROXY, диагностика почты в админке,
HTTPS/Caddy, автобэкапы, линтер/форматтер, Dependabot, автозапуск Linux.

1. **Эксплуатация (прод):** домен/DNS, `DEPLOY_*`/`DEPLOY_ENABLED=true`, `DEPLOY_HEALTH_URL`,
   внешний uptime-монитор, GHCR-доступ, живой HTTPS/ACME; заполнить и проверить
   SMTP/`SMTP_REQUIRE_TLS`/`ALERT_EMAIL_TO`/`APP_URL`/`TRUST_PROXY`/`BACKUP_OFFSITE_DIR`/`ACCESS_LOG`
   и пороги `DB_MAX_SIZE_MB`/`DISK_MIN_FREE_MB`.
2. **Windows-автозапуск:** скрипты готовы (сервер + ежедневный бэкап + health/backup/system-check
   раз в 5 минут), осталось один раз выполнить `install-autostart.ps1` от администратора.
3. **Опционально:** прямая доставка бэкапов в S3/rsync (сейчас только каталог/сетевая папка),
   дальнейшее дробление маршрутов `server/api.mjs` (~2800 строк), скриншотная визуальная регрессия
   (сейчас layout-проверки в E2E), secret scanning в настройках GitHub.
