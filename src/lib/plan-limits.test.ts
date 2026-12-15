import { describe, expect, it } from "vitest";
import { assertWithinLimit } from "@/lib/plan-limits";
import { ApiError } from "@/lib/api";

describe("assertWithinLimit", () => {
  it("rejects a Free user creating a catalog item when the limit is exhausted", async () => {
    await expect(
      assertWithinLimit({ plan: "FREE", proUntil: null }, "catalogItems", 20)
    ).rejects.toMatchObject({
      code: "PLAN_LIMIT_REACHED",
      status: 402,
    } satisfies Partial<ApiError>);
  });

  it("allows a Free user below the catalog limit", async () => {
    await expect(
      assertWithinLimit({ plan: "FREE", proUntil: null }, "catalogItems", 19)
    ).resolves.toBeUndefined();
  });

  it("allows a catalog item for an active Pro user regardless of count", async () => {
    const proUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await expect(
      assertWithinLimit({ plan: "PRO", proUntil }, "catalogItems", 5000)
    ).resolves.toBeUndefined();
  });

  it("falls back to Free limits once Pro has expired", async () => {
    const expired = new Date(Date.now() - 1000);
    await expect(
      assertWithinLimit({ plan: "PRO", proUntil: expired }, "catalogItems", 20)
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
  });

  it("enforces the client limit for a Free user", async () => {
    await expect(
      assertWithinLimit({ plan: "FREE", proUntil: null }, "clients", 10)
    ).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
    await expect(
      assertWithinLimit({ plan: "FREE", proUntil: null }, "clients", 9)
    ).resolves.toBeUndefined();
  });
});
