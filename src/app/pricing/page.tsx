import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { auth } from "@/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { PRICING, UNLIMITED, type PlanDefinition } from "@/config/pricing";

function formatPrice(priceCents: number): string {
  return priceCents === 0 ? "$0" : `$${priceCents / 100}`;
}

function formatPeriod(periodDays: number): string {
  if (periodDays === 0) return "forever";
  return `per ${periodDays} days`;
}

function planName(plan: PlanDefinition): string {
  return plan.id === "FREE" ? "Free" : plan.id === "PRO_MONTHLY" ? "Pro Monthly" : "Pro Annual";
}

function LimitValue({ value }: { value: number | null }) {
  return (
    <span className="inline-flex items-center gap-1">
      {value === UNLIMITED ? (
        <>
          <Check className="h-4 w-4 text-primary" aria-hidden /> Unlimited
        </>
      ) : (
        value
      )}
    </span>
  );
}

function ViewNotifications({ enabled }: { enabled: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      {enabled ? (
        <>
          <Check className="h-4 w-4 text-primary" aria-hidden /> Yes
        </>
      ) : (
        <>
          <Minus className="h-4 w-4" aria-hidden /> No
        </>
      )}
    </span>
  );
}

function PlanCta({ plan, isLoggedIn }: { plan: PlanDefinition; isLoggedIn: boolean }) {
  if (plan.id === "FREE") {
    return (
      <Button className="w-full" variant="outline" asChild>
        <Link href={isLoggedIn ? "/dashboard" : "/signup"}>{isLoggedIn ? "Included" : "Start free"}</Link>
      </Button>
    );
  }
  // One-time purchase, not a subscription: buying again stacks another period.
  return (
    <Button className="w-full" asChild>
      <Link href={`/checkout?plan=${plan.id}`}>{isLoggedIn ? "Upgrade" : "Get started"}</Link>
    </Button>
  );
}

export default async function PricingPage() {
  const session = await auth();
  const isLoggedIn = Boolean(session?.user?.id);
  const plans = [PRICING.FREE, PRICING.PRO_MONTHLY, PRICING.PRO_ANNUAL];

  return (
    <main className="container flex min-h-screen flex-col items-center justify-center gap-10 py-16">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Simple one-time pricing</h1>
        <p className="mt-2 text-muted-foreground">
          No subscriptions, no auto-renewal. Pay once, use the plan period.
        </p>
        {/* Change #1: monetization is one-time PayPal payments only. */}
        <p className="mt-1 text-sm text-muted-foreground" lang="ru">
          Разовый платёж. Без автопродления.
        </p>
      </div>

      <div className="grid w-full max-w-5xl gap-6 md:grid-cols-3">
        {plans.map((plan) => (
          <Card key={plan.id} className={plan.id === "PRO_MONTHLY" ? "border-primary shadow-md" : undefined}>
            <CardHeader>
              <CardTitle>{planName(plan)}</CardTitle>
              <CardDescription>
                {formatPrice(plan.priceCents)} {formatPeriod(plan.periodDays)}
                {plan.id !== "FREE" ? (
                  <span className="mt-1 block text-xs">
                    One-time payment. No auto-renewal.{" "}
                    <span lang="ru">Разовый платёж, без автопродления.</span>
                  </span>
                ) : null}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Quotes per month</span>
                <LimitValue value={plan.maxQuotesPerMonth} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Price list items</span>
                <LimitValue value={plan.maxCatalogItems} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Clients</span>
                <LimitValue value={plan.maxClients} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Templates</span>
                <LimitValue value={plan.maxTemplates} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Watermark on PDF</span>
                <span>{plan.watermark ? "Yes" : "No"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">View notifications</span>
                <ViewNotifications enabled={plan.viewNotifications} />
              </div>
            </CardContent>
            <CardFooter>
              <PlanCta plan={plan} isLoggedIn={isLoggedIn} />
            </CardFooter>
          </Card>
        ))}
      </div>

      <p className="max-w-xl text-center text-sm text-muted-foreground">
        Have a promo code? Enter it on the payment page — extra days are added to your Pro period, and percent
        discounts reduce the amount.{" "}
        <span lang="ru">Промокод вводится на странице оплаты: дни добавляются к периоду Pro, проценты уменьшают сумму.</span>
      </p>
    </main>
  );
}
