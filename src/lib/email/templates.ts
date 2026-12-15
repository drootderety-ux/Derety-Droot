/**
 * HTML email templates (en/ru, owner review item 1). Inline CSS only, no
 * external images or scripts — email clients strip both anyway, and CSP
 * forbids the page to load remote content.
 *
 * Every template renders a full HTML document via `layout`, which escapes
 * interpolated values with escapeHtml.
 */

export type EmailLocale = "en" | "ru";

export interface VerificationEmail {
  kind: "verification";
  locale: EmailLocale;
  url: string;
}

export interface PasswordResetEmail {
  kind: "passwordReset";
  locale: EmailLocale;
  url: string;
}

export interface DecisionNotificationEmail {
  kind: "decisionNotification";
  locale: EmailLocale;
  approved: boolean;
  clientName: string;
  documentLabel: string;
  documentUrl: string;
}

export type EmailTemplate = VerificationEmail | PasswordResetEmail | DecisionNotificationEmail;

/** Escape interpolated values; templates carry no user markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const LAYOUT = (title: string, bodyHtml: string): string =>
  `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:8px;border:1px solid #e5e7eb;">
      <tr><td style="padding:24px 32px;border-bottom:1px solid #e5e7eb;">
        <span style="font-size:16px;font-weight:600;color:#4F46E5;">QuickQuote</span>
      </td></tr>
      <tr><td style="padding:32px;">${bodyHtml}</td></tr>
      <tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">
        QuickQuote — quotes and estimates.
      </td></tr>
    </table>
  </td></tr></table>
</body>
</html>`;

const BUTTON = (url: string, label: string): string =>
  `<a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 20px;background:#4F46E5;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:500;">${escapeHtml(label)}</a>`;

function verification(locale: EmailLocale, url: string): { subject: string; html: string } {
  const en = locale === "en";
  return {
    subject: en ? "Confirm your email — QuickQuote" : "Подтвердите email — QuickQuote",
    html: LAYOUT(
      en ? "Confirm your email" : "Подтверждение email",
      `<p style="margin:0 0 16px;">${en ? "Welcome to QuickQuote! Confirm your email address to activate your account." : "Добро пожаловать в QuickQuote! Подтвердите email, чтобы активировать аккаунт."}</p>
       ${BUTTON(url, en ? "Confirm email" : "Подтвердить email")}
       <p style="margin:16px 0 0;font-size:13px;color:#6b7280;">${en ? "The link works for 24 hours. If you did not sign up, ignore this email." : "Ссылка действует 24 часа. Если вы не регистрировались — проигнорируйте письмо."}</p>`
    ),
  };
}

function passwordReset(locale: EmailLocale, url: string): { subject: string; html: string } {
  const en = locale === "en";
  return {
    subject: en ? "Reset your password — QuickQuote" : "Сброс пароля — QuickQuote",
    html: LAYOUT(
      en ? "Reset your password" : "Сброс пароля",
      `<p style="margin:0 0 16px;">${en ? "A password reset was requested for your account. Use the button below to choose a new password." : "Для вашего аккаунта запрошен сброс пароля. Нажмите кнопку, чтобы задать новый пароль."}</p>
       ${BUTTON(url, en ? "Reset password" : "Задать новый пароль")}
       <p style="margin:16px 0 0;font-size:13px;color:#6b7280;">${en ? "The link works for 1 hour. If it wasn't you, ignore this email — your password is unchanged." : "Ссылка действует 1 час. Если это были не вы — проигнорируйте письмо, пароль не изменён."}</p>`
    ),
  };
}

function decisionNotification(locale: EmailLocale, input: DecisionNotificationEmail): { subject: string; html: string } {
  const en = locale === "en";
  const decision = input.approved
    ? en ? "approved" : "утвердил"
    : en ? "rejected" : "отклонил";
  const title = en
    ? `Client decision: ${input.documentLabel}`
    : `Решение клиента: ${input.documentLabel}`;
  return {
    subject: title,
    html: LAYOUT(
      title,
      `<p style="margin:0 0 8px;font-size:15px;">${en ? "Client" : "Клиент"} <strong>${escapeHtml(input.clientName)}</strong> ${decision} ${en ? "the document" : "документ"} <strong>${escapeHtml(input.documentLabel)}</strong>.</p>
       ${BUTTON(input.documentUrl, en ? "Open document" : "Открыть документ")}
       <p style="margin:16px 0 0;font-size:13px;color:#6b7280;">${en ? "You receive this because email notifications for client decisions are enabled on your plan." : "Это письмо отправлено, потому что на вашем плане включены уведомления о решениях клиентов."}</p>`
    ),
  };
}

/** Render a template to subject + HTML body. */
export function renderEmail(template: EmailTemplate): { subject: string; html: string } {
  switch (template.kind) {
    case "verification":
      return verification(template.locale, template.url);
    case "passwordReset":
      return passwordReset(template.locale, template.url);
    case "decisionNotification":
      return decisionNotification(template.locale, template);
  }
}
