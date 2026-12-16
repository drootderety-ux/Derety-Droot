import { redirect } from "next/navigation";
import { getActivePageUser } from "@/lib/page-auth";
import { AppShell } from "@/components/app-shell";
import { BillingSettingsView } from "./billing-settings-view";

export const metadata = {
  title: "Billing — QuickQuote",
};

/** Payment history and current Pro status (Change #1). */
export default async function BillingSettingsPage() {
  // Same session recheck as the API routes (owner review round 4).
  const userId = await getActivePageUser();
  if (!userId) redirect("/login");

  return <AppShell><BillingSettingsView /></AppShell>;
}
