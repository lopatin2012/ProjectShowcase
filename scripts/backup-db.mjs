import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbPath = path.resolve(process.env.SHOWCASE_DB_PATH || 'data/showcase.sqlite');
const backupDir = path.resolve(process.env.SHOWCASE_BACKUP_DIR || 'data/backups');
const retentionDays = Math.max(0, Number(process.env.BACKUP_RETENTION_DAYS || 30));
const prefix = process.env.BACKUP_FILE_PREFIX || 'backup';

if (!fs.existsSync(dbPath)) {
  console.error(`База данных не найдена: ${dbPath}`);
  process.exit(1);
}

fs.mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const targetPath = path.join(backupDir, `${prefix}-${stamp}.sqlite`);

const db = new DatabaseSync(dbPath);
try {
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`VACUUM INTO '${targetPath.replace(/'/g, "''")}'`);
} finally {
  db.close();
}

try {
  fs.chmodSync(targetPath, 0o600);
} catch {
  // chmod is not supported on every filesystem/platform
}

let removed = 0;
if (retentionDays > 0) {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  for (const file of fs.readdirSync(backupDir)) {
    if (!file.startsWith(`${prefix}-`) || !file.endsWith('.sqlite')) continue;
    const filePath = path.join(backupDir, file);
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && stat.mtimeMs < cutoff) {
        fs.rmSync(filePath, { force: true });
        removed += 1;
      }
    } catch {
      // ignore unreadable files
    }
  }
}

console.log(
  `Резервная копия создана: ${targetPath}${removed > 0 ? ` (удалено старых: ${removed})` : ''}`,
);
