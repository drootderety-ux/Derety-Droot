import { describe, expect, it } from "vitest";
import { monthRangeFromPeriod, monthRangeUtc, summarizeMonth } from "./quote-summary";

function utc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

describe("monthRangeUtc", () => {
  it("covers the UTC calendar month containing the given date", () => {
    const range = monthRangeUtc(utc(2026, 12, 15));
    expect(range.start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("handles the year boundary", () => {
    const range = monthRangeUtc(utc(2027, 1, 9));
    expect(range.start.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2027-02-01T00:00:00.000Z");
  });
});

describe("monthRangeFromPeriod", () => {
  it("parses a valid YYYY-MM key", () => {
    const range = monthRangeFromPeriod("2026-02");
    expect(range?.start.toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(range?.end.toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });

  it("rejects malformed months", () => {
    expect(monthRangeFromPeriod("2026-13")).toBeNull();
    expect(monthRangeFromPeriod("2026-00")).toBeNull();
    expect(monthRangeFromPeriod("2026-2")).toBeNull();
    expect(monthRangeFromPeriod("february")).toBeNull();
  });
});

describe("summarizeMonth", () => {
  const range = monthRangeUtc(utc(2026, 12, 15));

  it("returns zeros for empty data", () => {
    expect(summarizeMonth([], range)).toEqual({
      issuedTotal: 0,
      issuedCount: 0,
      approvedTotal: 0,
      approvedCount: 0,
      awaitingTotal: 0,
      awaitingCount: 0,
    });
  });

  it("ignores drafts and documents from other months", () => {
    const summary = summarizeMonth(
      [
        { status: "DRAFT", total: 10_000, issueDate: utc(2026, 12, 5) },
        { status: "SENT", total: 10_000, issueDate: utc(2026, 11, 30) },
        { status: "APPROVED", total: 10_000, issueDate: utc(2027, 1, 1) },
      ],
      range
    );
    expect(summary.issuedTotal).toBe(0);
    expect(summary.issuedCount).toBe(0);
  });

  it("includes the month boundaries: first and last day", () => {
    const summary = summarizeMonth(
      [
        { status: "SENT", total: 100, issueDate: utc(2026, 12, 1) },
        { status: "APPROVED", total: 200, issueDate: utc(2026, 12, 31) },
      ],
      range
    );
    expect(summary.issuedCount).toBe(2);
    expect(summary.issuedTotal).toBe(300);
  });

  it("counts issued as every non-draft status and approved as APPROVED only", () => {
    const summary = summarizeMonth(
      [
        { status: "SENT", total: 1_000, issueDate: utc(2026, 12, 2) },
        { status: "APPROVED", total: 2_000, issueDate: utc(2026, 12, 3) },
        { status: "REJECTED", total: 3_000, issueDate: utc(2026, 12, 4) },
      ],
      range
    );
    expect(summary.issuedTotal).toBe(6_000);
    expect(summary.issuedCount).toBe(3);
    expect(summary.approvedTotal).toBe(2_000);
    expect(summary.approvedCount).toBe(1);
    expect(summary.awaitingTotal).toBe(1_000);
    expect(summary.awaitingCount).toBe(1);
  });

  it("counts a document re-issued after reopen once, by its current issueDate", () => {
    const summary = summarizeMonth(
      [
        { status: "SENT", total: 5_000, issueDate: utc(2026, 12, 10) },
        { status: "SENT", total: 5_000, issueDate: utc(2026, 12, 10) },
      ],
      range
    );
    expect(summary.issuedTotal).toBe(10_000);
    expect(summary.awaitingCount).toBe(2);
  });
});
