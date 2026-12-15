import type { Metadata } from "next";
import { getLocale } from "@/lib/get-locale";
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
