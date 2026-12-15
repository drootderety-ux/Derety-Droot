"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { MoreVertical, Pencil, Plus, Trash2, UserRound } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useAsyncData } from "@/hooks/use-async-data";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { api, ApiClientError } from "@/lib/api-client";
import { formatUsd, type ClientDetailResponse, type ClientDto, type ClientListResponse } from "@/lib/directory-types";
import { useLocale } from "@/components/locale-provider";
import { ClientFormDialog } from "./client-form-dialog";

type SortKey = "name" | "createdAt";

function ClientsSkeleton() {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: 5 }).map((_, index) => (
        <Skeleton key={index} className="h-16 w-full" />
      ))}
    </div>
  );
}

function ErrorState({ error, onRetry }: { error: ApiClientError; onRetry: () => void }) {
  const { t } = useLocale();
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm text-destructive">{error.message}</p>
        <Button variant="outline" className="h-11" onClick={onRetry}>
          {t.common.retry}
        </Button>
      </CardContent>
    </Card>
  );
}

function EmptyState({ searchQuery, onAdd }: { searchQuery: string; onAdd: () => void }) {
  const { t } = useLocale();
  const isSearch = searchQuery.length > 0;
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <UserRound className="h-10 w-10 text-muted-foreground" aria-hidden />
        <p className="font-medium">{isSearch ? t.clients.emptySearch : t.clients.empty}</p>
        {!isSearch && (
          <Button className="h-11" onClick={onAdd}>
            <Plus className="h-4 w-4" aria-hidden /> {t.clients.addFirst}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function ClientRow({
  client,
  onOpenDetail,
  onEdit,
  onDeleted,
}: {
  client: ClientDto;
  onOpenDetail: () => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { t } = useLocale();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.delete(`/api/clients/${client.id}`);
      onDeleted();
    } catch (error) {
      setDeleteError(error instanceof ApiClientError ? error.message : t.errors.generic);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Card
      className="cursor-pointer transition-colors hover:bg-accent/40"
      onClick={onOpenDetail}
    >
      <CardContent className="flex items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="truncate font-medium">{client.name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {[client.email, client.phone].filter(Boolean).join(" · ") || "—"}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11"
              aria-label={`Actions for ${client.name}`}
              onClick={(event) => event.stopPropagation()}
            >
              <MoreVertical className="h-4 w-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="h-11" onClick={onEdit}>
              <Pencil className="h-4 w-4" aria-hidden /> {t.common.edit}
            </DropdownMenuItem>
            <DropdownMenuItem className="h-11 text-destructive" onClick={() => setConfirmOpen(true)}>
              <Trash2 className="h-4 w-4" aria-hidden /> {t.common.delete}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </CardContent>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.common.delete}?</DialogTitle>
            <DialogDescription>{t.clients.deleteConfirm}</DialogDescription>
          </DialogHeader>
          {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="h-11" onClick={() => setConfirmOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="destructive" className="h-11" onClick={handleDelete} disabled={deleting}>
              {deleting ? t.common.loading : t.common.delete}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function ClientDetailDialog({
  clientId,
  onOpenChange,
}: {
  clientId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLocale();
  const detail = useAsyncData<ClientDetailResponse>(
    () => (clientId ? api.get<ClientDetailResponse>(`/api/clients/${clientId}`) : Promise.reject(new Error("no client"))),
    [clientId]
  );

  return (
    <Dialog open={Boolean(clientId)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{detail.data?.client.name ?? t.common.loading}</DialogTitle>
        </DialogHeader>
        {detail.loading && (
          <div className="space-y-2" aria-hidden>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}
        {detail.data && (
          <div className="space-y-4">
            <dl className="space-y-1 text-sm">
              {detail.data.client.email && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t.clients.email}</dt>
                  <dd>{detail.data.client.email}</dd>
                </div>
              )}
              {detail.data.client.phone && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t.clients.phone}</dt>
                  <dd>{detail.data.client.phone}</dd>
                </div>
              )}
              {detail.data.client.address && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t.clients.address}</dt>
                  <dd className="text-right">{detail.data.client.address}</dd>
                </div>
              )}
              {detail.data.client.taxId && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t.clients.taxId}</dt>
                  <dd>{detail.data.client.taxId}</dd>
                </div>
              )}
            </dl>

            <div className="flex items-center justify-between rounded-md bg-muted p-3 text-sm">
              <span className="text-muted-foreground">{t.clients.approvedTotal}</span>
              <span className="font-semibold">{formatUsd(detail.data.approvedTotal)}</span>
            </div>

            <div>
              <p className="mb-2 text-sm font-medium">{t.clients.documents}</p>
              {detail.data.quotes.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.clients.noDocuments}</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {detail.data.quotes.map((quote) => (
                    <li key={quote.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{quote.number}</p>
                        {quote.title && <p className="truncate text-muted-foreground">{quote.title}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge
                          variant={quote.status === "APPROVED" ? "default" : "secondary"}
                        >
                          {quote.status}
                        </Badge>
                        <span>{formatUsd(quote.total)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ClientsView() {
  const { t } = useLocale();
  const [searchInput, setSearchInput] = useState("");
  const [sort, setSort] = useState<SortKey>("name");
  const search = useDebouncedValue(searchInput, 300);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<ClientDto | null>(null);
  const [detailClientId, setDetailClientId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const list = useAsyncData<ClientListResponse>(
    () =>
      api.get<ClientListResponse>(
        `/api/clients?search=${encodeURIComponent(search)}&sort=${sort}`
      ),
    [search, sort]
  );

  const clients = useMemo(() => list.data?.clients ?? [], [list.data]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t.clients.title}</h1>
          <p className="text-sm text-muted-foreground">{t.clients.subtitle}</p>
        </div>
        <Button className="h-11" onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden /> {t.clients.addClient}
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Input
          type="search"
          className="h-11"
          placeholder={t.clients.searchPlaceholder}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          aria-label={t.common.search}
        />
        <div className="flex gap-2">
          <Button
            variant={sort === "name" ? "secondary" : "ghost"}
            className="h-11"
            onClick={() => setSort("name")}
          >
            {t.clients.sortName}
          </Button>
          <Button
            variant={sort === "createdAt" ? "secondary" : "ghost"}
            className="h-11"
            onClick={() => setSort("createdAt")}
          >
            {t.clients.sortNewest}
          </Button>
        </div>
      </div>

      {actionError && <p className="text-sm text-destructive">{actionError}</p>}

      {list.loading && <ClientsSkeleton />}
      {list.error && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.data && clients.length === 0 && (
        <EmptyState searchQuery={search} onAdd={() => setAddOpen(true)} />
      )}
      {clients.length > 0 && (
        <div className="space-y-2">
          {clients.map((client) => (
            <ClientRow
              key={client.id}
              client={client}
              onOpenDetail={() => setDetailClientId(client.id)}
              onEdit={() => setEditing(client)}
              onDeleted={() => {
                setActionError(null);
                list.reload();
              }}
            />
          ))}
        </div>
      )}

      <ClientFormDialog
        open={addOpen || Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) {
            setAddOpen(false);
            setEditing(null);
          }
        }}
        client={editing ?? undefined}
        onSaved={() => list.reload()}
      />

      <ClientDetailDialog clientId={detailClientId} onOpenChange={(open) => !open && setDetailClientId(null)} />
    </div>
  );
}
