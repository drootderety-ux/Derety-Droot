/**
 * Pure mapping from the profile's page size to Playwright pdf() options
 * (Изменение ТЗ №1: LETTER 8.5x11in with 0.6in margins / A4 with 15mm
 * margins). Kept side-effect-free so it is unit-testable without a browser.
 */

export type PageSize = "LETTER" | "A4";

export interface PdfMargin {
  top: string;
  bottom: string;
  left: string;
  right: string;
}

export interface PdfPageOptions {
  /** Explicit size in inches; set instead of `format` for LETTER. */
  width?: string;
  height?: string;
  /** Chromium paper format; used for A4. */
  format?: "A4";
  margin: PdfMargin;
}

export function pdfPageOptions(pageSize: string | null | undefined): PdfPageOptions {
  if (pageSize === "A4") {
    return {
      format: "A4",
      margin: { top: "15mm", bottom: "15mm", left: "15mm", right: "15mm" },
    };
  }
  // LETTER is the profile default; unknown values fall back to it.
  return {
    width: "8.5in",
    height: "11in",
    margin: { top: "0.6in", bottom: "0.6in", left: "0.6in", right: "0.6in" },
  };
}
