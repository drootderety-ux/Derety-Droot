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

function planBadge(user: AdminUser): string {
  if (user.plan === "PRO" && user.proUntil && new Date(user.proUntil) > new Date()) return "Pro";
  return "Free";
}

export function UsersTab() {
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
      setActionError(actionError2 instanceof ApiClientError ? actionError2.message : "Action failed. Try again.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="max-w-xs"
          placeholder="Search by email…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          type="search"
          aria-label="Search users by email"
        />
        {data ? <span className="text-sm text-muted-foreground">{data.total} users</span> : null}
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
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : data && data.users.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {debouncedSearch ? "No users match this search." : "No users yet."}
          </CardContent>
        </Card>
      ) : data ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Plan</th>
                <th className="px-4 py-2 font-medium">Pro until</th>
                <th className="px-4 py-2 font-medium">Registered</th>
                <th className="px-4 py-2 font-medium">Quotes / clients / catalog</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium sr-only">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr key={user.id} className="border-b last:border-b-0">
                  <td className="px-4 py-2">
                    {user.email}
                    {user.isAdmin ? <span className="ml-2 text-xs text-muted-foreground">(admin)</span> : null}
                  </td>
                  <td className="px-4 py-2">
                    <Badge variant={planBadge(user) === "Pro" ? "default" : "secondary"}>{planBadge(user)}</Badge>
                  </td>
                  <td className="px-4 py-2 tabular-nums">{user.proUntil ? formatDate(user.proUntil) : "—"}</td>
                  <td className="px-4 py-2 tabular-nums">{formatDate(user.createdAt)}</td>
                  <td className="px-4 py-2 tabular-nums">
                    {user.counts.quotes} / {user.counts.clients} / {user.counts.catalogItems}
                  </td>
                  <td className="px-4 py-2">
                    <Badge variant={user.isActive ? "secondary" : "outline"}>
                      {user.isActive ? "Active" : "Deactivated"}
                    </Badge>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${user.email}`}>
                          <MoreVertical className="h-4 w-4" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setGrantTarget(user)}>Grant Pro…</DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            runAction(() => api.post(`/api/admin/users/${user.id}/revoke-pro`, {}))
                          }
                        >
                          Revoke Pro
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            runAction(() =>
                              api.post(`/api/admin/users/${user.id}/set-active`, { isActive: !user.isActive })
                            )
                          }
                        >
                          {user.isActive ? "Deactivate" : "Activate"}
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
      setError(submitError instanceof ApiClientError ? submitError.message : "Grant failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Grant Pro</DialogTitle>
          <DialogDescription>
            One-time grant for {target?.email} — the period stacks on top of any remaining Pro time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="grant-plan">Plan</Label>
            <select
              id="grant-plan"
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={plan}
              onChange={(event) => setPlan(event.target.value === "PRO_ANNUAL" ? "PRO_ANNUAL" : "PRO_MONTHLY")}
            >
              <option value="PRO_MONTHLY">Pro Monthly (30 days)</option>
              <option value="PRO_ANNUAL">Pro Annual (365 days)</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="grant-comment">Comment</Label>
            <Input
              id="grant-comment"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Optional reason, stored in the audit log"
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
              Cancel
            </Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? "Granting…" : "Grant Pro"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
