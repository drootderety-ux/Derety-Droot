/**
 * Client IP extraction with trusted-proxy awareness.
 *
 * `X-Forwarded-For: client, proxy1, proxy2` — every element except the last
 * can be written by the client itself or by an untrusted hop, so trusting
 * the first element is trivially spoofable (the owner review rejected the
 * old `xff.split(",")[0]` behavior).
 *
 * TRUSTED_PROXY_COUNT (default 0): how many reverse proxies sit in front of
 * the app and are known to append the real socket address to XFF. We take
 * the element `TRUSTED_PROXY_COUNT` positions from the END of the chain —
 * the value the left-most trusted proxy received on its socket.
 * - With TRUSTED_PROXY_COUNT=0 the XFF header is not trusted at all: the
 *   value would be fully attacker-controlled. Callers fall back to the
 *   socket address (see serverClientIp) or "unknown".
 * - Existing rows keep the IPs stored under the old scheme; there is no
 *   data migration — only reads use this logic.
 */

export const TRUSTED_PROXY_COUNT = Number(process.env.TRUSTED_PROXY_COUNT ?? "0");

/**
 * The IP to trust, given the XFF chain. Returns null when nothing in the
 * chain can be trusted (TRUSTED_PROXY_COUNT = 0) or the chain is too short
 * for the configured count.
 */
export function trustedForwardedIp(xff: string | null | undefined, trustedProxyCount: number = TRUSTED_PROXY_COUNT): string | null {
  if (!xff || trustedProxyCount < 1) return null;
  const parts = xff.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
  const index = parts.length - trustedProxyCount;
  if (index < 0 || index >= parts.length) return null;
  return parts[index];
}

/**
 * The request's client IP for storage/limits: the trusted XFF element when
 * proxies are configured, otherwise the raw socket address. `socketAddress`
 * comes from the server adapter (Next exposes it on `req.socket` in Node
 * runtime); pass null when unavailable.
 */
export function clientIpFromRequest(req: Request, socketAddress: string | null): string | null {
  const forwarded = trustedForwardedIp(req.headers.get("x-forwarded-for"));
  return forwarded ?? (socketAddress && socketAddress.length > 0 ? socketAddress : null);
}

/** Full XFF chain minus trusted proxies — same rule as trustedForwardedIp, for tests/logging. */
export function allTrustedForwardedIps(xff: string | null | undefined, trustedProxyCount: number = TRUSTED_PROXY_COUNT): string[] {
  if (!xff || trustedProxyCount < 1) return [];
  const parts = xff.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.slice(Math.max(0, parts.length - trustedProxyCount));
}
