import { randomUUID } from 'node:crypto';
import { renderNotificationEmail } from '../emailTemplates.mjs';
import { toLocalIsoDate } from '../http.mjs';
import { isMailConfigured } from '../mailer.mjs';
import { mapNotificationRow, NOTIFICATION_TYPE_IDS } from '../notifications.mjs';

export const NOTIFICATIONS_LIMIT = 100;

export function createNotificationService({
  statements,
  nowIso,
  bumpRevision,
  loadAllProjects,
  formatDateIso,
}) {
  function loadNotificationsForUser(userId, limit = NOTIFICATIONS_LIMIT, offset = 0) {
    const safeLimit = Math.min(
      Math.max(1, Number(limit) || NOTIFICATIONS_LIMIT),
      NOTIFICATIONS_LIMIT,
    );
    const safeOffset = Math.max(0, Number(offset) || 0);
    return statements.listNotificationsByUser
      .all(userId, safeLimit, safeOffset)
      .map(mapNotificationRow);
  }

  function getNotificationPreferences(userId) {
    const row = statements.getNotificationPreferences.get(userId);
    return {
      inApp: row ? row.in_app === 1 : true,
      email: row ? row.email === 1 : true,
      digest: row ? row.digest === 1 : false,
      mutedTypes: row
        ? String(row.muted_types || '')
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        : [],
    };
  }

  function saveNotificationPreferences(userId, input) {
    const current = getNotificationPreferences(userId);
    const inApp = typeof input.inApp === 'boolean' ? input.inApp : current.inApp;
    const email = typeof input.email === 'boolean' ? input.email : current.email;
    const digest = typeof input.digest === 'boolean' ? input.digest : current.digest;
    const muted = Array.isArray(input.mutedTypes)
      ? input.mutedTypes.filter((type) => NOTIFICATION_TYPE_IDS.includes(type))
      : current.mutedTypes;
    const mutedTypes = [...new Set(muted)];
    statements.upsertNotificationPreferences.run(
      userId,
      inApp ? 1 : 0,
      email ? 1 : 0,
      digest ? 1 : 0,
      mutedTypes.join(','),
      nowIso(),
    );
    return { inApp, email, digest, mutedTypes };
  }

  function createNotifications({
    recipientIds,
    type = 'info',
    title,
    message = '',
    projectId = '',
    taskId = '',
    actorId = '',
    dedupeKey = '',
  }) {
    const recipients = [
      ...new Set(
        (Array.isArray(recipientIds) ? recipientIds : []).filter(
          (id) => typeof id === 'string' && id && id !== actorId,
        ),
      ),
    ];
    if (recipients.length === 0) return 0;
    const mailEnabled = isMailConfigured();
    const appUrl = String(process.env.APP_URL || '')
      .trim()
      .replace(/\/+$/, '');
    let created = 0;
    for (const userId of recipients) {
      const user = statements.getUserById.get(userId);
      if (!user) continue;
      const createdAt = nowIso();
      if (dedupeKey) {
        const dedupeResult = statements.insertNotificationDedupe.run(userId, dedupeKey, createdAt);
        if ((dedupeResult?.changes ?? 0) === 0) continue;
      }
      const isAlert = type === 'alert';
      const preferences = isAlert
        ? { inApp: true, email: false, digest: false, mutedTypes: [] }
        : getNotificationPreferences(userId);
      if (preferences.mutedTypes.includes(type)) continue;
      if (!preferences.inApp && !preferences.email) continue;
      if (preferences.inApp) {
        statements.insertNotification.run(
          `notification-${randomUUID()}`,
          userId,
          type,
          title,
          message,
          projectId,
          taskId,
          actorId,
          createdAt,
        );
        created += 1;
      }
      if (mailEnabled && preferences.email && user.email) {
        if (preferences.digest) {
          statements.insertDigestItem.run(userId, title, message, createdAt);
        } else {
          const email = renderNotificationEmail({ title, message, appUrl });
          statements.insertOutbox.run(
            `mail-${randomUUID()}`,
            user.email,
            `[Витрина проектов] ${title}`,
            email.text,
            email.html,
            createdAt,
          );
        }
      }
    }
    if (created > 0) bumpRevision('notifications_revision');
    return created;
  }

  function generateDeadlineReminders(now = new Date()) {
    const today = toLocalIsoDate(now);
    const tomorrowDate = new Date(now);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = toLocalIsoDate(tomorrowDate);
    let created = 0;
    const createReminder = (options) => {
      created += createNotifications({
        ...options,
        type: 'reminder',
        actorId: 'system',
      });
    };
    for (const project of loadAllProjects()) {
      if (!project.completed && project.endDate) {
        // Напоминания о сроке проекта — только автору проекта, не всем участникам.
        const recipients = [project.ownerId].filter(Boolean);
        if (project.endDate < today) {
          createReminder({
            recipientIds: recipients,
            title: 'Проект просрочен',
            message: `Проект «${project.name}» просрочен: срок был ${formatDateIso(project.endDate)}.`,
            projectId: project.id,
            dedupeKey: `project-overdue:${project.id}:${today}`,
          });
        } else if (project.endDate === today) {
          createReminder({
            recipientIds: recipients,
            title: 'Срок проекта сегодня',
            message: `Проект «${project.name}» должен быть завершён сегодня.`,
            projectId: project.id,
            dedupeKey: `project-due:${project.id}:${project.endDate}`,
          });
        } else if (project.endDate === tomorrow) {
          createReminder({
            recipientIds: recipients,
            title: 'Срок проекта завтра',
            message: `Проект «${project.name}» должен быть завершён завтра.`,
            projectId: project.id,
            dedupeKey: `project-due:${project.id}:${project.endDate}`,
          });
        }
      }
      const visitTasks = (tasks) => {
        for (const task of tasks) {
          if (!task.completed) {
            // Напоминания по задаче — только исполнителям; если исполнителей нет,
            // создателю задачи, а затем автору проекта.
            const assignees = [...new Set((task.assigneeIds ?? []).filter(Boolean))];
            const recipients =
              assignees.length > 0
                ? assignees
                : [task.creatorId || project.ownerId].filter(Boolean);
            if (task.endDate < today) {
              createReminder({
                recipientIds: recipients,
                title: 'Задача просрочена',
                message: `Задача «${task.title}» в проекте «${project.name}» просрочена: срок был ${formatDateIso(task.endDate)}.`,
                projectId: project.id,
                taskId: task.id,
                dedupeKey: `task-overdue:${task.id}:${today}`,
              });
            } else if (task.endDate === today) {
              createReminder({
                recipientIds: recipients,
                title: 'Срок задачи сегодня',
                message: `Задача «${task.title}» в проекте «${project.name}» должна быть завершена сегодня.`,
                projectId: project.id,
                taskId: task.id,
                dedupeKey: `task-due:${task.id}:${task.endDate}`,
              });
            } else if (task.endDate === tomorrow) {
              createReminder({
                recipientIds: recipients,
                title: 'Срок задачи завтра',
                message: `Задача «${task.title}» в проекте «${project.name}» должна быть завершена завтра.`,
                projectId: project.id,
                taskId: task.id,
                dedupeKey: `task-due:${task.id}:${task.endDate}`,
              });
            }
          }
          visitTasks(task.children ?? []);
        }
      };
      visitTasks(project.tasks);
    }
    return created;
  }

  return {
    loadNotificationsForUser,
    getNotificationPreferences,
    saveNotificationPreferences,
    createNotifications,
    generateDeadlineReminders,
  };
}
