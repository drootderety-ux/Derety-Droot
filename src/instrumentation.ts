/**
 * Fail-fast startup check (owner review round 3): in production APP_URL is
 * mandatory — PDF renders and email links must come from the configured
 * origin, never from request headers. Crashing at boot with a clear log
 * line beats a deployment that quietly serves attacker-controlled Host
 * headers. requestOrigin enforces the same rule per request (dev keeps its
 * header fallback); this catches a misconfigured deployment immediately.
 */
export async function register() {
  // Node.js server runtime only (no edge, no build phase — `next build`
  // would otherwise fail for pipelines that do not set APP_URL).
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  if (process.env.NODE_ENV === "production" && !process.env.APP_URL && !process.env.NEXT_PUBLIC_APP_URL) {
    console.error(
      "FATAL: APP_URL is required in production. Set it to the public site " +
        "origin (e.g. https://quotes.example.com) — see .env.example and the " +
        "README \"Deployment\" section."
    );
    throw new Error("APP_URL is required in production (see the log above).");
  }
}
