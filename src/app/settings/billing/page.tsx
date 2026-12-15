import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BillingSettingsView } from "./billing-settings-view";

export const metadata = {
  title: "Billing — QuickQuote",
};

/** Payment history and current Pro status (Change #1). */
export default async function BillingSettingsPage() {
  const userId = (await auth())?.user?.id;
  if (!userId) redirect("/login");

  return <AppShell><BillingSettingsView /></AppShell>;
}
