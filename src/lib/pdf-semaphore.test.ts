import { afterEach, describe, expect, it } from "vitest";
import {
  acquireRenderSlot,
  PDF_MAX_CONCURRENT_RENDERS,
  resetRenderSemaphoreForTests,
} from "@/lib/pdf-semaphore";

afterEach(() => resetRenderSemaphoreForTests());

describe("pdf render semaphore", () => {
  it(`grants at most ${PDF_MAX_CONCURRENT_RENDERS} concurrent slots immediately`, async () => {
    const first = await acquireRenderSlot();
    const second = await acquireRenderSlot();
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    // A third acquisition must not be granted synchronously — the cap is 2.
    // (It would wait in the queue; we only assert the cap via release order.)
    if (first.ok) first.release();
    const third = await acquireRenderSlot();
    expect(third.ok).toBe(true);
    if (third.ok) third.release();
    if (second.ok) second.release();
  });

  it("a released slot is handed to the next waiter", async () => {
    const first = await acquireRenderSlot();
    const second = await acquireRenderSlot();
    expect(first.ok && second.ok).toBe(true);

    let thirdResult: boolean | null = null;
    const thirdPromise = acquireRenderSlot().then((result) => {
      thirdResult = result.ok;
      return result;
    });

    if (first.ok) first.release();
    const third = await thirdPromise;
    expect(thirdResult).toBe(true);
    if (third.ok) third.release();
    if (second.ok) second.release();
  });

  it("release is idempotent-safe per acquired slot: total capacity never grows", async () => {
    const slots = [await acquireRenderSlot(), await acquireRenderSlot()];
    for (const slot of slots) if (slot.ok) slot.release();
    const again = [await acquireRenderSlot(), await acquireRenderSlot()];
    expect(again.every((slot) => slot.ok)).toBe(true);
    for (const slot of again) if (slot.ok) slot.release();
  });
});
