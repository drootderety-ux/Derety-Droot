"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiClientError } from "@/lib/api-client";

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
            setError(captureError instanceof ApiClientError ? captureError.message : "Payment failed. Please try again.");
          } finally {
            setBusy(false);
          }
        },
        onError: () => {
          setError("Payment failed. Please try again.");
        },
      })
      .render(host)
      .catch(() => setError("Could not display the payment buttons. Please refresh the page."));
  }, [sdkReady, paypalAvailable, planId, promoCode, router]);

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
        setError(submitError instanceof ApiClientError ? submitError.message : "Something went wrong. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }, [planId, promoCode, periodDays, priceCents, router]);

  function clearPromoError() {
    if (promoError) setPromoError(null);
  }

  return (
    <main className="container flex min-h-screen items-center justify-center px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Checkout — {PLAN_LABELS[planId]}</CardTitle>
          <CardDescription>
            One-time payment of {formatUsd(amountCents)} for {totalPeriodDays} days. No auto-renewal.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="promo">Promo code</Label>
            <Input
              id="promo"
              value={promoCode}
              onChange={(event) => {
                setPromoCode(event.target.value);
                clearPromoError();
              }}
              placeholder="Optional"
              autoCapitalize="characters"
              maxLength={40}
            />
            {promoError ? <p className="text-sm text-destructive">{promoError}</p> : null}
            <p className="text-xs text-muted-foreground">
              Extra days are added to your Pro period; percent discounts reduce the charge.
            </p>
          </div>

          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          {mockEnabled ? (
            <div className="space-y-2">
              <Button className="w-full" onClick={applyMockPayment} disabled={busy}>
                {busy ? "Processing…" : "Simulate successful payment (mock)"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Mock mode (PAYPAL_MOCK=1): no real charge happens. Disable it in production.
              </p>
            </div>
          ) : paypalAvailable ? (
            sdkFailed ? (
              <p className="text-sm text-destructive" role="alert">
                Could not load PayPal. Check your connection and refresh the page.
              </p>
            ) : sdkReady ? (
              <div ref={buttonsHostRef} aria-label="PayPal payment buttons" />
            ) : (
              <div className="h-12 animate-pulse rounded-md bg-muted" aria-label="Loading PayPal" />
            )
          ) : (
            <p className="text-sm text-muted-foreground" role="alert">
              Online payments are not configured yet. Please try again later.
            </p>
          )}

          <Button variant="ghost" className="w-full" asChild>
            <Link href="/pricing">Back to plans</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
