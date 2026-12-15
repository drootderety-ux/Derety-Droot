"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiClientError } from "@/lib/api-client";
import type { CatalogItemDto } from "@/lib/directory-types";
import { useLocale } from "@/components/locale-provider";

interface CatalogFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item?: CatalogItemDto;
  onSaved: (item: CatalogItemDto) => void;
}

interface FormState {
  name: string;
  description: string;
  unit: string;
  unitPrice: string; // dollars, user-facing
  taxRate: string; // percent, user-facing
  category: string;
}

function toFormState(item?: CatalogItemDto): FormState {
  return {
    name: item?.name ?? "",
    description: item?.description ?? "",
    unit: item?.unit ?? "",
    unitPrice: item ? (item.unitPrice / 100).toFixed(2) : "",
    taxRate: item?.taxRate != null ? String(item.taxRate) : "",
    category: item?.category ?? "",
  };
}

/** "12.5" -> 1250 cents; invalid input -> null (blocked client-side, re-validated server-side). */
export function parseDollarsToCents(input: string): number | null {
  const trimmed = input.trim().replace("$", "");
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export function CatalogFormDialog({ open, onOpenChange, item, onSaved }: CatalogFormDialogProps) {
  const { t } = useLocale();
  const isEdit = Boolean(item);
  const [form, setForm] = useState<FormState>(() => toFormState(item));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (field: keyof FormState) => (value: string) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFieldError(null);
    setSubmitError(null);

    if (!form.name.trim()) {
      setFieldError("Name is required");
      return;
    }
    const unitPriceCents = parseDollarsToCents(form.unitPrice);
    if (unitPriceCents === null) {
      setFieldError("Enter a valid price, e.g. 12.50");
      return;
    }
    const taxRate = form.taxRate.trim() ? Number(form.taxRate) : null;
    if (taxRate !== null && (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100)) {
      setFieldError("Tax rate must be between 0 and 100");
      return;
    }

    const payload = {
      name: form.name,
      description: form.description,
      unit: form.unit,
      unitPrice: unitPriceCents / 100, // API takes dollars, stores cents
      taxRate,
      category: form.category,
    };

    setSaving(true);
    try {
      const saved = isEdit
        ? api.patch<{ item: CatalogItemDto }>(`/api/catalog/${item!.id}`, payload)
        : api.post<{ item: CatalogItemDto }>("/api/catalog", payload);
      const { item: savedItem } = await saved;
      onSaved(savedItem);
      onOpenChange(false);
      if (!isEdit) setForm(toFormState());
    } catch (error) {
      setSubmitError(error instanceof ApiClientError ? error.message : t.errors.generic);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setForm(toFormState(item));
          setFieldError(null);
          setSubmitError(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? t.catalog.editItem : t.catalog.addItem}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="catalog-name">{t.catalog.name} *</Label>
            <Input
              id="catalog-name"
              className="h-11"
              maxLength={200}
              value={form.name}
              onChange={(event) => set("name")(event.target.value)}
              aria-invalid={Boolean(fieldError)}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="catalog-description">{t.catalog.description}</Label>
            <Textarea
              id="catalog-description"
              maxLength={500}
              value={form.description}
              onChange={(event) => set("description")(event.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="catalog-price">{t.catalog.unitPrice} *</Label>
              <Input
                id="catalog-price"
                className="h-11"
                inputMode="decimal"
                placeholder="0.00"
                value={form.unitPrice}
                onChange={(event) => set("unitPrice")(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="catalog-unit">{t.catalog.unit}</Label>
              <Input
                id="catalog-unit"
                className="h-11"
                placeholder="hour, sq ft, unit…"
                maxLength={50}
                value={form.unit}
                onChange={(event) => set("unit")(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="catalog-tax">{t.catalog.taxRateOptional}</Label>
              <Input
                id="catalog-tax"
                className="h-11"
                inputMode="decimal"
                placeholder="8.25"
                value={form.taxRate}
                onChange={(event) => set("taxRate")(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="catalog-category">{t.catalog.category}</Label>
              <Input
                id="catalog-category"
                className="h-11"
                maxLength={100}
                value={form.category}
                onChange={(event) => set("category")(event.target.value)}
              />
            </div>
          </div>

          {fieldError && <p className="text-sm text-destructive">{fieldError}</p>}
          {submitError && <p className="text-sm text-destructive">{submitError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" className="h-11" disabled={saving}>
              {saving ? t.common.loading : t.common.save}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
