"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiClientError } from "@/lib/api-client";
import { useLocale } from "@/components/locale-provider";

export interface CheckoutViewProps {
  planId: "PRO_MONTHLY" | "PRO_ANNUAL";
  priceCents: number;
  periodDays: number;
  /** Public PayPal JS SDK client id; null when billing is not configured. */
  paypalClientId: string | null;
  mockEnabled: boolean;
}

interface OrderResponse {
  orderId: string;
  amountCents: number;
  periodDays: number;
}

interface MockCaptureResponse {
  status: string;
  proUntil: string;
}

/** Minimal shape of the PayPal JS SDK we use. */
interface PaypalButtons {
  Buttons: (options: {
    style?: Record<string, string>;
    createOrder: () => Promise<string>;
    onApprove: (data: { orderID: string }) => Promise<void>;
    onError?: (error: unknown) => void;
  }) => { render: (target: HTMLElement) => Promise<void> };
}

declare global {
  interface Window {
    paypal?: PaypalButtons;
  }
}

const PLAN_LABELS: Record<CheckoutViewProps["planId"], string> = {
  PRO_MONTHLY: "Pro Monthly",
  PRO_ANNUAL: "Pro Annual",
};

function formatUsd(amountCents: number): string {
  return `$${(amountCents / 100).toFixed(2)}`;
}

function loadPaypalSdk(clientId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.paypal) return resolve();
    const script = document.createElement("script");
    const params = new URLSearchParams({ "client-id": clientId, currency: "USD", intent: "capture", components: "buttons" });
    script.src = `https://www.paypal.com/sdk/js?${params.toString()}`;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load PayPal SDK"));
    document.body.appendChild(script);
  });
}

export function CheckoutView({ planId, priceCents, periodDays, paypalClientId, mockEnabled }: CheckoutViewProps) {
  const { t } = useLocale();
  const router = useRouter();
  const [promoCode, setPromoCode] = useState("");
  const [promoError, setPromoError] = useState<string | null>(null);
  const [appliedAmountCents, setAppliedAmountCents] = useState<number | null>(null);
  const [appliedPeriodDays, setAppliedPeriodDays] = useState<number>(periodDays);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sdkReady, setSdkReady] = useState(false);
  const [sdkFailed, setSdkFailed] = useState(false);
  const buttonsHostRef = useRef<HTMLDivElement | null>(null);

  const paypalAvailable = paypalClientId !== null;
  const amountCents = appliedAmountCents ?? priceCents;
  const totalPeriodDays = appliedPeriodDays;

  // Load the PayPal JS SDK once; mock mode never needs it.
  useEffect(() => {
    if (!paypalClientId) return;
    let cancelled = false;
    loadPaypalSdk(paypalClientId)
      .then(() => {
        if (!cancelled) setSdkReady(true);
      })
      .catch(() => {
        if (!cancelled) setSdkFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [paypalClientId]);

  // Render the buttons after both the SDK and the promo re-price settle.
  useEffect(() => {
    if (!sdkReady || !paypalAvailable || !buttonsHostRef.current) return;
    const host = buttonsHostRef.current;
    host.innerHTML = "";
    window.paypal
      ?.Buttons({
        style: { layout: "vertical" },
        createOrder: async () => {
          setError(null);
          const order = await api.post<OrderResponse>("/api/billing/paypal/order", {
            plan: planId,
            promoCode: promoCode || null,
          });
          setAppliedAmountCents(order.amountCents);
          setAppliedPeriodDays(order.periodDays);
          return order.orderId;
        },
        onApprove: async (data) => {
          setBusy(true);
          try {
            await api.post("/api/billing/paypal/capture", { orderId: data.orderID });
            router.push("/settings/billing?payment=success");
          } catch (captureError) {
            setError(captureError instanceof ApiClientError ? captureError.message : t.checkout.paymentFailed);
          } finally {
            setBusy(false);
          }
        },
        onError: () => {
          setError(t.checkout.paymentFailed);
        },
      })
      .render(host)
      .catch(() => setError(t.checkout.buttonsFailed));
  }, [sdkReady, paypalAvailable, planId, promoCode, router, t.checkout.paymentFailed, t.checkout.buttonsFailed]);

  const applyMockPayment = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<MockCaptureResponse>("/api/billing/paypal/mock/capture", {
        plan: planId,
        promoCode: promoCode || null,
      });
      setAppliedPeriodDays(periodDays);
      setAppliedAmountCents(priceCents);
      router.push(`/settings/billing?payment=success&proUntil=${encodeURIComponent(result.proUntil)}`);
    } catch (submitError) {
      if (submitError instanceof ApiClientError && submitError.code === "PROMO_INVALID") {
        setPromoError(submitError.message);
      } else {
        setError(submitError instanceof ApiClientError ? submitError.message : t.errors.generic);
      }
    } finally {
      setBusy(false);
    }
  }, [planId, promoCode, periodDays, priceCents, router, t.errors.generic]);

  function clearPromoError() {
    if (promoError) setPromoError(null);
  }

  return (
    <main className="container flex min-h-screen items-center justify-center px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t.checkout.title(PLAN_LABELS[planId])}</CardTitle>
          <CardDescription>{t.checkout.oneTimePayment(formatUsd(amountCents), totalPeriodDays)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="promo">{t.checkout.promoCode}</Label>
            <Input
              id="promo"
              className="h-11"
              value={promoCode}
              onChange={(event) => {
                setPromoCode(event.target.value);
                clearPromoError();
              }}
              placeholder={t.checkout.promoOptional}
              autoCapitalize="characters"
              maxLength={40}
            />
            {promoError ? <p className="text-sm text-destructive">{promoError}</p> : null}
            <p className="text-xs text-muted-foreground">{t.checkout.promoHint}</p>
          </div>

          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          {mockEnabled ? (
            <div className="space-y-2">
              <Button className="h-11 w-full" onClick={applyMockPayment} disabled={busy}>
                {busy ? t.checkout.processing : t.checkout.mockPay}
              </Button>
              <p className="text-xs text-muted-foreground">{t.checkout.mockHint}</p>
            </div>
          ) : paypalAvailable ? (
            sdkFailed ? (
              <p className="text-sm text-destructive" role="alert">
                {t.checkout.sdkFailed}
              </p>
            ) : sdkReady ? (
              <div ref={buttonsHostRef} aria-label="PayPal payment buttons" />
            ) : (
              <div className="h-12 animate-pulse rounded-md bg-muted" aria-label={t.checkout.loadingPaypal} />
            )
          ) : (
            <p className="text-sm text-muted-foreground" role="alert">
              {t.checkout.notConfigured}
            </p>
          )}

          <Button variant="ghost" className="h-11 w-full" asChild>
            <Link href="/pricing">{t.checkout.backToPlans}</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
