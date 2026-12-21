import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared', 'role-matrix.json'), 'utf8'));
const target = path.join(ROOT, 'docs', 'roles-and-permissions.md');

const columns = data.roles.map((role) => role.shortLabel);
const lines = [
  '# Роли и права',
  '',
  'Матрица едина на сервере (`ROLE_CAPABILITIES` в `server/roles.mjs` и `server/services`, проверки в `server/routes/*.mjs`), в UI (`src/lib/permissions.ts`, `AdminPanel`) и в этом файле — источник данных `shared/role-matrix.json`.',
  '',
  `| Действие | ${columns.join(' | ')} |`,
  `| --- | ${data.roles.map(() => '---').join(' | ')} |`,
  ...data.matrix.map(
    (row) =>
      `| ${row.label} | ${data.roles.map((role) => row.values[role.id] ?? '—').join(' | ')} |`,
  ),
  '',
  '## Уточнения',
  '',
  ...data.notes.map((note) => `- ${note}`),
  '',
  '## Где менять',
  '',
  '- Единый источник данных: `shared/role-matrix.json` (роли, capabilities, строки матрицы и примечания).',
  '- Сервер: `server/roles.mjs` читает JSON, `server/api.mjs` и `server/routes/*.mjs` используют capabilities для проверок.',
  '- Клиент: `src/lib/permissions.ts` и `src/lib/roleMatrix.ts` импортируют JSON; таблица в админке',
  '  (`AdminPanel`) строится из `ROLE_MATRIX`.',
  '- После изменения JSON выполните `npm run roles:doc` (проверка в тестах/CI — `npm run roles:doc:check`).',
  '- Обновите `README.md`, `MEMORY.md`, `AGENTS.md` и тесты `tests/server/roles-audit-notifications.test.mjs`.',
  '',
];

const content = lines.join('\n');
if (process.argv.includes('--check')) {
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  if (current !== content) {
    console.error(
      'docs/roles-and-permissions.md устарел: выполните `npm run roles:doc` и закоммитьте изменения.',
    );
    process.exit(1);
  }
  console.log('docs/roles-and-permissions.md актуален.');
} else {
  fs.writeFileSync(target, content, 'utf8');
  console.log(`Обновлён ${path.relative(ROOT, target)}.`);
}
