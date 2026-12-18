import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sendAlert } from '../server/alerting.mjs';

const dbPath = path.resolve(process.env.SHOWCASE_DB_PATH || 'data/showcase.sqlite');
const backupDir = path.resolve(process.env.SHOWCASE_BACKUP_DIR || 'data/backups');
const offsiteDirRaw = String(process.env.BACKUP_OFFSITE_DIR || '').trim();
const offsiteDir = offsiteDirRaw ? path.resolve(offsiteDirRaw) : '';
const retentionDays = Math.max(0, Number(process.env.BACKUP_RETENTION_DAYS || 30));
const prefix = process.env.BACKUP_FILE_PREFIX || 'backup';

function verifyBackup(filePath) {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    const rows = db.prepare('PRAGMA integrity_check').all();
    const values = rows.map((row) => String(Object.values(row)[0]).toLowerCase());
    if (values.length === 0 || values.some((value) => value !== 'ok')) {
      throw new Error(`Проверка целостности не пройдена: ${values.join(', ').slice(0, 300)}`);
    }
  } finally {
    db.close();
  }
}

function pruneOldBackups(dir) {
  let removed = 0;
  if (retentionDays <= 0 || !dir) return removed;
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  for (const file of fs.readdirSync(dir)) {
    if (!file.startsWith(`${prefix}-`) || !file.endsWith('.sqlite')) continue;
    const filePath = path.join(dir, file);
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
  return removed;
}

async function main() {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`База данных не найдена: ${dbPath}`);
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
    verifyBackup(targetPath);
  } catch (error) {
    throw new Error(
      `Созданная резервная копия повреждена: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    fs.chmodSync(targetPath, 0o600);
  } catch {
    // chmod is not supported on every filesystem/platform
  }

  const removed = pruneOldBackups(backupDir);
  let offsiteNote = '';

  if (offsiteDir && offsiteDir !== backupDir) {
    try {
      fs.mkdirSync(offsiteDir, { recursive: true });
      const offsitePath = path.join(offsiteDir, path.basename(targetPath));
      fs.copyFileSync(targetPath, offsitePath);
      try {
        fs.chmodSync(offsitePath, 0o600);
      } catch {
        // ignore chmod errors
      }
      const removedOffsite = pruneOldBackups(offsiteDir);
      offsiteNote = `; offsite: ${offsitePath}${removedOffsite > 0 ? ` (удалено старых: ${removedOffsite})` : ''}`;
    } catch (error) {
      throw new Error(
        `Резервная копия создана локально (${targetPath}), но не скопирована в offsite-каталог ${offsiteDir}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  console.log(
    `Резервная копия создана и проверена: ${targetPath}${removed > 0 ? ` (удалено старых: ${removed})` : ''}${offsiteNote}`,
  );
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Ошибка резервного копирования: ${message}`);
  try {
    const result = await sendAlert({
      subject: 'Ошибка резервного копирования базы данных',
      text: [
        `Не удалось создать/проверить/скопировать резервную копию базы данных.`,
        `База: ${dbPath}`,
        `Каталог копий: ${backupDir}`,
        `Offsite-каталог: ${offsiteDir || 'не настроен'}`,
        `Ошибка: ${message}`,
        `Время: ${new Date().toISOString()}`,
      ].join('\n'),
    });
    if (result.sent) console.error('Алерт отправлен по почте.');
  } catch (alertError) {
    console.error(
      `Не удалось отправить алерт: ${alertError instanceof Error ? alertError.message : String(alertError)}`,
    );
  }
  process.exit(1);
}
