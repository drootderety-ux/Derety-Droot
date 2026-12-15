"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiClientError } from "@/lib/api-client";
import type { CatalogListResponse } from "@/lib/directory-types";
import { useLocale } from "@/components/locale-provider";
import type { EditorItem } from "@/lib/quote-form";

export interface QuoteItemRowProps {
  item: EditorItem;
  taxMode: "NONE" | "EXCLUSIVE" | "INCLUSIVE";
  lineTotal: number; // minor units
  canMoveUp: boolean;
  canMoveDown: boolean;
  onChange: (patch: Partial<Omit<EditorItem, "key">>) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

interface CatalogSuggestion {
  id: string;
  name: string;
  unit: string | null;
  unitPrice: number; // minor units
  taxRate: number | null;
}

function CatalogNameInput({ item, onChange }: { item: EditorItem; onChange: QuoteItemRowProps["onChange"] }) {
  const { t } = useLocale();
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  function handleNameChange(value: string) {
    onChange({ name: value });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const query = value.trim();
    if (query.length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    // Autocomplete against the price list (GET /api/catalog?search=); picking a
    // suggestion fills unit/price/tax, every field stays editable (FR-9, ТЗ §6.4).
    debounceRef.current = setTimeout(() => {
      api
        .get<CatalogListResponse>(`/api/catalog?search=${encodeURIComponent(query)}`)
        .then((data) => {
          setSuggestions(data.items.slice(0, 6));
          setOpen(true);
        })
        .catch((caught: unknown) => {
          if (caught instanceof ApiClientError && caught.isUnauthorized) return;
          setError(t.errors.network);
        });
    }, 250);
  }

  return (
    <div className="relative">
      <Input
        value={item.name}
        onChange={(event) => handleNameChange(event.target.value)}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        placeholder={t.quotes.itemNamePlaceholder}
        maxLength={200}
        aria-label={t.quotes.itemName}
        className="h-9"
      />
      {open && suggestions.length > 0 ? (
        <ul className="absolute z-20 mt-1 w-full rounded-md border border-border bg-background shadow-lg">
          {suggestions.map((suggestion) => (
            <li key={suggestion.id}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm hover:bg-accent"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange({
                    name: suggestion.name,
                    unit: suggestion.unit ?? "",
                    unitPrice: (suggestion.unitPrice / 100).toFixed(2),
                    taxRate: suggestion.taxRate === null ? "" : String(suggestion.taxRate),
                  });
                  setOpen(false);
                }}
              >
                <span className="font-medium">{suggestion.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  {((suggestion.unitPrice / 100).toFixed(2))} USD
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

/** One editable row of the quote items table. */
export function QuoteItemRow({
  item,
  taxMode,
  lineTotal,
  canMoveUp,
  canMoveDown,
  onChange,
  onMoveUp,
  onMoveDown,
  onRemove,
}: QuoteItemRowProps) {
  const { t } = useLocale();
  const section = item.isSection;
  const cellClass = useMemo(() => (section ? "bg-muted/50" : ""), [section]);

  return (
    <div className={`grid grid-cols-[1fr_auto] items-start gap-2 rounded-md border border-border p-2 md:grid-cols-[24px_1fr_64px_88px_72px_72px_88px_auto] md:border-0 md:p-0 ${cellClass}`}>
      {/* Mobile action buttons live in the left rail on desktop */}
      <div className="hidden flex-col md:flex">
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
          aria-label={t.quotes.moveUp}
          disabled={!canMoveUp}
          onClick={onMoveUp}
        >
          <ArrowUp className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
          aria-label={t.quotes.moveDown}
          disabled={!canMoveDown}
          onClick={onMoveDown}
        >
          <ArrowDown className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="min-w-0">
        {section ? (
          <Input
            value={item.name}
            onChange={(event) => onChange({ name: event.target.value })}
            placeholder={t.quotes.sectionTitle}
            maxLength={200}
            aria-label={t.quotes.sectionTitle}
            className="h-9 font-semibold"
          />
        ) : (
          <CatalogNameInput item={item} onChange={onChange} />
        )}
      </div>

      {section ? (
        <div className="col-span-2 flex justify-end gap-1 md:col-span-1">
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t.quotes.moveUp} onClick={onMoveUp} disabled={!canMoveUp}>
            <ArrowUp className="h-4 w-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={t.quotes.moveDown} onClick={onMoveDown} disabled={!canMoveDown}>
            <ArrowDown className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      ) : (
        <>
          <Input
            value={item.unit}
            onChange={(event) => onChange({ unit: event.target.value })}
            placeholder="—"
            maxLength={50}
            aria-label={t.quotes.unit}
            className="h-9"
          />
          <Input
            value={item.quantity}
            onChange={(event) => onChange({ quantity: event.target.value })}
            inputMode="decimal"
            aria-label={t.quotes.quantity}
            className="h-9 text-right"
          />
          <Input
            value={item.unitPrice}
            onChange={(event) => onChange({ unitPrice: event.target.value })}
            inputMode="decimal"
            aria-label={t.quotes.price}
            className="h-9 text-right"
          />
          <Input
            value={item.discountPercent}
            onChange={(event) => onChange({ discountPercent: event.target.value })}
            inputMode="decimal"
            aria-label={t.quotes.discountPercent}
            className="h-9 text-right"
          />
          {taxMode === "NONE" ? null : (
            <Input
              value={item.taxRate}
              onChange={(event) => onChange({ taxRate: event.target.value })}
              inputMode="decimal"
              placeholder={t.quotes.taxRatePlaceholder}
              aria-label={t.quotes.taxRate}
              className="h-9 text-right"
            />
          )}
        </>
      )}

      <div className="flex items-center justify-between gap-2 md:justify-end">
        <span className="text-sm tabular-nums md:w-24 md:text-right" aria-label={t.quotes.amount}>
          {(lineTotal / 100).toFixed(2)}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-destructive"
          aria-label={t.quotes.remove}
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
