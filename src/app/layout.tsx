import type { Metadata } from "next";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isAppLocale, type AppLocale } from "@/lib/i18n";
import { LocaleProvider } from "@/components/locale-provider";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "QuickQuote — Quotes & Estimates",
    template: "%s",
  },
  description: "Create, brand, and send quotes and estimates for your small business.",
  icons: { icon: "/favicon.svg" },
};

/** The signed-in user's UI locale (default en) — read once per request. */
export async function getLocale(): Promise<AppLocale> {
  const userId = (await auth())?.user?.id;
  if (!userId) return "en";
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { locale: true } });
  return isAppLocale(user?.locale) ? user.locale : "en";
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale}>
      <body className="min-h-screen font-sans">
        <LocaleProvider locale={locale}>
          <Providers>{children}</Providers>
        </LocaleProvider>
      </body>
    </html>
  );
}
