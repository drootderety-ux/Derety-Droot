/** @type {import('next').NextConfig} */

/**
 * Security headers (owner review item 5). Applied to every route via the
 * global headers() array.
 *
 * CSP compromise, documented: Next.js App Router injects inline bootstrap
 * scripts into the HTML, which requires 'unsafe-inline' in script-src.
 * Nonces/hashes would need middleware that rewrites every document
 * response; for the MVP the protection still comes from the rest of the
 * policy (no remote script origins, object-src 'none', frame-ancestors
 * deny). This tradeoff is also stated in README "Security headers".
 */
const CSP_PARTS = [
  "default-src 'self'",
  // 'unsafe-inline': Next's inline bootstrap scripts (see comment above).
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // PayPal checkout loads the SDK and its iframe from these origins.
  // 'unsafe-inline' is required here too: script-src-elem, when present,
  // overrides script-src for <script> elements, so without it Next's inline
  // bootstrap scripts are blocked and pages break with CSP errors.
  "script-src-elem 'self' 'unsafe-inline' https://www.paypal.com https://www.sandbox.paypal.com https://www.paypalobjects.com",
  "frame-src https://www.paypal.com https://www.sandbox.paypal.com",
  "connect-src 'self' https://www.paypal.com https://www.sandbox.paypal.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP_PARTS.join("; ") },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // src/instrumentation.ts — fail-fast check that APP_URL is set in
    // production (owner review round 3).
    instrumentationHook: true,
    // Playwright launches a real browser from the PDF route; it must stay a
    // runtime require, not be bundled by the Next server compiler.
    serverComponentsExternalPackages: ["playwright"],
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
