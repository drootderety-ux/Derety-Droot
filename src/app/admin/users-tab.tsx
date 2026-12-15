"use client";

import { useState } from "react";
import { MoreVertical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsyncData } from "@/hooks/use-async-data";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { api, ApiClientError } from "@/lib/api-client";
import { useLocale } from "@/components/locale-provider";

interface AdminUser {
  id: string;
  email: string;
  plan: string;
  proUntil: string | null;
  isAdmin: boolean;
  isActive: boolean;
  createdAt: string;
  counts: { clients: number; catalogItems: number; quotes: number };
}

interface UsersResponse {
  users: AdminUser[];
  total: number;
  page: number;
  pages: number;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function planBadge(user: AdminUser, t: ReturnType<typeof useLocale>["t"]): string {
  if (user.plan === "PRO" && user.proUntil && new Date(user.proUntil) > new Date()) return t.admin.planPro;
  return t.admin.planFree;
}

export function UsersTab() {
  const { t } = useLocale();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search, 300);
  const [actionError, setActionError] = useState<string | null>(null);
  const [grantTarget, setGrantTarget] = useState<AdminUser | null>(null);

  const { data, error, loading, reload } = useAsyncData<UsersResponse>(
    () =>
      api.get<UsersResponse>(
        `/api/admin/users?search=${encodeURIComponent(debouncedSearch)}&page=${page}`
      ),
    [debouncedSearch, page]
  );

  async function runAction(doIt: () => Promise<unknown>) {
    setActionError(null);
    try {
      await doIt();
      reload();
    } catch (actionError2) {
      setActionError(actionError2 instanceof ApiClientError ? actionError2.message : t.admin.actionFailed);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder={t.admin.searchPlaceholder}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          type="search"
          aria-label={t.admin.searchAria}
        />
        {data ? <span className="text-sm text-muted-foreground">{t.admin.usersCount(data.total)}</span> : null}
      </div>

      {actionError ? (
        <p className="text-sm text-destructive" role="alert">
          {actionError}
        </p>
      ) : null}

      {loading ? (
        <div className="space-y-2" aria-hidden>
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full" />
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
      ) : data && data.users.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {debouncedSearch ? t.admin.noUsersMatch : t.admin.noUsers}
          </CardContent>
        </Card>
      ) : data ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">{t.admin.colEmail}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colPlan}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colProUntil}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colRegistered}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colCounts}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colStatus}</th>
                <th className="px-4 py-2 font-medium sr-only">{t.admin.colActions}</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr key={user.id} className="border-b last:border-b-0">
                  <td className="px-4 py-2">
                    {user.email}
                    {user.isAdmin ? <span className="ml-2 text-xs text-muted-foreground">{t.admin.adminTag}</span> : null}
                  </td>
                  <td className="px-4 py-2">
                    <Badge variant={planBadge(user, t) === t.admin.planPro ? "default" : "secondary"}>{planBadge(user, t)}</Badge>
                  </td>
                  <td className="px-4 py-2 tabular-nums">{user.proUntil ? formatDate(user.proUntil) : "—"}</td>
                  <td className="px-4 py-2 tabular-nums">{formatDate(user.createdAt)}</td>
                  <td className="px-4 py-2 tabular-nums">
                    {user.counts.quotes} / {user.counts.clients} / {user.counts.catalogItems}
                  </td>
                  <td className="px-4 py-2">
                    <Badge variant={user.isActive ? "secondary" : "outline"}>
                      {user.isActive ? t.admin.active : t.admin.deactivated}
                    </Badge>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={t.admin.actionsFor(user.email)}>
                          <MoreVertical className="h-4 w-4" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setGrantTarget(user)}>{t.admin.grantPro}</DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            runAction(() => api.post(`/api/admin/users/${user.id}/revoke-pro`, {}))
                          }
                        >
                          {t.admin.revokePro}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            runAction(() =>
                              api.post(`/api/admin/users/${user.id}/set-active`, { isActive: !user.isActive })
                            )
                          }
                        >
                          {user.isActive ? t.admin.deactivate : t.admin.activate}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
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

      <GrantProDialog
        target={grantTarget}
        onClose={() => setGrantTarget(null)}
        onGranted={() => {
          setGrantTarget(null);
          reload();
        }}
      />
    </div>
  );
}

function GrantProDialog({
  target,
  onClose,
  onGranted,
}: {
  target: AdminUser | null;
  onClose: () => void;
  onGranted: () => void;
}) {
  const [plan, setPlan] = useState<"PRO_MONTHLY" | "PRO_ANNUAL">("PRO_MONTHLY");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useLocale();

  async function submit() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/admin/users/${target.id}/grant-pro`, {
        plan,
        comment: comment || null,
      });
      onGranted();
    } catch (submitError) {
      setError(submitError instanceof ApiClientError ? submitError.message : t.admin.grantFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.admin.grantTitle}</DialogTitle>
          <DialogDescription>{t.admin.grantDescription(target?.email ?? "")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="grant-plan">{t.admin.grantPlan}</Label>
            <select
              id="grant-plan"
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={plan}
              onChange={(event) => setPlan(event.target.value === "PRO_ANNUAL" ? "PRO_ANNUAL" : "PRO_MONTHLY")}
            >
              <option value="PRO_MONTHLY">{t.admin.grantProMonthly}</option>
              <option value="PRO_ANNUAL">{t.admin.grantProAnnual}</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="grant-comment">{t.admin.grantComment}</Label>
            <Input
              id="grant-comment"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder={t.admin.grantCommentPlaceholder}
              maxLength={500}
            />
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t.common.cancel}
            </Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? t.admin.granting : t.admin.grantTitle}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
