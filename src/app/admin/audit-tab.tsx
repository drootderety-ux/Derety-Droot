"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsyncData } from "@/hooks/use-async-data";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { api } from "@/lib/api-client";

interface AuditEntry {
  id: string;
  action: string;
  meta: unknown;
  actorEmail: string | null;
  targetEmail: string | null;
  createdAt: string;
}

interface AuditResponse {
  entries: AuditEntry[];
  total: number;
  page: number;
  pages: number;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Audit journal with an action filter (PAYMENT, ADMIN_ prefixes work well). */
export function AuditTab() {
  const [action, setAction] = useState("");
  const [page, setPage] = useState(1);
  const debouncedAction = useDebouncedValue(action, 300);

  const { data, error, loading, reload } = useAsyncData<AuditResponse>(
    () => api.get<AuditResponse>(`/api/admin/audit-log?action=${encodeURIComponent(debouncedAction)}&page=${page}`),
    [debouncedAction, page]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="Filter by action, e.g. PAYMENT"
          value={action}
          onChange={(event) => {
            setAction(event.target.value);
            setPage(1);
          }}
          type="search"
          aria-label="Filter audit log by action"
        />
        {data ? <span className="text-sm text-muted-foreground">{data.total} entries</span> : null}
      </div>

      {loading ? (
        <div className="space-y-2" aria-hidden>
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-10 w-full" />
          ))}
        </div>
      ) : error ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 p-6">
            <p className="text-sm text-destructive">{error.message}</p>
            <Button variant="outline" onClick={reload}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : data && data.entries.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {debouncedAction ? "No entries match this filter." : "No audit entries yet."}
          </CardContent>
        </Card>
      ) : data ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Time</th>
                <th className="px-4 py-2 font-medium">Action</th>
                <th className="px-4 py-2 font-medium">Actor</th>
                <th className="px-4 py-2 font-medium">Target</th>
                <th className="px-4 py-2 font-medium">Meta</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((entry) => (
                <tr key={entry.id} className="border-b last:border-b-0">
                  <td className="px-4 py-2 tabular-nums">{formatDateTime(entry.createdAt)}</td>
                  <td className="px-4 py-2 font-mono text-xs">{entry.action}</td>
                  <td className="px-4 py-2">{entry.actorEmail ?? "—"}</td>
                  <td className="px-4 py-2">{entry.targetEmail ?? "—"}</td>
                  <td className="max-w-[28rem] truncate px-4 py-2 font-mono text-xs text-muted-foreground">
                    {entry.meta ? JSON.stringify(entry.meta) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {data && data.pages > 1 ? (
        <div className="flex items-center justify-end gap-3 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="tabular-nums">
            {page} / {data.pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}
