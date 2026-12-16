/**
 * Absolute origin for links the server hands out (public share links, PDF
 * render targets). Prefers proxy headers, falls back to the request URL.
 * APP_URL overrides everything (single-deployment setups).
 *
 * Owner review round 3: in production the request Host is never trusted.
 * A forged Host header behind a misconfigured proxy would point PDF renders
 * (Chromium follows it) and email links at an attacker's origin — so on
 * production APP_URL is MANDATORY: it wins when set, and without it this
 * fails fast and loud (a clear console error and a 500) instead of quietly
 * building links from untrusted headers. Dev keeps the header fallback so
 * local runs work without configuration.
 */

export function requestOrigin(req: Request): string {
  const configured = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/$/, "");

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "APP_URL is required in production: set it to the public site origin " +
        "(e.g. https://quotes.example.com). Refusing to build links/PDF render " +
        "URLs from request headers — a spoofed Host would redirect PDF renders " +
        "and email links to an attacker-controlled origin."
    );
  }

  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}
