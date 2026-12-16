const SANDBOX_API_BASE = "https://api-m.sandbox.paypal.com";
const LIVE_API_BASE = "https://api-m.paypal.com";

export interface PaypalConfig {
  clientId: string;
  clientSecret: string;
  webhookId: string;
  apiBase: string;
}

/**
 * PayPal credentials live only in the environment. A missing set means the
 * billing routes answer 503 BILLING_NOT_CONFIGURED instead of failing at the
 * first PayPal call.
 */
export function getPaypalConfig(): PaypalConfig | null {
  const clientId = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;

  const apiBaseEnv = process.env.PAYPAL_API_BASE?.trim();
  let apiBase = apiBaseEnv || SANDBOX_API_BASE;
  if (!apiBaseEnv && process.env.PAYPAL_ENV === "live") apiBase = LIVE_API_BASE;

  return {
    clientId,
    clientSecret,
    webhookId: process.env.PAYPAL_WEBHOOK_ID ?? "",
    apiBase: apiBase.replace(/\/$/, ""),
  };
}

/**
 * Mock billing (PAYPAL_MOCK=1) emulates a successful capture without PayPal
 * so smoke checks and tests run keyless.
 *
 * Server-side ban (stage 20): in a production NODE_ENV mock billing is
 * ALWAYS disabled, regardless of PAYPAL_MOCK — a stray `PAYPAL_MOCK=1` in a
 * production environment must never hand out Pro without payment.
 */
export function isMockBillingEnabled(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return process.env.PAYPAL_MOCK === "1";
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Cents → PayPal amount string ("9", "8.10"). PayPal accepts max 2 decimals. */
export function formatPaypalAmount(amountCents: number): string {
  return (amountCents / 100).toFixed(2);
}
