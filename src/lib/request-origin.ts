/**
 * Absolute origin for links the server hands out (public share links, PDF
 * render targets). Prefers proxy headers, falls back to the request URL.
 * APP_URL overrides everything (single-deployment setups).
 */

export function requestOrigin(req: Request): string {
  const configured = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/$/, "");

  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}
