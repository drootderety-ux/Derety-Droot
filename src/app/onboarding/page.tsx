import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActivePageUser } from "@/lib/page-auth";
import { getAppStrings } from "@/lib/i18n";
import { CompanySettingsView } from "@/app/settings/company/company-settings-view";

/** First-run setup: the company profile doubles as onboarding for new accounts. */
export default async function OnboardingPage() {
  // Same session recheck as the API routes (owner review round 4).
  const userId = await getActivePageUser();
  if (!userId) redirect("/login");

  // Server component: resolve the signed-in user's locale for the heading.
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { locale: true } });
  const t = getAppStrings(user?.locale);

  return (
    <main className="container mx-auto max-w-3xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">{t.onboarding.title}</h1>
      <p className="mb-6 text-sm text-muted-foreground">{t.onboarding.subtitle}</p>
      <CompanySettingsView />
    </main>
  );
}
