"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsyncData } from "@/hooks/use-async-data";
import { api, ApiClientError } from "@/lib/api-client";
import { CheckCircle2 } from "lucide-react";

interface BillingHistoryResponse {
  pro: {
    plan: string;
    proUntil: string | null;
    daysRemaining: number;
  };
  payments: {
    id: string;
    provider: string;
    plan: string;
    amountCents: number;
    currency: string;
    periodDays: number;
    status: string;
    createdAt: string;
  }[];
  billing: {
    configured: boolean;
    mockEnabled: boolean;
  };
}

function formatUsd(amountCents: number, currency: string): string {
  return `${(amountCents / 100).toFixed(2)} ${currency}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const PLAN_LABELS: Record<string, string> = {
  PRO_MONTHLY: "Pro Monthly",
  PRO_ANNUAL: "Pro Annual",
};

function planLabel(plan: string): string {
  return PLAN_LABELS[plan] ?? plan;
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    COMPLETED: "bg-green-100 text-green-800",
    REFUNDED: "bg-amber-100 text-amber-800",
    FAILED: "bg-red-100 text-red-800",
  };
  return (
    <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${styles[status] ?? "bg-gray-100 text-gray-800"}`}>
      {status}
    </span>
  );
}

function BillingSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export function BillingSettingsView() {
  const { data, error, loading, reload } = useAsyncData<BillingHistoryResponse>(
    () => api.get<BillingHistoryResponse>("/api/billing/history"),
    []
  );

  if (loading) {
    return (
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <h1 className="mb-6 text-2xl font-bold tracking-tight">Billing</h1>
        <BillingSkeleton />
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <h1 className="mb-6 text-2xl font-bold tracking-tight">Billing</h1>
        <Card>
          <CardContent className="flex flex-col items-start gap-3 p-6">
            <p className="text-sm text-destructive">{error?.message ?? "Something went wrong."}</p>
            <Button variant="outline" onClick={reload}>
              Retry
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  const isPro = data.pro.plan === "PRO" && data.pro.daysRemaining > 0;

  return (
    <main className="container mx-auto max-w-3xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">Billing</h1>

      <Card className="mb-6">
        <CardContent className="space-y-3 p-6">
          {isPro ? (
            <>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-green-600" aria-hidden />
                <p className="font-medium">Pro is active — {data.pro.daysRemaining} day{data.pro.daysRemaining === 1 ? "" : "s"} remaining</p>
              </div>
              <p className="text-sm text-muted-foreground">
                Valid until {data.pro.proUntil ? formatDate(data.pro.proUntil) : "—"}. One-time payment: buy again any time and
                the periods stack, nothing renews automatically.
              </p>
            </>
          ) : (
            <>
              <p className="font-medium">You are on the Free plan</p>
              <p className="text-sm text-muted-foreground">Upgrade for unlimited documents, no watermark, and view notifications.</p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={isPro ? `/checkout?plan=PRO_MONTHLY` : "/pricing"}>{isPro ? "Renew / buy again" : "See plans"}</Link>
            </Button>
            {!isPro ? (
              <Button variant="outline" asChild>
                <Link href="/checkout?plan=PRO_ANNUAL">Pro Annual — best value</Link>
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <h2 className="mb-3 text-lg font-semibold">Payment history</h2>
      {data.payments.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No payments yet. Upgrading to Pro is a one-time purchase — <Link href="/pricing" className="text-primary underline underline-offset-4">see the plans</Link>.
          </CardContent>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">Plan</th>
                <th className="px-4 py-2 font-medium">Amount</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Provider</th>
              </tr>
            </thead>
            <tbody>
              {data.payments.map((payment) => (
                <tr key={payment.id} className="border-b last:border-b-0">
                  <td className="px-4 py-2 tabular-nums">{formatDate(payment.createdAt)}</td>
                  <td className="px-4 py-2">
                    {planLabel(payment.plan)}
                    <span className="block text-xs text-muted-foreground">{payment.periodDays} days</span>
                  </td>
                  <td className="px-4 py-2 tabular-nums">{formatUsd(payment.amountCents, payment.currency)}</td>
                  <td className="px-4 py-2">
                    <StatusBadge status={payment.status} />
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{payment.provider}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
