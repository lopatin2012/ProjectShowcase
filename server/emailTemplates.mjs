const COLORS = {
  primary: '#2E4591',
  lime: '#BACF33',
  amber: '#F9BB20',
  ink: '#17204A',
  muted: '#5E688C',
  background: '#F4F6FB',
  surface: '#FFFFFF',
  border: '#E3E8F5',
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderLayout({ preheader, bodyHtml, appUrl }) {
  const footerLink = appUrl
    ? `<p style="margin:0 0 6px"><a href="${escapeHtml(appUrl)}" style="color:${COLORS.primary};text-decoration:none">Открыть витрину проектов</a></p>`
    : '';
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Витрина проектов</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.background};font-family:Arial,Helvetica,sans-serif;color:${COLORS.ink}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${COLORS.background};padding:24px 12px">
  <tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:${COLORS.surface};border-radius:18px;overflow:hidden;border:1px solid ${COLORS.border}">
      <tr>
        <td style="background:${COLORS.primary};padding:20px 26px;color:#fff;font-size:20px;font-weight:bold;letter-spacing:-0.2px">
          Витрина проектов
          <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${COLORS.lime};margin-left:6px;vertical-align:middle"></span>
        </td>
      </tr>
      <tr><td style="padding:26px">${bodyHtml}</td></tr>
      <tr>
        <td style="padding:16px 26px;background:#F7F9FF;border-top:1px solid ${COLORS.border};color:${COLORS.muted};font-size:12px;line-height:1.5">
          ${footerLink}
          <p style="margin:0">Автоматическое уведомление. Настроить получение писем можно в колокольчике уведомлений.</p>
        </td>
      </tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

export function renderNotificationEmail({ title, message, appUrl = '' }) {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message).replaceAll('\n', '<br>');
  const text = [title, message, appUrl ? `Открыть витрину: ${appUrl}` : '']
    .filter(Boolean)
    .join('\n\n');
  const button = appUrl
    ? `<p style="margin:22px 0 0"><a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:11px 18px;border-radius:10px;background:${COLORS.primary};color:#fff;text-decoration:none;font-weight:bold;font-size:14px">Открыть витрину</a></p>`
    : '';
  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:${COLORS.ink}">${safeTitle}</h1>
    <p style="margin:0;font-size:15px;line-height:1.6;color:#2B3355">${safeMessage}</p>
    ${button}
  `;
  return {
    text,
    html: renderLayout({ preheader: `${title}: ${message}`, bodyHtml, appUrl }),
  };
}

export function renderDigestEmail({ items, appUrl = '' }) {
  const count = items.length;
  const subject = `Дайджест уведомлений (${count})`;
  const textLines = [`Витрина проектов — дайджест уведомлений (${count})`, ''];
  for (const item of items) {
    textLines.push(`• ${item.title}: ${item.message}`);
  }
  if (appUrl) textLines.push('', `Открыть витрину: ${appUrl}`);
  const listHtml = items
    .map(
      (item) => `
      <div style="padding:12px 0;border-bottom:1px solid ${COLORS.border}">
        <div style="font-size:15px;font-weight:bold;color:${COLORS.ink};margin-bottom:4px">${escapeHtml(item.title)}</div>
        <div style="font-size:14px;line-height:1.55;color:#2B3355">${escapeHtml(item.message).replaceAll('\n', '<br>')}</div>
      </div>`,
    )
    .join('');
  const bodyHtml = `
    <h1 style="margin:0 0 8px;font-size:20px;line-height:1.3;color:${COLORS.ink}">Дайджест уведомлений</h1>
    <p style="margin:0 0 12px;font-size:13px;color:${COLORS.muted}">Собрано уведомлений: ${count}</p>
    ${listHtml}
    ${
      appUrl
        ? `<p style="margin:20px 0 0"><a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:11px 18px;border-radius:10px;background:${COLORS.primary};color:#fff;text-decoration:none;font-weight:bold;font-size:14px">Открыть витрину</a></p>`
        : ''
    }
  `;
  return {
    subject,
    text: textLines.join('\n'),
    html: renderLayout({ preheader: `Дайджест уведомлений (${count})`, bodyHtml, appUrl }),
  };
}
