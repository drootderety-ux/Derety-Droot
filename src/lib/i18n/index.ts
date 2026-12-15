/**
 * App-level i18n (Этап 7). The signed-in user's locale (User.locale, default
 * "en") picks the UI dictionary; document/public-page strings stay in
 * ./document.ts — they follow the per-profile documentLocale, not the session.
 *
 * Dictionaries are plain objects typed as AppStrings, so a missing or extra
 * key in any locale is a compile error. Components read the locale through
 * useLocale() (client) or getServerLocale() (server components).
 */

import { en } from "./en";
import { ru } from "./ru";

export type AppLocale = "en" | "ru";

export const APP_LOCALES: AppLocale[] = ["en", "ru"];

/**
 * The en dictionary is the shape of truth; literal string types are widened
 * to string so the ru dictionary (same keys, same function signatures)
 * satisfies the type without matching English text. Functions pass through
 * unchanged so call signatures survive.
 */
type Widen<T> = T extends string
  ? string
  : T extends (...args: never[]) => unknown
    ? T
    : { [K in keyof T]: Widen<T[K]> };

export type AppStrings = Widen<typeof en>;

const DICTIONARIES: Record<AppLocale, AppStrings> = { en, ru: ru as AppStrings };

export function isAppLocale(value: unknown): value is AppLocale {
  return value === "en" || value === "ru";
}

export function getAppStrings(locale: string | null | undefined): AppStrings {
  return isAppLocale(locale) ? DICTIONARIES[locale] : DICTIONARIES.en;
}

/** BCP47 tag for Intl formatters — the app has exactly two locales. */
export function intlLocale(locale: string | null | undefined): string {
  return isAppLocale(locale) && locale === "ru" ? "ru-RU" : "en-US";
}

/** Date formatting for the signed-in user's locale (UTC, matches the MVP clock). */
export function formatDate(locale: string | null | undefined, iso: string | Date): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(
    typeof iso === "string" ? new Date(iso) : iso
  );
}

/** Date+time formatting for the signed-in user's locale (UTC). */
export function formatDateTime(locale: string | null | undefined, iso: string | Date): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(typeof iso === "string" ? new Date(iso) : iso);
}

/** Month label ("December 2026") for the signed-in user's locale (UTC). */
export function formatMonth(locale: string | null | undefined, period: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${period}-01T00:00:00Z`)
  );
}

/** USD amounts keep US formatting for both locales — the currency is USD. */
export function formatMoney(locale: string | null | undefined, cents: number): string {
  return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: "USD" }).format(cents / 100);
}
