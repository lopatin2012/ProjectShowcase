import { sendMail, isMailConfigured, parseRecipients } from '../mailer.mjs';

function localIso(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysBetween(startIso, endIso) {
  const start = Date.parse(`${startIso}T00:00:00Z`);
  const end = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function sumTaskBaseCosts(tasks) {
  let total = 0;
  for (const task of tasks) {
    total += Number(task.baseCost) || 0;
    total += sumTaskBaseCosts(task.children ?? []);
  }
  return total;
}

function countTasks(tasks) {
  let total = 0;
  for (const task of tasks) {
    total += 1 + countTasks(task.children ?? []);
  }
  return total;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatNumber(value) {
  return Math.round(value).toLocaleString('ru-RU');
}

export function createReportsService({ loadAllProjects, writeAudit }) {
  function buildPortfolioReport(now = new Date()) {
    const today = localIso(now);
    const projects = loadAllProjects();
    let active = 0;
    let completed = 0;
    let overdue = 0;
    let totalTasks = 0;
    let totalSum = 0;
    const overdueProjects = [];
    for (const project of projects) {
      const status = project.completed
        ? 'completed'
        : project.endDate && project.endDate < today
          ? 'overdue'
          : 'active';
      if (status === 'completed') completed += 1;
      else if (status === 'overdue') {
        overdue += 1;
        overdueProjects.push(project);
      } else active += 1;
      const tasksCount = countTasks(project.tasks);
      totalTasks += tasksCount;
      const endForDays = project.endDate || today;
      const duration = daysBetween(project.startDate, endForDays);
      totalSum += Math.max(
        0,
        Math.round(Number(project.importance) * duration * sumTaskBaseCosts(project.tasks)),
      );
    }
    const subject = `Витрина проектов: сводка портфеля на ${today}`;
    const lines = [
      `Сводка портфеля проектов на ${today}`,
      '',
      `Всего проектов: ${projects.length}`,
      `В работе: ${active}`,
      `Завершено: ${completed}`,
      `Просрочено: ${overdue}`,
      `Задач: ${totalTasks}`,
      `Расчётная сумма портфеля: ${formatNumber(totalSum)}`,
      '',
      overdueProjects.length > 0
        ? `Просроченные проекты:\n${overdueProjects
            .map(
              (project) => `- ${project.name} (срок ${project.endDate}, автор: ${project.ownerId})`,
            )
            .join('\n')}`
        : 'Просроченных проектов нет.',
    ];
    const html = `<!doctype html><html lang="ru"><body style="margin:0;padding:20px;background:#f4f6fb;font-family:Arial,sans-serif;color:#111827">
      <div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px">
        <h1 style="margin:0 0 8px;font-size:20px;color:#2e4591">Витрина проектов — сводка портфеля</h1>
        <p style="margin:0 0 16px;color:#6b7280">Дата отчёта: ${escapeHtml(today)}</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:6px 0;color:#6b7280">Всего проектов</td><td style="text-align:right;font-weight:700">${projects.length}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280">В работе / завершено / просрочено</td><td style="text-align:right;font-weight:700">${active} / ${completed} / ${overdue}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280">Задач</td><td style="text-align:right;font-weight:700">${totalTasks}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280">Расчётная сумма портфеля</td><td style="text-align:right;font-weight:700">${formatNumber(totalSum)}</td></tr>
        </table>
        <h2 style="margin:20px 0 8px;font-size:16px;color:#2e4591">Просроченные проекты</h2>
        ${
          overdueProjects.length > 0
            ? `<ul style="margin:0;padding-left:18px;font-size:13px">${overdueProjects
                .map(
                  (project) =>
                    `<li style="margin:4px 0">${escapeHtml(project.name)} — срок ${escapeHtml(project.endDate)}, автор: ${escapeHtml(project.ownerId)}</li>`,
                )
                .join('')}</ul>`
            : '<p style="margin:0;font-size:13px;color:#6b7280">Просроченных проектов нет.</p>'
        }
        <p style="margin:20px 0 0;font-size:11px;color:#9ca3af">Отчёт сформирован автоматически.</p>
      </div>
    </body></html>`;
    return {
      subject,
      text: lines.join('\n'),
      html,
      totals: { projects: projects.length, active, completed, overdue, totalTasks, totalSum },
    };
  }

  async function sendPortfolioReport(now = new Date()) {
    if (!isMailConfigured()) return 0;
    const recipients = parseRecipients(
      process.env.REPORT_EMAIL_TO || process.env.ALERT_EMAIL_TO || '',
    );
    if (recipients.length === 0) return 0;
    const report = buildPortfolioReport(now);
    await sendMail({
      to: recipients,
      subject: report.subject,
      text: report.text,
      html: report.html,
    });
    try {
      writeAudit(null, {
        actorLogin: 'system',
        action: 'report.sent',
        entityType: 'report',
        entityName: report.subject,
        summary: `Отправлен плановый отчёт по портфелю (${recipients.length} получ.)`,
        details: { recipients: recipients.length, totals: report.totals },
      });
    } catch {
      // audit failures must not fail the report send
    }
    return recipients.length;
  }

  return { buildPortfolioReport, sendPortfolioReport };
}
