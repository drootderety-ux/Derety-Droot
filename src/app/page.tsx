import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { auth } from "@/auth";
import { getAppStrings } from "@/lib/i18n";

/** Signed-in users land on the dashboard; the marketing page stays public. */
export default async function LandingPage() {
  if (await auth()) redirect("/dashboard");

  // The landing is public: no signed-in user to resolve a locale from, so it
  // renders in the default en-US. Signed-in users never see it (redirect above).
  const t = getAppStrings(null);

  return (
    <main className="flex min-h-screen flex-col">
      <header className="container flex h-16 items-center justify-between">
        <div className="flex items-center gap-2 font-semibold">
          <FileText className="h-5 w-5 text-primary" aria-hidden />
          QuickQuote
        </div>
        <nav className="flex items-center gap-2">
          <Button variant="ghost" asChild>
            <Link href="/pricing">{t.landing.seePricing}</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/login">{t.landing.login}</Link>
          </Button>
          <Button asChild>
            <Link href="/signup">{t.landing.signup}</Link>
          </Button>
        </nav>
      </header>

      <section className="container grid flex-1 items-center gap-12 py-16 lg:grid-cols-2">
        <div className="flex flex-col items-center gap-6 text-center lg:items-start lg:text-left">
          <h1 className="max-w-2xl text-4xl font-bold tracking-tight sm:text-5xl">{t.landing.offer}</h1>
          <p className="max-w-xl text-lg text-muted-foreground">{t.landing.offerSub}</p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button size="lg" className="h-12" asChild>
              <Link href="/signup">{t.landing.cta}</Link>
            </Button>
            <Button size="lg" variant="outline" className="h-12" asChild>
              <Link href="/pricing">{t.landing.seePricing}</Link>
            </Button>
          </div>
        </div>

        {/* Static document preview — what the client sees on the public link. */}
        <div className="mx-auto w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
          <div className="flex items-center justify-between border-b pb-4">
            <div>
              <p className="font-semibold">{t.landing.previewTitle}</p>
              <p className="text-xs text-muted-foreground">QuickQuote</p>
            </div>
            <div className="h-10 w-10 rounded bg-primary/10" aria-hidden />
          </div>
          <ul className="space-y-3 py-4 text-sm">
            {[t.landing.previewLine1, t.landing.previewLine2, t.landing.previewLine3].map((line) => (
              <li key={line} className="flex items-center justify-between gap-4">
                <span>{line}</span>
                <span className="tabular-nums text-muted-foreground">$—</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t pt-4 font-medium">
            <span>{t.landing.previewTotal}</span>
            <span className="tabular-nums">$—</span>
          </div>
          <Button className="mt-6 h-11 w-full" aria-disabled>
            {t.landing.previewApprove}
          </Button>
        </div>
      </section>
    </main>
  );
}
