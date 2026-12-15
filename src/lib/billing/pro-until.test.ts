import { describe, expect, it } from "vitest";
import { daysRemaining, proUntilAfter } from "@/lib/billing/pro-until";

const NOW = new Date("2026-12-15T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS = (n: number) => n * DAY_MS;

describe("proUntilAfter", () => {
  it("extends from now for a user without Pro", () => {
    const result = proUntilAfter(null, NOW, 30);
    expect(result.getTime()).toBe(NOW.getTime() + DAYS(30));
  });

  it("extends from now when the previous period already lapsed", () => {
    const lapsed = new Date(NOW.getTime() - DAYS(2));
    expect(proUntilAfter(lapsed, NOW, 30).getTime()).toBe(NOW.getTime() + DAYS(30));
  });

  it("stacks on top of an active period (re-purchase sums periods)", () => {
    const active = new Date(NOW.getTime() + DAYS(10));
    expect(proUntilAfter(active, NOW, 30).getTime()).toBe(NOW.getTime() + DAYS(40));
  });

  it("stacks an annual purchase on an active monthly one", () => {
    const active = new Date(NOW.getTime() + DAYS(12));
    expect(proUntilAfter(active, NOW, 365).getTime()).toBe(NOW.getTime() + DAYS(377));
  });

  it("includes promo extra days in the total", () => {
    expect(proUntilAfter(null, NOW, 30 + 5).getTime()).toBe(NOW.getTime() + DAYS(35));
  });

  it("treats an expiry exactly now as lapsed (starts from now)", () => {
    expect(proUntilAfter(new Date(NOW.getTime()), NOW, 30).getTime()).toBe(NOW.getTime() + DAYS(30));
  });
});

describe("daysRemaining", () => {
  it("returns 0 without proUntil", () => {
    expect(daysRemaining(null, NOW)).toBe(0);
  });

  it("returns 0 for a lapsed period", () => {
    expect(daysRemaining(new Date(NOW.getTime() - DAY_MS), NOW)).toBe(0);
  });

  it("counts whole days up, rounding partial days up", () => {
    expect(daysRemaining(new Date(NOW.getTime() + DAYS(10)), NOW)).toBe(10);
    expect(daysRemaining(new Date(NOW.getTime() + DAYS(10) + 60_000), NOW)).toBe(11);
  });
});
