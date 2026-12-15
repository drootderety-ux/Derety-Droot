import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { checkLogoBytes } from "@/lib/logo-validate";

/**
 * Logo upload (ТЗ FR-3, owner review item 2): PNG/JPG only, validated by
 * magic bytes — SVG is rejected outright (the old sanitizer was bypassable),
 * extensions and MIME headers are ignored as attacker-controlled. Files are
 * saved under /public/uploads/<userId>/ and referenced by
 * CompanyProfile.logoUrl.
 */

const ERROR_MESSAGES: Record<string, { en: string; ru: string }> = {
  LOGO_BAD_TYPE: { en: "Only PNG or JPG images are allowed", ru: "Разрешены только изображения PNG или JPG" },
  LOGO_TOO_LARGE: { en: "File is larger than 2 MB", ru: "Файл больше 2 МБ" },
  LOGO_EMPTY: { en: "The file is empty.", ru: "Файл пустой." },
};

function localizedMessage(code: string, acceptLanguage: string | null): string {
  const message = ERROR_MESSAGES[code];
  if (!message) return "Invalid file.";
  return acceptLanguage?.toLowerCase().startsWith("ru") ? message.ru : message.en;
}

export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();

    const form = await req.formData().catch(() => {
      throw new ApiError(400, "INVALID_FORM", "Request body must be multipart form data.");
    });
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(400, "LOGO_FILE_REQUIRED", 'Attach a logo file in the "file" field.');
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const check = checkLogoBytes(bytes);
    if (!check.ok) {
      throw new ApiError(400, check.code, localizedMessage(check.code, req.headers.get("accept-language")));
    }

    const dir = path.join(process.cwd(), "public", "uploads", userId);
    await mkdir(dir, { recursive: true });
    // One logo per user: the fixed name replaces the previous file.
    const filename = `logo.${check.format}`;
    await writeFile(path.join(dir, filename), bytes);

    const logoUrl = `/uploads/${userId}/${filename}`;
    await prisma.companyProfile.upsert({
      where: { userId },
      update: { logoUrl },
      create: { userId, companyName: "", logoUrl },
    });

    // Best-effort cleanup of a previous logo with a different extension.
    const otherExtensions = ["png", "jpg"].filter((ext) => ext !== check.format);
    void Promise.all(
      otherExtensions.map((ext) => unlink(path.join(dir, `logo.${ext}`)).catch(() => undefined))
    );

    return Response.json({ logoUrl });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE() {
  try {
    const { userId } = await requireUserId();
    await prisma.companyProfile.updateMany({ where: { userId }, data: { logoUrl: null } });
    return Response.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
