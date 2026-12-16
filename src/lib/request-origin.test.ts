import { afterEach, describe, expect, it } from "vitest";
import { requestOrigin } from "@/lib/request-origin";

/**
 * Owner review round 3: APP_URL is mandatory in production — the request
 * Host must never be trusted for link/PDF-render building there. Dev keeps
 * the header fallback for local convenience.
 */

const ENV_KEYS = ["APP_URL", "NEXT_PUBLIC_APP_URL", "NODE_ENV"] as const;

function withEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>, fn: () => void): void {
  // vitest's node env types NODE_ENV readonly; we only swap it for the call.
  const env = process.env as Record<string, string | undefined>;
  const saved = new Map(ENV_KEYS.map((key) => [key, env[key]]));
  try {
    for (const key of ENV_KEYS) delete env[key];
    for (const [key, value] of Object.entries(values)) {
      if (value !== undefined) env[key] = value;
    }
    fn();
  } finally {
    for (const key of ENV_KEYS) delete env[key];
    for (const [key, value] of saved) {
      if (value !== undefined) env[key] = value;
    }
  }
}

function requestWith(headers: Record<string, string>): Request {
  return new Request("http://internal-host:3000/api/whatever", { headers });
}

describe("requestOrigin", () => {
  afterEach(() => {
    withEnv({}, () => {});
  });

  it("production: without APP_URL it refuses loudly instead of trusting headers", () => {
    withEnv({ NODE_ENV: "production" }, () => {
      expect(() => requestOrigin(requestWith({ host: "evil.example.com" }))).toThrowError(/APP_URL is required/);
    });
  });

  it("production: APP_URL wins regardless of any request headers", () => {
    withEnv({ NODE_ENV: "production", APP_URL: "https://quotes.example.com" }, () => {
      const origin = requestOrigin(
        requestWith({ host: "evil.example.com", "x-forwarded-host": "evil.example.com", "x-forwarded-proto": "https" })
      );
      expect(origin).toBe("https://quotes.example.com");
    });
  });

  it("production: NEXT_PUBLIC_APP_URL also satisfies the requirement", () => {
    withEnv({ NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://public.example.com" }, () => {
      expect(requestOrigin(requestWith({}))).toBe("https://public.example.com");
    });
  });

  it("dev: falls back to x-forwarded-host then host (local convenience)", () => {
    withEnv({ NODE_ENV: "development" }, () => {
      expect(requestOrigin(requestWith({ "x-forwarded-host": "proxy.local", "x-forwarded-proto": "https" }))).toBe(
        "https://proxy.local"
      );
      expect(requestOrigin(requestWith({ host: "localhost:3000" }))).toBe("http://localhost:3000");
    });
  });

  it("dev: APP_URL still overrides the headers", () => {
    withEnv({ NODE_ENV: "development", APP_URL: "http://localhost:3000/" }, () => {
      expect(requestOrigin(requestWith({ host: "other.local" }))).toBe("http://localhost:3000");
    });
  });
});
