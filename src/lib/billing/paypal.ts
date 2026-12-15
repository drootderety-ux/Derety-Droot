/**
 * PayPal Orders API v2 client (server-only, no Next.js imports so it stays
 * unit-testable). Real REST calls only — no SDK dependency, the browser side
 * uses the PayPal JS SDK loaded on the checkout page.
 */

import { ApiError } from "@/lib/api-error";
import { formatPaypalAmount, type PaypalConfig } from "@/lib/billing/config";

interface TokenResponse {
  access_token?: unknown;
}

interface PurchaseUnit {
  amount?: { value?: unknown; currency_code?: unknown };
  custom_id?: unknown;
  payments?: {
    captures?: {
      id?: unknown;
      status?: unknown;
      custom_id?: unknown;
      amount?: { value?: unknown; currency_code?: unknown };
    }[];
  };
}

interface OrderResponse {
  id?: unknown;
  status?: unknown;
  purchase_units?: PurchaseUnit[];
}

export interface CreatedOrder {
  orderId: string;
}

export interface CapturedOrder {
  orderId: string;
  captureId: string;
  status: string;
  amountCents: number;
  /** ISO 4217 code PayPal reports for the capture ("USD" in this MVP). */
  currency: string;
  customId: string | null;
}

export interface PaypalRequestHeaders {
  "paypal-auth-algo": string | null;
  "paypal-cert-url": string | null;
  "paypal-transmission-id": string | null;
  "paypal-transmission-sig": string | null;
  "paypal-transmission-time": string | null;
}

async function getAccessToken(config: PaypalConfig): Promise<string> {
  const response = await fetch(`${config.apiBase}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!response.ok) {
    throw new ApiError(502, "PAYPAL_AUTH_FAILED", "Payment provider authentication failed.");
  }
  const body = (await response.json()) as TokenResponse;
  if (typeof body.access_token !== "string" || !body.access_token) {
    throw new ApiError(502, "PAYPAL_AUTH_FAILED", "Payment provider authentication failed.");
  }
  return body.access_token;
}

export async function createPaypalOrder(
  config: PaypalConfig,
  params: {
    amountCents: number;
    customId: string;
    requestId: string;
  }
): Promise<CreatedOrder> {
  const token = await getAccessToken(config);
  const response = await fetch(`${config.apiBase}/v2/checkout/orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      // PayPal-Request-Id makes order creation itself idempotent on retries.
      "PayPal-Request-Id": params.requestId,
    },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [
        {
          amount: { currency_code: "USD", value: formatPaypalAmount(params.amountCents) },
          custom_id: params.customId,
        },
      ],
    }),
  });
  const body = (await response.json().catch(() => null)) as OrderResponse | null;
  if (!response.ok || !body || typeof body.id !== "string") {
    throw new ApiError(502, "PAYPAL_ORDER_FAILED", "Could not start the payment. Please try again.");
  }
  return { orderId: body.id };
}

export async function capturePaypalOrder(config: PaypalConfig, orderId: string): Promise<CapturedOrder> {
  const token = await getAccessToken(config);
  const response = await fetch(`${config.apiBase}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
  });
  const body = (await response.json().catch(() => null)) as OrderResponse | null;
  if (!response.ok || !body) {
    throw new ApiError(502, "PAYPAL_CAPTURE_FAILED", "Could not finalize the payment. Please try again.");
  }

  const unit = body.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  const status = typeof body.status === "string" ? body.status : "UNKNOWN";
  const value = typeof capture?.amount?.value === "string" ? capture.amount.value : null;
  const currency = typeof capture?.amount?.currency_code === "string" ? capture.amount.currency_code : "";

  return {
    orderId: typeof body.id === "string" ? body.id : orderId,
    captureId: typeof capture?.id === "string" ? capture.id : "",
    status,
    amountCents: value ? Math.round(parseFloat(value) * 100) : 0,
    currency,
    customId: typeof capture?.custom_id === "string" ? capture.custom_id : typeof unit?.custom_id === "string" ? unit.custom_id : null,
  };
}

/** Ask PayPal to verify the webhook signature against the configured webhook id. */
export async function verifyWebhookSignature(
  config: PaypalConfig,
  headers: PaypalRequestHeaders,
  rawBody: string
): Promise<boolean> {
  const token = await getAccessToken(config);
  const response = await fetch(`${config.apiBase}/v1/notifications/verify-webhook-signature`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      auth_algo: headers["paypal-auth-algo"],
      cert_url: headers["paypal-cert-url"],
      transmission_id: headers["paypal-transmission-id"],
      transmission_sig: headers["paypal-transmission-sig"],
      transmission_time: headers["paypal-transmission-time"],
      webhook_id: config.webhookId,
      webhook_event: JSON.parse(rawBody),
    }),
  });
  if (!response.ok) return false;
  const body = (await response.json().catch(() => null)) as { verification_status?: unknown } | null;
  return body?.verification_status === "SUCCESS";
}
