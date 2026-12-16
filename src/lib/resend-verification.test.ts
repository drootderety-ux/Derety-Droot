/**
 * Outcome mapping for the shared resend-verification helper (owner review
 * round 4): 200 → the generic "link is on its way" note, 429 → the
 * rate-limit note (the endpoint rate-limits 3 per IP+email per hour), any
 * other status or a network failure → the generic error note.
 */
import { describe, expect, it, vi } from "vitest";

import { resendVerificationEmail } from "@/lib/resend-verification";

function fetchResponse(status: number): Response {
  return { status, ok: status >= 200 && status < 300 } as Response;
}

describe("resendVerificationEmail", () => {
  it("maps a 200 answer to SENT", async () => {
    const doFetch = vi.fn().mockResolvedValue(fetchResponse(200));
    expect(await resendVerificationEmail("a@b.co", doFetch)).toBe("SENT");
    expect(doFetch).toHaveBeenCalledWith(
      "/api/auth/resend-verification",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("maps the 429 rate limit to RATE_LIMITED, not to a success note", async () => {
    const doFetch = vi.fn().mockResolvedValue(fetchResponse(429));
    expect(await resendVerificationEmail("a@b.co", doFetch)).toBe("RATE_LIMITED");
  });

  it("maps a server error to FAILED", async () => {
    const doFetch = vi.fn().mockResolvedValue(fetchResponse(500));
    expect(await resendVerificationEmail("a@b.co", doFetch)).toBe("FAILED");
  });

  it("maps a network failure to FAILED instead of throwing", async () => {
    const doFetch = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await resendVerificationEmail("a@b.co", doFetch)).toBe("FAILED");
  });
});
