"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/components/locale-provider";
import { api, ApiClientError } from "@/lib/api-client";
import type { CompanyProfileDto } from "@/lib/directory-types";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_LOGO_TYPES = new Set(["image/png", "image/jpeg", "image/svg+xml"]);

const BRAND_COLORS = ["#4F46E5", "#0F172A", "#0E7490", "#15803D", "#B45309", "#BE123C", "#7C3AED", "#334155"];

const EMPTY_FORM = {
  companyName: "",
  legalName: "",
  taxId: "",
  licenseNumber: "",
  regNumber: "",
  address: "",
  phone: "",
  email: "",
  website: "",
  bankName: "",
  bankAccount: "",
  bankBic: "",
  corrAccount: "",
  brandColor: "#4F46E5",
  defaultTaxMode: "EXCLUSIVE",
  defaultTaxRate: "0",
  defaultTaxLabel: "Sales tax",
  defaultPaymentTerms: "",
  defaultValidityDays: "14",
  defaultNotes: "",
  numberPrefix: "QT",
  pageSize: "LETTER",
  documentLocale: "en",
} satisfies FormState;

type FormState = {
  companyName: string;
  legalName: string;
  taxId: string;
  licenseNumber: string;
  regNumber: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  bankName: string;
  bankAccount: string;
  bankBic: string;
  corrAccount: string;
  brandColor: string;
  defaultTaxMode: "NONE" | "EXCLUSIVE" | "INCLUSIVE";
  defaultTaxRate: string;
  defaultTaxLabel: string;
  defaultPaymentTerms: string;
  defaultValidityDays: string;
  defaultNotes: string;
  numberPrefix: string;
  pageSize: "LETTER" | "A4";
  documentLocale: "en" | "ru";
};

function toFormState(profile: CompanyProfileDto | null): FormState {
  if (!profile) return EMPTY_FORM;
  return {
    companyName: profile.companyName ?? "",
    legalName: profile.legalName ?? "",
    taxId: profile.taxId ?? "",
    licenseNumber: profile.licenseNumber ?? "",
    regNumber: profile.regNumber ?? "",
    address: profile.address ?? "",
    phone: profile.phone ?? "",
    email: profile.email ?? "",
    website: profile.website ?? "",
    bankName: profile.bankName ?? "",
    bankAccount: profile.bankAccount ?? "",
    bankBic: profile.bankBic ?? "",
    corrAccount: profile.corrAccount ?? "",
    brandColor: profile.brandColor ?? "#4F46E5",
    defaultTaxMode: profile.defaultTaxMode ?? "EXCLUSIVE",
    defaultTaxRate: String(profile.defaultTaxRate ?? 0),
    defaultTaxLabel: profile.defaultTaxLabel ?? "Sales tax",
    defaultPaymentTerms: profile.defaultPaymentTerms ?? "",
    defaultValidityDays: String(profile.defaultValidityDays ?? 14),
    defaultNotes: profile.defaultNotes ?? "",
    numberPrefix: profile.numberPrefix ?? "QT",
    pageSize: profile.pageSize ?? "LETTER",
    documentLocale: profile.documentLocale ?? "en",
  };
}

/** Client-side mirror of the zod checks on PATCH /api/settings/company. Returns a dictionary key or null. */
function validate(
  form: FormState
): "companyNameRequired" | "invalidEmail" | "invalidUrl" | "taxRate" | "validityDays" | "numberPrefix" | null {
  if (!form.companyName.trim()) return "companyNameRequired";
  if (form.email && !/^\S@+@\S+\.\S+$/.test(form.email.trim())) return "invalidEmail";
  if (form.website && !/^https?:\/\/.+/.test(form.website.trim())) return "invalidUrl";
  const rate = Number(form.defaultTaxRate);
  if (Number.isNaN(rate) || rate < 0 || rate > 100) return "taxRate";
  const days = Number(form.defaultValidityDays);
  if (!Number.isInteger(days) || days < 1 || days > 365) return "validityDays";
  if (!form.numberPrefix.trim()) return "numberPrefix";
  return null;
}

export function CompanySettingsView() {
  const { t } = useLocale();
  const [profile, setProfile] = useState<CompanyProfileDto | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ profile: CompanyProfileDto | null }>("/api/settings/company")
      .then((data) => {
        if (cancelled) return;
        setProfile(data.profile);
        setForm(toFormState(data.profile));
        setLogoUrl(data.profile?.logoUrl ?? null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof ApiClientError ? error.message : t.errors.generic);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (field: keyof FormState) => (value: string) => {
    setSaved(false);
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  async function uploadLogo(file: File) {
    setLogoError(null);
    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      setLogoError(t.settings.company.logoBadType);
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError(t.settings.company.logoTooLarge);
      return;
    }

    setLogoUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/settings/company/logo", { method: "POST", body });
      const data = (await response.json().catch(() => null)) as { logoUrl?: string; error?: { message: string } } | null;
      if (!response.ok) {
        setLogoError(data?.error?.message ?? t.settings.company.logoUploadFailed);
        return;
      }
      setLogoUrl(data?.logoUrl ?? null);
    } catch {
      setLogoError(t.settings.company.logoUploadFailed);
    } finally {
      setLogoUploading(false);
    }
  }

  async function removeLogo() {
    setLogoError(null);
    setLogoUploading(true);
    try {
      await api.delete("/api/settings/company/logo");
      setLogoUrl(null);
    } catch (error) {
      setLogoError(error instanceof ApiClientError ? error.message : t.settings.company.logoUploadFailed);
    } finally {
      setLogoUploading(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFieldError(null);
    setSaveError(null);
    setSaved(false);

    const invalidKey = validate(form);
    if (invalidKey) {
      setFieldError(sc[invalidKey]);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...form,
        defaultTaxRate: Number(form.defaultTaxRate),
        defaultValidityDays: Number(form.defaultValidityDays),
      };
      const { profile: savedProfile } = await api.patch<{ profile: CompanyProfileDto }>(
        "/api/settings/company",
        payload
      );
      setProfile(savedProfile);
      setForm(toFormState(savedProfile));
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof ApiClientError ? error.message : t.errors.generic);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (loadError) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="text-sm text-destructive">{loadError}</p>
          <Button variant="outline" className="h-11" onClick={() => window.location.reload()}>
            {t.common.retry}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const sc = t.settings.company;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{sc.title}</h1>
        <p className="text-sm text-muted-foreground">{sc.subtitle}</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{sc.sectionCompany}</CardTitle>
            <CardDescription>{sc.sectionCompanyHint}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="company-name">{sc.companyName} *</Label>
              <Input
                id="company-name"
                className="h-11"
                value={form.companyName}
                onChange={(event) => set("companyName")(event.target.value)}
                aria-invalid={fieldError === sc.companyNameRequired}
              />
              {fieldError === sc.companyNameRequired && (
                <p className="text-sm text-destructive">{sc.companyNameRequired}</p>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-legal">{sc.legalName}</Label>
                <Input
                  id="company-legal"
                  className="h-11"
                  value={form.legalName}
                  onChange={(event) => set("legalName")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-reg">{sc.regNumber}</Label>
                <Input
                  id="company-reg"
                  className="h-11"
                  value={form.regNumber}
                  onChange={(event) => set("regNumber")(event.target.value)}
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-taxid">{sc.taxId}</Label>
                <Input
                  id="company-taxid"
                  className="h-11"
                  value={form.taxId}
                  onChange={(event) => set("taxId")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-license">{sc.licenseNumber}</Label>
                <Input
                  id="company-license"
                  className="h-11"
                  value={form.licenseNumber}
                  onChange={(event) => set("licenseNumber")(event.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{sc.sectionContacts}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="company-address">{sc.address}</Label>
              <Input
                id="company-address"
                className="h-11"
                value={form.address}
                onChange={(event) => set("address")(event.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-phone">{sc.phone}</Label>
                <Input
                  id="company-phone"
                  type="tel"
                  className="h-11"
                  value={form.phone}
                  onChange={(event) => set("phone")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-email">{sc.email}</Label>
                <Input
                  id="company-email"
                  type="email"
                  className="h-11"
                  value={form.email}
                  onChange={(event) => set("email")(event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="company-website">{sc.website}</Label>
              <Input
                id="company-website"
                type="url"
                className="h-11"
                placeholder="https://…"
                value={form.website}
                onChange={(event) => set("website")(event.target.value)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{sc.sectionBank}</CardTitle>
            <CardDescription>{sc.sectionBankHint}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="company-bank-name">{sc.bankName}</Label>
              <Input
                id="company-bank-name"
                className="h-11"
                value={form.bankName}
                onChange={(event) => set("bankName")(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="company-bank-account">{sc.bankAccount}</Label>
              <Input
                id="company-bank-account"
                className="h-11"
                value={form.bankAccount}
                onChange={(event) => set("bankAccount")(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="company-bank-bic">{sc.bankBic}</Label>
              <Input
                id="company-bank-bic"
                className="h-11"
                value={form.bankBic}
                onChange={(event) => set("bankBic")(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="company-corr">{sc.corrAccount}</Label>
              <Input
                id="company-corr"
                className="h-11"
                value={form.corrAccount}
                onChange={(event) => set("corrAccount")(event.target.value)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{sc.sectionBranding}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>{sc.logo}</Label>
              <p className="text-xs text-muted-foreground">{sc.logoHint}</p>
              <div className="flex flex-wrap items-center gap-3">
                {logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- user-uploaded SVG/PNG, next/image optimization is not applicable
                  <img
                    src={logoUrl}
                    alt={form.companyName || sc.logo}
                    className="h-16 w-auto max-w-[200px] rounded-md border object-contain p-1"
                  />
                ) : null}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml"
                  className="hidden"
                  aria-hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadLogo(file);
                    event.target.value = "";
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  disabled={logoUploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {logoUploading
                    ? sc.logoUploading
                    : logoUrl
                      ? sc.logoReplace
                      : sc.logoUpload}
                </Button>
                {logoUrl ? (
                  <Button type="button" variant="ghost" className="h-11" disabled={logoUploading} onClick={() => void removeLogo()}>
                    {sc.logoRemove}
                  </Button>
                ) : null}
              </div>
              {logoError ? (
                <p role="alert" className="text-sm text-destructive">
                  {logoError}
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="company-brand-color">{sc.brandColor}</Label>
              <p className="text-xs text-muted-foreground">{sc.brandColorHint}</p>
              <div className="flex flex-wrap items-center gap-2">
                {BRAND_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={form.brandColor === color}
                    aria-label={`${sc.brandColor} ${color}`}
                    className={`h-11 w-11 rounded-md border-2 transition-transform hover:scale-105 ${
                      form.brandColor === color ? "ring-2 ring-ring ring-offset-2" : ""
                    }`}
                    style={{ backgroundColor: color }}
                    onClick={() => set("brandColor")(color)}
                  />
                ))}
                <Input
                  id="company-brand-color"
                  type="color"
                  className="h-11 w-20 cursor-pointer p-1"
                  value={form.brandColor}
                  onChange={(event) => set("brandColor")(event.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{sc.sectionDefaults}</CardTitle>
            <CardDescription>{sc.sectionDefaultsHint}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-currency">{sc.currency}</Label>
                <Input id="company-currency" className="h-11" value="USD — US Dollar" readOnly disabled />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-number-prefix">{sc.numberPrefix}</Label>
                <Input
                  id="company-number-prefix"
                  className="h-11"
                  value={form.numberPrefix}
                  onChange={(event) => set("numberPrefix")(event.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="company-tax-mode">{sc.taxMode}</Label>
                <select
                  id="company-tax-mode"
                  value={form.defaultTaxMode}
                  onChange={(event) => set("defaultTaxMode")(event.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="NONE">{sc.taxNone}</option>
                  <option value="EXCLUSIVE">{sc.taxExclusive}</option>
                  <option value="INCLUSIVE">{sc.taxInclusive}</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-tax-rate">{sc.taxRate}</Label>
                <Input
                  id="company-tax-rate"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  className="h-11"
                  value={form.defaultTaxRate}
                  onChange={(event) => set("defaultTaxRate")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-tax-label">{sc.taxLabel}</Label>
                <Input
                  id="company-tax-label"
                  className="h-11"
                  maxLength={100}
                  value={form.defaultTaxLabel}
                  onChange={(event) => set("defaultTaxLabel")(event.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-validity">{sc.validityDays}</Label>
                <Input
                  id="company-validity"
                  type="number"
                  min={1}
                  max={365}
                  className="h-11"
                  value={form.defaultValidityDays}
                  onChange={(event) => set("defaultValidityDays")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-payment-terms">{sc.paymentTerms}</Label>
                <Input
                  id="company-payment-terms"
                  className="h-11"
                  maxLength={2000}
                  value={form.defaultPaymentTerms}
                  onChange={(event) => set("defaultPaymentTerms")(event.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="company-default-notes">{sc.defaultNotes}</Label>
              <Textarea
                id="company-default-notes"
                className="min-h-20"
                maxLength={3000}
                value={form.defaultNotes}
                onChange={(event) => set("defaultNotes")(event.target.value)}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-page-size">{sc.pageSize}</Label>
                <select
                  id="company-page-size"
                  value={form.pageSize}
                  onChange={(event) => set("pageSize")(event.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="LETTER">LETTER (8.5×11 in, 0.6 in margins)</option>
                  <option value="A4">A4 (15 mm margins)</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-document-locale">{sc.documentLocale}</Label>
                <select
                  id="company-document-locale"
                  value={form.documentLocale}
                  onChange={(event) => set("documentLocale")(event.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="en">English</option>
                  <option value="ru">Русский</option>
                </select>
              </div>
            </div>
          </CardContent>
        </Card>

        {saveError && <p className="text-sm text-destructive">{saveError}</p>}
        {saved && <p className="text-sm text-green-700">{sc.saved}</p>}

        <div className="flex justify-end">
          <Button type="submit" className="h-11" disabled={saving}>
            {saving ? t.common.loading : t.common.save}
          </Button>
        </div>
      </form>
    </div>
  );
}
