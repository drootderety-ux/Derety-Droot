import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getActivePageUser } from "@/lib/page-auth";
import { AppShell } from "@/components/app-shell";
import { DashboardView } from "./dashboard-view";

export const metadata = {
  title: "Dashboard — QuickQuote",
};

/**
 * Home after login (ТЗ §4.5). The server only guards the session — the data
 * comes from the API routes so filters and pagination stay client-driven.
 */
export default async function DashboardPage() {
  // Same session recheck as the API routes (owner review round 4).
  const userId = await getActivePageUser();
  if (!userId) redirect("/login");

  return (
    <AppShell>
      <main className="container mx-auto max-w-5xl px-4 py-8">
        <Suspense fallback={null}>
          <DashboardView />
        </Suspense>
      </main>
    </AppShell>
  );
}
