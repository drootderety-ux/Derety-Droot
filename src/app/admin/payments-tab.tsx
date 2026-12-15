"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsyncData } from "@/hooks/use-async-data";
import { api } from "@/lib/api-client";
import { useLocale } from "@/components/locale-provider";

interface AdminPayment {
  id: string;
  userId: string;
  userEmail: string;
  provider: string;
  providerOrderId: string;
  plan: string;
  amountCents: number;
  currency: string;
  periodDays: number;
  status: string;
  createdAt: string;
}

interface PaymentsResponse {
  payments: AdminPayment[];
  total: number;
  page: number;
  pages: number;
  monthSummary: { period: string; collectedCents: number };
}

const PROVIDERS = ["", "paypal", "manual", "mock"];
const STATUSES = ["", "COMPLETED", "REFUNDED", "FAILED"];

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function PaymentsTab() {
  const { t } = useLocale();
  const [provider, setProvider] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);

  const { data, error, loading, reload } = useAsyncData<PaymentsResponse>(
    () =>
      api.get<PaymentsResponse>(
        `/api/admin/payments?provider=${provider}&status=${status}&page=${page}`
      ),
    [provider, status, page]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select
          className="h-10 rounded-md border bg-background px-3 text-sm"
          value={provider}
          onChange={(event) => {
            setProvider(event.target.value);
            setPage(1);
          }}
          aria-label={t.admin.filterProvider}
        >
          {PROVIDERS.map((value) => (
            <option key={value || "all"} value={value}>
              {value === "" ? t.admin.allProviders : value}
            </option>
          ))}
        </select>
        <select
          className="h-10 rounded-md border bg-background px-3 text-sm"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          aria-label={t.admin.filterStatus}
        >
          {STATUSES.map((value) => (
            <option key={value || "all"} value={value}>
              {value === "" ? t.admin.allStatuses : value}
            </option>
          ))}
        </select>
        {data ? (
          <span className="text-sm text-muted-foreground">
            {t.admin.collectedIn(data.monthSummary.period, `${(data.monthSummary.collectedCents / 100).toFixed(2)}`)}
          </span>
        ) : null}
      </div>

      {loading ? (
        <div className="space-y-2" aria-hidden>
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      ) : error ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 p-6">
            <p className="text-sm text-destructive">{error.message}</p>
            <Button variant="outline" onClick={reload}>
              {t.common.retry}
            </Button>
          </CardContent>
        </Card>
      ) : data && data.payments.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">{t.admin.noPaymentsMatch}</CardContent>
        </Card>
      ) : data ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">{t.admin.colDate}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colUser}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colPlan}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colAmount}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colStatus}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colProvider}</th>
              </tr>
            </thead>
            <tbody>
              {data.payments.map((payment) => (
                <tr key={payment.id} className="border-b last:border-b-0">
                  <td className="px-4 py-2 tabular-nums">{formatDate(payment.createdAt)}</td>
                  <td className="px-4 py-2">{payment.userEmail}</td>
                  <td className="px-4 py-2">{payment.plan}</td>
                  <td className="px-4 py-2 tabular-nums">
                    ${(payment.amountCents / 100).toFixed(2)} {payment.currency}
                  </td>
                  <td className="px-4 py-2">{payment.status}</td>
                  <td className="px-4 py-2 text-muted-foreground">{payment.provider}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {data && data.pages > 1 ? (
        <div className="flex items-center justify-end gap-3 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t.admin.previous}
          </Button>
          <span className="tabular-nums">
            {page} / {data.pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
            {t.admin.next}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
