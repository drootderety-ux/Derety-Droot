"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/components/locale-provider";
import { api, ApiClientError } from "@/lib/api-client";
import { isAppLocale, type AppLocale } from "@/lib/i18n";

interface MeResponse {
  user: { id: string; email: string; locale: string; emailVerifiedAt?: string | null };
}

const LOCALES: { value: AppLocale; labelKey: "languageEn" | "languageRu" }[] = [
  { value: "en", labelKey: "languageEn" },
  { value: "ru", labelKey: "languageRu" },
];

export function AccountSettingsView() {
  const { t } = useLocale();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [locale, setLocale] = useState<AppLocale>("en");
  const [email, setEmail] = useState("");
  const [emailVerified, setEmailVerified] = useState<boolean | null>(null);
  const [localeSaved, setLocaleSaved] = useState(false);
  const [localeSaving, setLocaleSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);

  async function reload() {
    try {
      const data = await api.get<MeResponse>("/api/me");
      setLocale(isAppLocale(data.user.locale) ? data.user.locale : "en");
      setEmail(data.user.email);
      setEmailVerified(data.user.emailVerifiedAt != null ? Boolean(data.user.emailVerifiedAt) : null);
      setLoading(false);
    } catch (error) {
      setLoadError(error instanceof ApiClientError ? error.message : t.errors.generic);
      setLoading(false);
    }
  }

  if (loading && !loadError) void reload();

  async function changeLocale(next: AppLocale) {
    setLocaleSaving(true);
    setLocaleSaved(false);
    try {
      await api.patch("/api/account/locale", { locale: next });
      setLocale(next);
      setLocaleSaved(true);
      // The layout reads User.locale per request — a refresh picks the new dictionary.
      router.refresh();
    } catch (error) {
      setLoadError(error instanceof ApiClientError ? error.message : t.errors.generic);
    } finally {
      setLocaleSaving(false);
    }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);

    if (newPassword.length < 8) {
      setPasswordError(t.auth.passwordHint);
      return;
    }

    setPasswordSaving(true);
    try {
      await api.post("/api/account/password", { currentPassword, newPassword });
      setPasswordSaved(true);
      setCurrentPassword("");
      setNewPassword("");
    } catch (error) {
      if (error instanceof ApiClientError && error.code === "WRONG_CURRENT_PASSWORD") {
        setPasswordError(t.settings.account.passwordWrongCurrent);
      } else {
        setPasswordError(error instanceof ApiClientError ? error.message : t.errors.generic);
      }
    } finally {
      setPasswordSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-56 w-full" />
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

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t.settings.account.title}</h1>
        <p className="text-sm text-muted-foreground">{t.settings.account.subtitle}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t.settings.account.sectionLanguage}</CardTitle>
          <CardDescription>{t.settings.account.sectionLanguageHint}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.settings.account.sectionLanguage}>
            {LOCALES.map(({ value, labelKey }) => (
              <Button
                key={value}
                type="button"
                variant={locale === value ? "secondary" : "outline"}
                className="h-11"
                role="radio"
                aria-checked={locale === value}
                disabled={localeSaving}
                onClick={() => value !== locale && void changeLocale(value)}
              >
                {t.settings.account[labelKey]}
              </Button>
            ))}
          </div>
          {localeSaved ? <p className="text-sm text-green-700">{t.settings.account.languageSaved}</p> : null}
          {email ? <p className="text-sm text-muted-foreground">{email}</p> : null}
          {emailVerified === false ? (
            <p className="text-xs text-amber-700">{t.settings.account.emailNotVerified}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t.settings.account.sectionPassword}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={changePassword} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="current-password">{t.settings.account.currentPassword}</Label>
                <Input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  className="h-11"
                  required
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-password">{t.settings.account.newPassword}</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  className="h-11"
                  required
                  minLength={8}
                  aria-describedby="new-password-hint"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
                <p id="new-password-hint" className="text-xs text-muted-foreground">
                  {t.settings.account.passwordHint}
                </p>
              </div>
            </div>
            {passwordError ? (
              <p role="alert" className="text-sm text-destructive">
                {passwordError}
              </p>
            ) : null}
            {passwordSaved ? (
              <p className="text-sm text-green-700">{t.settings.account.passwordChanged}</p>
            ) : null}
            <Button type="submit" className="h-11" disabled={passwordSaving}>
              {passwordSaving ? t.common.loading : t.common.save}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
