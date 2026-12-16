import { describe, expect, it } from "vitest";
import { isSessionUsable } from "@/lib/session-check";

/** Owner review round 3: live sessions die on password change / deactivation. */

const INVALIDATED_AT = new Date("2026-12-16T12:00:00Z");
const IAT_BEFORE = Math.floor(INVALIDATED_AT.getTime() / 1000) - 60; // issued a minute earlier
const IAT_AFTER = Math.floor(INVALIDATED_AT.getTime() / 1000) + 60; // issued after revocation

describe("isSessionUsable", () => {
  it("rejects a missing account record", () => {
    expect(isSessionUsable(null, IAT_AFTER)).toBe(false);
  });

  it("rejects a deactivated account even with a fresh token", () => {
    expect(isSessionUsable({ isActive: false, sessionInvalidatedAt: null }, IAT_AFTER)).toBe(false);
  });

  it("rejects a token issued BEFORE the invalidation moment", () => {
    expect(isSessionUsable({ isActive: true, sessionInvalidatedAt: INVALIDATED_AT }, IAT_BEFORE)).toBe(false);
  });

  it("accepts a token issued AFTER the invalidation moment (relogin works)", () => {
    expect(isSessionUsable({ isActive: true, sessionInvalidatedAt: INVALIDATED_AT }, IAT_AFTER)).toBe(true);
  });

  it("accepts an active account that was never invalidated", () => {
    expect(isSessionUsable({ isActive: true, sessionInvalidatedAt: null }, IAT_BEFORE)).toBe(true);
  });

  it("fails closed on a token without iat", () => {
    // Auth.js always sets iat; a token without the claim is not ours.
    expect(isSessionUsable({ isActive: true, sessionInvalidatedAt: null }, undefined)).toBe(false);
  });
});
