import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { auth } from "@/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { PRICING, UNLIMITED, type PlanDefinition } from "@/config/pricing";
import { getAppStrings, type AppStrings } from "@/lib/i18n";

function formatPrice(priceCents: number): string {
  return priceCents === 0 ? "$0" : `$${priceCents / 100}`;
}

function formatPeriod(periodDays: number, t: AppStrings): string {
  if (periodDays === 0) return t.pricing.forever;
  return t.pricing.perDays(periodDays);
}

function planName(plan: PlanDefinition, t: AppStrings): string {
  if (plan.id === "FREE") return t.pricing.planFree;
  return plan.id === "PRO_MONTHLY" ? t.pricing.planProMonthly : t.pricing.planProAnnual;
}

function LimitValue({ value, t }: { value: number | null; t: AppStrings }) {
  return (
    <span className="inline-flex items-center gap-1">
      {value === UNLIMITED ? (
        <>
          <Check className="h-4 w-4 text-primary" aria-hidden /> {t.pricing.unlimited}
        </>
      ) : (
        value
      )}
    </span>
  );
}

function ViewNotifications({ enabled, t }: { enabled: boolean; t: AppStrings }) {
  return (
    <span className="inline-flex items-center gap-1">
      {enabled ? (
        <>
          <Check className="h-4 w-4 text-primary" aria-hidden /> {t.pricing.yes}
        </>
      ) : (
        <>
          <Minus className="h-4 w-4" aria-hidden /> {t.pricing.no}
        </>
      )}
    </span>
  );
}

function PlanCta({ plan, isLoggedIn, t }: { plan: PlanDefinition; isLoggedIn: boolean; t: AppStrings }) {
  if (plan.id === "FREE") {
    return (
      <Button className="h-11 w-full" variant="outline" asChild>
        <Link href={isLoggedIn ? "/dashboard" : "/signup"}>{isLoggedIn ? t.pricing.included : t.pricing.startFree}</Link>
      </Button>
    );
  }
  // One-time purchase, not a subscription: buying again stacks another period.
  return (
    <Button className="h-11 w-full" asChild>
      <Link href={`/checkout?plan=${plan.id}`}>{isLoggedIn ? t.pricing.upgrade : t.pricing.getStarted}</Link>
    </Button>
  );
}

export default async function PricingPage() {
  const session = await auth();
  const isLoggedIn = Boolean(session?.user?.id);
  // Public page: anonymous visitors have no locale, so strings resolve to the
  // default en-US.
  const t = getAppStrings(null);
  const plans = [PRICING.FREE, PRICING.PRO_MONTHLY, PRICING.PRO_ANNUAL];

  return (
    <main className="container flex min-h-screen flex-col items-center justify-center gap-10 py-16">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t.pricing.title}</h1>
        <p className="mt-2 text-muted-foreground">{t.pricing.subtitle}</p>
      </div>

      <div className="grid w-full max-w-5xl gap-6 md:grid-cols-3">
        {plans.map((plan) => (
          <Card key={plan.id} className={plan.id === "PRO_MONTHLY" ? "border-primary shadow-md" : undefined}>
            <CardHeader>
              <CardTitle>{planName(plan, t)}</CardTitle>
              <CardDescription>
                {formatPrice(plan.priceCents)} {formatPeriod(plan.periodDays, t)}
                {plan.id !== "FREE" ? <span className="mt-1 block text-xs">{t.pricing.oneTimeNote}</span> : null}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t.pricing.limitQuotes}</span>
                <LimitValue value={plan.maxQuotesPerMonth} t={t} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t.pricing.limitCatalog}</span>
                <LimitValue value={plan.maxCatalogItems} t={t} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t.pricing.limitClients}</span>
                <LimitValue value={plan.maxClients} t={t} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t.pricing.limitTemplates}</span>
                <LimitValue value={plan.maxTemplates} t={t} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t.pricing.limitWatermark}</span>
                <span>{plan.watermark ? t.pricing.yes : t.pricing.no}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t.pricing.limitViewNotifications}</span>
                <ViewNotifications enabled={plan.viewNotifications} t={t} />
              </div>
            </CardContent>
            <CardFooter>
              <PlanCta plan={plan} isLoggedIn={isLoggedIn} t={t} />
            </CardFooter>
          </Card>
        ))}
      </div>

      <p className="max-w-xl text-center text-sm text-muted-foreground">{t.pricing.promoNote}</p>
    </main>
  );
}
