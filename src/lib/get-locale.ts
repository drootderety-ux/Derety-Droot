import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isAppLocale, type AppLocale } from "@/lib/i18n";

/** The signed-in user's UI locale (default en) — read once per request. */
export async function getLocale(): Promise<AppLocale> {
  const userId = (await auth())?.user?.id;
  if (!userId) return "en";
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { locale: true } });
  return isAppLocale(user?.locale) ? user.locale : "en";
}
