/**
 * Outgoing email (owner review item 1): nodemailer over SMTP.
 *
 * Configuration (environment): SMTP_HOST, SMTP_PORT (465 implicit TLS / 587
 * STARTTLS), SMTP_USER, SMTP_PASS, SMTP_FROM ("QuickQuote <noreply@…>").
 *
 * Without SMTP_HOST the transport is an explicit dev fallback: the message is
 * logged to the console with a [DEV EMAIL] marker and nothing is sent. Route
 * handlers that must deliver email answer 503 EMAIL_NOT_CONFIGURED in
 * production without SMTP configuration (isProdEmailConfigured) — except
 * where the email is optional.
 */

import { createTransport, type Transporter } from "nodemailer";

export interface SmtpConfig {
  host: string;
  port: number;
  user: string | null;
  pass: string | null;
  from: string;
}

export function getSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT ?? "587");
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    user: process.env.SMTP_USER?.trim() || null,
    pass: process.env.SMTP_PASS || null,
    from: process.env.SMTP_FROM?.trim() || "QuickQuote <noreply@localhost>",
  };
}

/**
 * Production gate for routes where the email IS the feature (registration
 * verification, password reset). No SMTP in production → 503, and the
 * request is not silently swallowed into a console log.
 */
export function isProdEmailConfigured(): boolean {
  return process.env.NODE_ENV !== "production" || getSmtpConfig() !== null;
}

let transporter: Transporter | null = null;
let transporterConfig: SmtpConfig | null = null;

function getTransporter(config: SmtpConfig): Transporter {
  if (transporter && transporterConfig === config) return transporter;
  transporterConfig = config;
  transporter = createTransport({
    host: config.host,
    port: config.port,
    // 465 = implicit TLS, anything else (typically 587) = STARTTLS.
    secure: config.port === 465,
    auth: config.user ? { user: config.user, pass: config.pass ?? "" } : undefined,
  });
  return transporter;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
}

export type DeliveryResult = "sent" | "dev-logged";

/**
 * Send (or, without SMTP, log with the [DEV EMAIL] marker). Throws on SMTP
 * failure — the caller decides whether the email is required or optional.
 */
export async function sendEmail(email: OutgoingEmail): Promise<DeliveryResult> {
  const config = getSmtpConfig();
  if (!config) {
    // Dev fallback: the full message goes to the console so local flows and
    // smoke checks can read the one-time links.
    console.log(
      `[DEV EMAIL] to=${email.to}\n[DEV EMAIL] subject=${email.subject}\n[DEV EMAIL] body:\n${email.html}`
    );
    return "dev-logged";
  }
  await getTransporter(config).sendMail({
    from: config.from,
    to: email.to,
    subject: email.subject,
    html: email.html,
  });
  return "sent";
}
