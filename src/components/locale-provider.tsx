"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { getAppStrings, intlLocale, type AppLocale, type AppStrings } from "@/lib/i18n";

interface LocaleContextValue {
  locale: AppLocale;
  t: AppStrings;
  intlTag: string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

/** Client-side provider: the locale comes from the server layout (User.locale). */
export function LocaleProvider({ locale, children }: { locale: AppLocale; children: ReactNode }) {
  const value = useMemo<LocaleContextValue>(
    () => ({ locale, t: getAppStrings(locale), intlTag: intlLocale(locale) }),
    [locale]
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

/** UI dictionary + locale for client components. Defaults to en outside a provider. */
export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (value) return value;
  return { locale: "en", t: getAppStrings("en"), intlTag: "en-US" };
}
