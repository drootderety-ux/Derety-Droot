/**
 * Logo validation by file content (owner review item 2): SVG is rejected
 * outright — its sanitizer was bypassable (<svg/onload=…>, javascript: URLs)
 * — so only PNG and JPEG are accepted, verified by magic bytes, never by
 * extension or MIME header (both attacker-controlled).
 */

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export type LogoFormat = "png" | "jpg";

export type LogoCheck =
  | { ok: true; format: LogoFormat }
  | { ok: false; code: "LOGO_BAD_TYPE" | "LOGO_TOO_LARGE" | "LOGO_EMPTY" };

/** PNG: 89 50 4E 47 0D 0A 1A 0A. JPEG: FF D8 FF. */
function detectFormat(bytes: Buffer): LogoFormat | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  return null;
}

/**
 * Content-based logo validation: magic bytes decide the format, 2 MB caps
 * the size. Used by the upload route; the error codes map to localized
 * messages in the settings UI.
 */
export function checkLogoBytes(bytes: Buffer): LogoCheck {
  if (bytes.length === 0) return { ok: false, code: "LOGO_EMPTY" };
  if (bytes.length > MAX_LOGO_BYTES) return { ok: false, code: "LOGO_TOO_LARGE" };
  const format = detectFormat(bytes);
  if (!format) return { ok: false, code: "LOGO_BAD_TYPE" };
  return { ok: true, format };
}
