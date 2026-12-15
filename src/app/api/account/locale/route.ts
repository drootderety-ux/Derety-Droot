import { prisma } from "@/lib/prisma";
import { apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { localeSchema } from "@/lib/validation";

/** Persist the signed-in user's UI locale (Этап 7 i18n). */
export async function PATCH(req: Request) {
  try {
    const { userId } = await requireUserId();
    const { locale } = parseBodyOr400(await readJsonBody(req), localeSchema);

    const user = await prisma.user.update({
      where: { id: userId },
      data: { locale },
      select: { id: true, locale: true },
    });
    return Response.json({ user });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
