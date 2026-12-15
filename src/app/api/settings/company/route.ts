import { prisma } from "@/lib/prisma";
import { apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { companyProfileUpdateSchema } from "@/lib/validation";

export async function GET() {
  try {
    const { userId } = await requireUserId();
    const profile = await prisma.companyProfile.findUnique({ where: { userId } });
    return Response.json({ profile });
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
