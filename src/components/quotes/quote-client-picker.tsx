"use client";

import { useState } from "react";
import { Plus, Search, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiClientError } from "@/lib/api-client";
import type { ClientListResponse } from "@/lib/directory-types";
import { useLocale } from "@/components/locale-provider";
import type { EditorClient } from "@/lib/quote-form";

interface QuoteClientPickerProps {
  selected: EditorClient | null;
  onSelect: (client: EditorClient | null) => void;
}

/** Client combobox with server search + quick add (FR-11) reusing POST /api/clients. */
export function QuoteClientPicker({ selected, onSelect }: QuoteClientPickerProps) {
  const { t } = useLocale();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<EditorClient[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  async function runSearch(query: string) {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.get<ClientListResponse>(`/api/clients?search=${encodeURIComponent(query)}`);
      setResults(data.clients.map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone })));
    } catch (error) {
      setLoadError(error instanceof ApiClientError ? error.message : t.errors.generic);
    } finally {
      setLoading(false);
    }
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setSearch("");
      void runSearch("");
    }
  }

  return (
    <div className="space-y-2">
      {selected ? (
        <Card>
          <CardContent className="flex items-center justify-between gap-3 p-3">
            <div className="flex min-w-0 items-center gap-3">
              <UserRound className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{selected.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[selected.email, selected.phone].filter(Boolean).join(" · ") || "—"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button variant="ghost" size="sm" className="h-9" onClick={() => handleOpenChange(true)}>
                {t.common.edit}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                aria-label={t.common.cancel}
                onClick={() => onSelect(null)}
              >
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Button variant="outline" className="h-11 w-full justify-start" onClick={() => handleOpenChange(true)}>
          <Search className="h-4 w-4" aria-hidden /> {t.quotes.clientPlaceholder}
        </Button>
      )}

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.quotes.client}</DialogTitle>
            <DialogDescription>{selected ? selected.name : t.quotes.clientNone}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex gap-2">
              <Input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  void runSearch(event.target.value);
                }}
                placeholder={t.quotes.clientPlaceholder}
                aria-label={t.quotes.client}
              />
              <Button variant="outline" className="h-10 shrink-0" onClick={() => setQuickAddOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden /> {t.quotes.newClient}
              </Button>
            </div>

            {loadError ? <p className="text-sm text-destructive">{loadError}</p> : null}
            {loading ? (
              <div className="space-y-2" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded-md bg-muted" />
                ))}
              </div>
            ) : results.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">{t.clients.empty}</p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-y-auto">
                {results.map((client) => (
                  <li key={client.id}>
                    <button
                      type="button"
                      className="w-full rounded-md px-3 py-2 text-left hover:bg-accent"
                      onClick={() => {
                        onSelect(client);
                        setOpen(false);
                      }}
                    >
                      <p className="text-sm font-medium">{client.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {[client.email, client.phone].filter(Boolean).join(" · ") || "—"}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <QuickAddClientDialog
        open={quickAddOpen}
        onOpenChange={setQuickAddOpen}
        onCreated={(client) => {
          onSelect(client);
          setQuickAddOpen(false);
          setOpen(false);
        }}
      />
    </div>
  );
}

function QuickAddClientDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (client: EditorClient) => void;
}) {
  const { t } = useLocale();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    if (!name.trim()) {
      setError(t.clients.nameRequired);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const data = await api.post<{ client: { id: string; name: string; email: string | null; phone: string | null } }>(
        "/api/clients",
        { name: name.trim(), email: email.trim(), phone: phone.trim() }
      );
      onCreated({ id: data.client.id, name: data.client.name, email: data.client.email, phone: data.client.phone });
      setName("");
      setEmail("");
      setPhone("");
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : t.errors.generic);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.quotes.newClient}</DialogTitle>
          <DialogDescription>{t.clients.subtitle}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="quick-client-name">{t.quotes.quickAddName} *</Label>
            <Input id="quick-client-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="quick-client-email">{t.quotes.quickAddEmail}</Label>
            <Input id="quick-client-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="quick-client-phone">{t.quotes.quickAddPhone}</Label>
            <Input id="quick-client-phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <Button className="h-11 w-full" disabled={saving || !name.trim()} onClick={handleCreate}>
            {saving ? t.common.loading : t.common.save}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
