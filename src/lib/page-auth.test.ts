/**
 * Tests for the shared server-page session recheck (owner review round 4):
 * a page must not serve user data on a revoked session — same push recheck
 * as requireUserId, minus the API error shape (pages return null and decide
 * whether to redirect). auth() and prisma are mocked; the revocation logic
 * itself (isSessionUsable) is exercised for real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.hoisted(() => vi.fn());
const prismaFindUnique = vi.hoisted(() => vi.fn());

vi.mock("@/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: prismaFindUnique } },
}));

const { getActivePageUser } = await import("@/lib/page-auth");

const IAT_SECONDS = Math.floor(new Date("2026-12-15T12:00:00Z").getTime() / 1000);

function mockSession(iatSeconds: number | undefined) {
  authMock.mockResolvedValue({
    user: { id: "user-1", sessionIat: iatSeconds },
  });
}

function mockUser(state: { isActive: boolean; sessionInvalidatedAt: Date | null } | null) {
  prismaFindUnique.mockResolvedValue(state);
}

describe("getActivePageUser", () => {
  beforeEach(() => {
    authMock.mockReset();
    prismaFindUnique.mockReset();
  });

  it("returns null without a session (anonymous visitor)", async () => {
    mockSession(undefined);
    authMock.mockResolvedValue(null);
    expect(await getActivePageUser()).toBeNull();
  });

  it("returns the userId for an active account with a fresh token", async () => {
    mockSession(IAT_SECONDS);
    mockUser({ isActive: true, sessionInvalidatedAt: null });
    expect(await getActivePageUser()).toBe("user-1");
    // The live account was actually consulted, not just the JWT.
    expect(prismaFindUnique).toHaveBeenCalledWith({
      where: { id: "user-1" },
      select: { isActive: true, sessionInvalidatedAt: true },
    });
  });

  it("returns null when the session predates the last invalidation (revoked)", async () => {
    mockSession(IAT_SECONDS);
    // Token issued BEFORE the invalidation moment → stale.
    mockUser({
      isActive: true,
      sessionInvalidatedAt: new Date((IAT_SECONDS + 60) * 1000),
    });
    expect(await getActivePageUser()).toBeNull();
  });

  it("returns null for a deactivated account", async () => {
    mockSession(IAT_SECONDS);
    mockUser({ isActive: false, sessionInvalidatedAt: null });
    expect(await getActivePageUser()).toBeNull();
  });

  it("returns null when the account is gone (deleted after sign-in)", async () => {
    mockSession(IAT_SECONDS);
    mockUser(null);
    expect(await getActivePageUser()).toBeNull();
  });

  it("returns null when the token carries no iat (fails closed)", async () => {
    mockSession(undefined);
    mockUser({ isActive: true, sessionInvalidatedAt: null });
    expect(await getActivePageUser()).toBeNull();
  });
});
