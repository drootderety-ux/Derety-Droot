import { prisma } from "@/lib/prisma";
import { apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { companyProfileUpdateSchema } from "@/lib/validation";
import { getEntitlements } from "@/config/pricing";

export async function GET() {
  try {
    const { userId } = await requireUserId();
    const [profile, user] = await Promise.all([
      prisma.companyProfile.findUnique({ where: { userId } }),
      prisma.user.findUnique({ where: { id: userId }, select: { plan: true, proUntil: true } }),
    ]);
    // Entitlements ride along for UI surfaces (Free watermark, limits) until
    // the dedicated /api/me endpoint lands in stage 5.
    const entitlements = getEntitlements(user ?? { plan: "FREE" });
    return Response.json({ profile, entitlements });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(req: Request) {
  try {
    const { userId } = await requireUserId();
    const input = parseBodyOr400(await readJsonBody(req), companyProfileUpdateSchema);

    const profile = await prisma.companyProfile.upsert({
      where: { userId },
      update: input,
      create: { userId, companyName: input.companyName },
    });
    return Response.json({ profile });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
