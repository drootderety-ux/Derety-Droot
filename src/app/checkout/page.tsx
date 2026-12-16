import { redirect } from "next/navigation";
import { getActivePageUser } from "@/lib/page-auth";
import { getPaypalConfig, isMockBillingEnabled } from "@/lib/billing/config";
import { PRICING } from "@/config/pricing";
import { CheckoutView } from "./checkout-view";

export const metadata = {
  title: "Checkout — QuickQuote",
};

function isPurchasablePlan(plan: string | null): plan is "PRO_MONTHLY" | "PRO_ANNUAL" {
  return plan === "PRO_MONTHLY" || plan === "PRO_ANNUAL";
}

/**
 * One-time payment page (Change #1). PayPal JS SDK runs on the client with
 * the public client id; secrets stay server-side. Mock mode replaces the
 * buttons with a "simulate payment" control for keyless dev and smoke tests.
 */
export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: { plan?: string };
}) {
  // Same session recheck as the API routes (owner review round 4).
  const userId = await getActivePageUser();
  if (!userId) redirect("/login");

  const planParam = searchParams.plan ?? null;
  if (!isPurchasablePlan(planParam)) redirect("/pricing");
  const plan = PRICING[planParam];

  const config = getPaypalConfig();
  return (
    <CheckoutView
      planId={planParam}
      priceCents={plan.priceCents}
      periodDays={plan.periodDays}
      paypalClientId={config?.clientId ?? null}
      mockEnabled={isMockBillingEnabled()}
    />
  );
}
