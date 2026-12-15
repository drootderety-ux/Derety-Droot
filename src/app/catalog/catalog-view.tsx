"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, MoreVertical, Package, Pencil, Plus } from "lucide-react";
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
import { formatUsd, type CatalogItemDto, type CatalogListResponse } from "@/lib/directory-types";
import { useLocale } from "@/components/locale-provider";
import { CatalogFormDialog } from "./catalog-form-dialog";

const FREE_CATALOG_LIMIT = 20; // mirrors PRICING.FREE.maxCatalogItems for the banner; enforcement is server-side

function CatalogSkeleton() {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: 6 }).map((_, index) => (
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

function EmptyState({ searchQuery, showArchived, onAdd }: { searchQuery: string; showArchived: boolean; onAdd: () => void }) {
  const { t } = useLocale();
  const isFiltered = searchQuery.length > 0 || showArchived;
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <Package className="h-10 w-10 text-muted-foreground" aria-hidden />
        <p className="font-medium">{isFiltered ? t.catalog.emptySearch : t.catalog.empty}</p>
        {!isFiltered && (
          <Button className="h-11" onClick={onAdd}>
            <Plus className="h-4 w-4" aria-hidden /> {t.catalog.addFirst}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function CatalogRow({
  item,
  onEdit,
  onChanged,
  onError,
}: {
  item: CatalogItemDto;
  onEdit: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);

  async function toggleArchive() {
    setBusy(true);
    try {
      await api.patch(`/api/catalog/${item.id}`, { isArchived: !item.isArchived });
      onChanged();
    } catch (error) {
      onError(error instanceof ApiClientError ? error.message : t.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardContent className="flex items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="truncate font-medium">{item.name}</p>
            {item.isArchived && <Badge variant="muted">{t.catalog.archivedBadge}</Badge>}
          </div>
          <p className="truncate text-sm text-muted-foreground">
            {[item.category, item.unit].filter(Boolean).join(" · ") || "—"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="font-medium">{formatUsd(item.unitPrice)}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11"
                aria-label={`Actions for ${item.name}`}
                disabled={busy}
              >
                <MoreVertical className="h-4 w-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem className="h-11" onClick={onEdit}>
                <Pencil className="h-4 w-4" aria-hidden /> {t.common.edit}
              </DropdownMenuItem>
              <DropdownMenuItem className="h-11" onClick={toggleArchive}>
                {item.isArchived ? (
                  <>
                    <ArchiveRestore className="h-4 w-4" aria-hidden /> {t.common.restore}
                  </>
                ) : (
                  <>
                    <Archive className="h-4 w-4" aria-hidden /> {t.common.archive}
                  </>
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </CardContent>
    </Card>
  );
}

export function CatalogView() {
  const { t } = useLocale();
  const [searchInput, setSearchInput] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const search = useDebouncedValue(searchInput, 300);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogItemDto | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const list = useAsyncData<CatalogListResponse>(
    () =>
      api.get<CatalogListResponse>(
        `/api/catalog?search=${encodeURIComponent(search)}&archived=${showArchived}`
      ),
    [search, showArchived]
  );

  const items = useMemo(() => list.data?.items ?? [], [list.data]);

  // The banner is informational; the authoritative check happens in POST /api/catalog.
  const isFreePlan = items.length >= FREE_CATALOG_LIMIT && !showArchived;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t.catalog.title}</h1>
          <p className="text-sm text-muted-foreground">{t.catalog.subtitle}</p>
        </div>
        <Button className="h-11" onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden /> {t.catalog.addItem}
        </Button>
      </div>

      {isFreePlan && (
        <div className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span>{t.catalog.usageBanner(items.length, FREE_CATALOG_LIMIT)}</span>
          <Link href="/pricing" className="h-11 leading-[44px] font-medium underline sm:h-auto sm:leading-normal">
            Upgrade to Pro
          </Link>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <Input
          type="search"
          className="h-11"
          placeholder={t.catalog.searchPlaceholder}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          aria-label={t.common.search}
        />
        <div className="flex gap-2">
          <Button
            variant={!showArchived ? "secondary" : "ghost"}
            className="h-11"
            onClick={() => setShowArchived(false)}
          >
            {t.catalog.filterActive}
          </Button>
          <Button
            variant={showArchived ? "secondary" : "ghost"}
            className="h-11"
            onClick={() => setShowArchived(true)}
          >
            {t.catalog.filterArchived}
          </Button>
        </div>
      </div>

      {actionError && <p className="text-sm text-destructive">{actionError}</p>}

      {list.loading && <CatalogSkeleton />}
      {list.error && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.data && items.length === 0 && (
        <EmptyState searchQuery={search} showArchived={showArchived} onAdd={() => setAddOpen(true)} />
      )}
      {items.length > 0 && (
        <div className="space-y-2">
          {items.map((item) => (
            <CatalogRow
              key={item.id}
              item={item}
              onEdit={() => setEditing(item)}
              onChanged={() => {
                setActionError(null);
                list.reload();
              }}
              onError={setActionError}
            />
          ))}
        </div>
      )}

      <CatalogFormDialog
        open={addOpen || Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) {
            setAddOpen(false);
            setEditing(null);
          }
        }}
        item={editing ?? undefined}
        onSaved={() => list.reload()}
      />
    </div>
  );
}
