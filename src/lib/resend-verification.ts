/**
 * Client-side call to POST /api/auth/resend-verification (owner review round
 * 4) — the ONE resend path shared by the signup "check your email" screen
 * and the login VERIFY_EMAIL_PENDING hint. The endpoint answers 200 with
 * identical text whether or not the address is registered, so the outcome
 * mapping leaks nothing.
 *
 * The fetch function is injectable so the mapping is unit-testable without
 * a DOM or a network.
 */

export type ResendOutcome = "SENT" | "RATE_LIMITED" | "FAILED";

export async function resendVerificationEmail(
  email: string,
  doFetch: (input: string, init: RequestInit) => Promise<Response> = (...args) => fetch(...args)
): Promise<ResendOutcome> {
  try {
    const response = await doFetch("/api/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    // Rate limit (429) is a distinct outcome: the UI must not claim a fresh
    // link is on its way when the endpoint refused to send one.
    if (response.status === 429) return "RATE_LIMITED";
    return response.ok ? "SENT" : "FAILED";
  } catch {
    return "FAILED";
  }
}
