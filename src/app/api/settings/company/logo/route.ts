import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { sanitizeSvg } from "@/lib/sanitize-svg";

/**
 * Logo upload (ТЗ FR-3): PNG/JPG/SVG up to 2 MB, saved under
 * /public/uploads/<userId>/ and referenced by CompanyProfile.logoUrl.
 * SVG is sanitized (scripts stripped) before it is stored.
 */

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/svg+xml"]);

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
};

export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();

    const form = await req.formData().catch(() => {
      throw new ApiError(400, "INVALID_FORM", "Request body must be multipart form data.");
    });
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(400, "LOGO_FILE_REQUIRED", "Attach a logo file in the \"file\" field.");
    }
    if (!ALLOWED_MIME.has(file.type)) {
      throw new ApiError(400, "LOGO_BAD_TYPE", "Only PNG, JPG, or SVG files are allowed");
    }
    if (file.size > MAX_LOGO_BYTES) {
      throw new ApiError(400, "LOGO_TOO_LARGE", "File is larger than 2 MB");
    }
    if (file.size === 0) {
      throw new ApiError(400, "LOGO_EMPTY", "The file is empty.");
    }

    let bytes = Buffer.from(await file.arrayBuffer());
    if (file.type === "image/svg+xml") {
      bytes = Buffer.from(sanitizeSvg(bytes.toString("utf8")), "utf8");
    }

    const extension = EXTENSION_BY_MIME[file.type];
    const dir = path.join(process.cwd(), "public", "uploads", userId);
    await mkdir(dir, { recursive: true });
    // One logo per user: the fixed name replaces the previous file.
    const filename = `logo.${extension}`;
    await writeFile(path.join(dir, filename), bytes);

    const logoUrl = `/uploads/${userId}/${filename}`;
    await prisma.companyProfile.upsert({
      where: { userId },
      update: { logoUrl },
      create: { userId, companyName: "", logoUrl },
    });

    // Best-effort cleanup of a previous logo with a different extension.
    const otherExtensions = Object.values(EXTENSION_BY_MIME).filter((ext) => ext !== extension);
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
