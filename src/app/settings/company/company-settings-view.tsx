"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiClientError } from "@/lib/api-client";
import { en } from "@/lib/i18n/en";

interface CompanyProfileDto {
  companyName: string;
  legalName: string | null;
  taxId: string | null;
  licenseNumber: string | null;
  regNumber: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  pageSize: "LETTER" | "A4";
  documentLocale: "en" | "ru";
}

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
  pageSize: "LETTER",
  documentLocale: "en",
};

type FormState = typeof EMPTY_FORM;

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
    pageSize: profile.pageSize ?? "LETTER",
    documentLocale: profile.documentLocale ?? "en",
  };
}

export function CompanySettingsView() {
  const [profile, setProfile] = useState<CompanyProfileDto | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ profile: CompanyProfileDto | null }>("/api/settings/company")
      .then((data) => {
        if (cancelled) return;
        setProfile(data.profile);
        setForm(toFormState(data.profile));
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof ApiClientError ? error.message : en.errors.generic
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const set = (field: keyof FormState) => (value: string) => {
    setSaved(false);
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFieldError(null);
    setSaveError(null);
    setSaved(false);

    if (!form.companyName.trim()) {
      setFieldError("Company name is required");
      return;
    }

    setSaving(true);
    try {
      const { profile: savedProfile } = await api.patch<{ profile: CompanyProfileDto }>(
        "/api/settings/company",
        form
      );
      setProfile(savedProfile);
      setForm(toFormState(savedProfile));
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof ApiClientError ? error.message : en.errors.generic);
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
            {en.common.retry}
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{en.settings.company.title}</h1>
        <p className="text-sm text-muted-foreground">{en.settings.company.subtitle}</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Company</CardTitle>
            <CardDescription>Appears on your quotes and estimates.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="company-name">Company name *</Label>
              <Input
                id="company-name"
                className="h-11"
                value={form.companyName}
                onChange={(event) => set("companyName")(event.target.value)}
                aria-invalid={Boolean(fieldError)}
              />
              {fieldError && <p className="text-sm text-destructive">{fieldError}</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-legal">Legal name</Label>
                <Input
                  id="company-legal"
                  className="h-11"
                  value={form.legalName}
                  onChange={(event) => set("legalName")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-reg">Registration number</Label>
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
                <Label htmlFor="company-taxid">Tax ID (EIN)</Label>
                <Input
                  id="company-taxid"
                  className="h-11"
                  value={form.taxId}
                  onChange={(event) => set("taxId")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-license">{en.settings.company.licenseNumber}</Label>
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
            <CardTitle className="text-base">Contacts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="company-address">Address</Label>
              <Input
                id="company-address"
                className="h-11"
                value={form.address}
                onChange={(event) => set("address")(event.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="company-phone">Phone</Label>
                <Input
                  id="company-phone"
                  type="tel"
                  className="h-11"
                  value={form.phone}
                  onChange={(event) => set("phone")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company-email">Email</Label>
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
              <Label htmlFor="company-website">Website</Label>
              <Input
                id="company-website"
                type="url"
                className="h-11"
                placeholder="https://…"
                value={form.website}
                onChange={(event) => set("website")(event.target.value)}
              />
            </div>

          {/* Document defaults (Изменение ТЗ №1): PDF page size + document language. */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="company-page-size">PDF page size</Label>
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
              <Label htmlFor="company-document-locale">Document language</Label>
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
        {saved && <p className="text-sm text-green-700">{en.settings.company.saved}</p>}

        <div className="flex justify-end">
          <Button type="submit" className="h-11" disabled={saving}>
            {saving ? en.common.loading : en.common.save}
          </Button>
        </div>
      </form>
    </div>
  );
}
