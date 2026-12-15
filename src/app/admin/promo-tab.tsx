"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsyncData } from "@/hooks/use-async-data";
import { api, ApiClientError } from "@/lib/api-client";
import { useLocale } from "@/components/locale-provider";

interface AdminPromo {
  id: string;
  code: string;
  type: "EXTRA_DAYS" | "PERCENT_OFF";
  value: number;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
}

interface PromoResponse {
  promoCodes: AdminPromo[];
  total: number;
}

const EMPTY_FORM = { code: "", type: "EXTRA_DAYS" as AdminPromo["type"], value: "10", maxUses: "", expiresAt: "", isActive: true };

export function PromoTab() {
  const { t } = useLocale();
  const { data, error, loading, reload } = useAsyncData<PromoResponse>(
    () => api.get<PromoResponse>("/api/admin/promo-codes"),
    []
  );
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminPromo | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [actionError, setActionError] = useState<string | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setActionError(null);
    setFormOpen(true);
  }

  function openEdit(promo: AdminPromo) {
    setEditing(promo);
    setForm({
      code: promo.code,
      type: promo.type,
      value: String(promo.value),
      maxUses: promo.maxUses === null ? "" : String(promo.maxUses),
      expiresAt: promo.expiresAt ? promo.expiresAt.slice(0, 10) : "",
      isActive: promo.isActive,
    });
    setActionError(null);
    setFormOpen(true);
  }

  async function submit() {
    setActionError(null);
    const maxUses = form.maxUses === "" ? null : Number.parseInt(form.maxUses, 10);
    const payload = {
      code: form.code,
      type: form.type,
      value: Number.parseInt(form.value, 10),
      maxUses: maxUses !== null && Number.isFinite(maxUses) ? maxUses : null,
      expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59Z`).toISOString() : null,
      isActive: form.isActive,
    };
    try {
      if (editing) {
        await api.patch(`/api/admin/promo-codes/${editing.id}`, payload);
      } else {
        await api.post("/api/admin/promo-codes", payload);
      }
      setFormOpen(false);
      reload();
    } catch (submitError) {
      setActionError(submitError instanceof ApiClientError ? submitError.message : t.admin.saveFailed);
    }
  }

  async function toggleActive(promo: AdminPromo) {
    setActionError(null);
    try {
      await api.patch(`/api/admin/promo-codes/${promo.id}`, { isActive: !promo.isActive });
      reload();
    } catch (toggleError) {
      setActionError(toggleError instanceof ApiClientError ? toggleError.message : t.admin.updateFailed);
    }
  }

  async function remove(promo: AdminPromo) {
    setActionError(null);
    try {
      await api.delete(`/api/admin/promo-codes/${promo.id}`);
      reload();
    } catch (deleteError) {
      setActionError(deleteError instanceof ApiClientError ? deleteError.message : t.admin.deleteFailed);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{t.admin.promoHint}</p>
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" aria-hidden /> {t.admin.newPromo}
        </Button>
      </div>

      {actionError ? (
        <p className="text-sm text-destructive" role="alert">
          {actionError}
        </p>
      ) : null}

      {loading ? (
        <div className="space-y-2" aria-hidden>
          {Array.from({ length: 4 }).map((_, index) => (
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
      ) : data && data.promoCodes.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">{t.admin.noPromo}</CardContent>
        </Card>
      ) : data ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">{t.admin.colCode}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colType}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colValue}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colUsedMax}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colExpires}</th>
                <th className="px-4 py-2 font-medium">{t.admin.colActive}</th>
                <th className="px-4 py-2 font-medium sr-only">{t.admin.colActions}</th>
              </tr>
            </thead>
            <tbody>
              {data.promoCodes.map((promo) => (
                <tr key={promo.id} className="border-b last:border-b-0">
                  <td className="px-4 py-2 font-mono">{promo.code}</td>
                  <td className="px-4 py-2">{promo.type}</td>
                  <td className="px-4 py-2 tabular-nums">{promo.type === "PERCENT_OFF" ? `${promo.value}%` : `+${promo.value}d`}</td>
                  <td className="px-4 py-2 tabular-nums">
                    {promo.usedCount} / {promo.maxUses ?? "∞"}
                  </td>
                  <td className="px-4 py-2 tabular-nums">{promo.expiresAt ? new Date(promo.expiresAt).toLocaleDateString() : "—"}</td>
                  <td className="px-4 py-2">{promo.isActive ? t.admin.yes : t.admin.no}</td>
                  <td className="px-4 py-2 text-right">
                    <span className="flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(promo)}>
                        {t.admin.edit}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => toggleActive(promo)}>
                        {promo.isActive ? t.admin.disable : t.admin.enable}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => remove(promo)}>
                        {t.admin.delete}
                      </Button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <Dialog open={formOpen} onOpenChange={(open) => (open ? undefined : setFormOpen(false))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? t.admin.editPromo(editing.code) : t.admin.newPromoTitle}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="promo-code">{t.admin.promoCode}</Label>
              <Input
                id="promo-code"
                value={form.code}
                onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })}
                placeholder="SPRING2027"
                maxLength={40}
                disabled={editing !== null}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="promo-type">{t.admin.promoType}</Label>
                <select
                  id="promo-type"
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                  value={form.type}
                  onChange={(event) => setForm({ ...form, type: event.target.value as AdminPromo["type"] })}
                >
                  <option value="EXTRA_DAYS">EXTRA_DAYS</option>
                  <option value="PERCENT_OFF">PERCENT_OFF</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="promo-value">{form.type === "PERCENT_OFF" ? t.admin.promoValuePercent : t.admin.promoValueDays}</Label>
                <Input
                  id="promo-value"
                  inputMode="numeric"
                  value={form.value}
                  onChange={(event) => setForm({ ...form, value: event.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="promo-max">{t.admin.promoMaxUses}</Label>
                <Input
                  id="promo-max"
                  inputMode="numeric"
                  value={form.maxUses}
                  onChange={(event) => setForm({ ...form, maxUses: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="promo-expires">{t.admin.promoExpires}</Label>
                <Input
                  id="promo-expires"
                  type="date"
                  value={form.expiresAt}
                  onChange={(event) => setForm({ ...form, expiresAt: event.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="promo-active"
                type="checkbox"
                checked={form.isActive}
                onChange={(event) => setForm({ ...form, isActive: event.target.checked })}
              />
              <Label htmlFor="promo-active">{t.admin.promoActive}</Label>
            </div>
            {actionError ? (
              <p className="text-sm text-destructive" role="alert">
                {actionError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setFormOpen(false)}>
                {t.common.cancel}
              </Button>
              <Button onClick={submit}>{editing ? t.admin.save : t.admin.create}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
