/**
 * Absolute origin for links the server hands out (public share links, email
 * links). Prefers proxy headers, falls back to the request URL.
 * APP_URL overrides everything (single-deployment setups).
 * PDF renders are different: Chromium fetches the print page over the
 * internal container address (pdfRenderBaseUrl below), not this origin.
 *
 * Owner review round 3: in production the request Host is never trusted.
 * A forged Host header behind a misconfigured proxy would point email links
 * at an attacker's origin — so on production APP_URL is MANDATORY: it wins
 * when set, and without it this fails fast and loud (a clear console error
 * and a 500) instead of quietly building links from untrusted headers. Dev
 * keeps the header fallback so local runs work without configuration.
 */

export function requestOrigin(req: Request): string {
  const configured = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/$/, "");

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "APP_URL is required in production: set it to the public site origin " +
        "(e.g. https://quotes.example.com). Refusing to build links from " +
        "request headers — a spoofed Host would redirect email links to an " +
        "attacker-controlled origin. PDF renders use the internal address " +
        "(PDF_RENDER_BASE_URL, default http://localhost:3000)."
    );
  }

  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

/**
 * Base URL Chromium fetches the print page from (the PDF render target).
 * Stage 16: the render browser runs in the SAME container as the app, so it
 * must use the internal address — on a server the container often cannot
 * reach its own public URL (DNS, TLS, firewall), which broke PDF export
 * there. The public APP_URL keeps its other jobs: public share links and
 * email links (see requestOrigin above). PDF_RENDER_BASE_URL overrides the
 * default for unusual setups (e.g. a separate renderer container); there is
 * no security trade-off — no request header or user input flows into this
 * value, so the Host-spoofing concern that requestOrigin guards against
 * does not apply here.
 */
export function pdfRenderBaseUrl(): string {
  return (process.env.PDF_RENDER_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

/** The internal URL Chromium opens to render a document into a PDF. */
export function printPageRenderUrl(quoteId: string): string {
  return `${pdfRenderBaseUrl()}/print/${quoteId}`;
}

