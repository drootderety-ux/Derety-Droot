/**
 * Regression tests for the money parser (product review bug 3.2).
 *
 * The old implementation stripped ALL commas before the decimal
 * replacement, so "12,50" became 1250 — a hundredfold overcharge risk.
 * The table below is the review's acceptance table: US and European
 * formats parse to the same cents value, and invalid input returns null
 * (a validation error that blocks save/send), never zero.
 */
import { describe, expect, it } from "vitest";
import { parseDollarsToMinorUnits } from "@/lib/quote-form";

describe("parseDollarsToMinorUnits", () => {
  it.each([
    // Review table.
    ["12.50", 1250],
    ["12,50", 1250],
    ["9,99", 999],
    ["1,250.00", 125000],
    // Plain integers and US grouping.
    ["1250", 125000],
    ["1,250", 125000],
    ["1,250,000", 125000000],
    ["1.250.000", 125000000],
    ["$1,250.00", 125000],
    [" 12.5 ", 1250],
    ["0.99", 99],
    ["0,05", 5],
    ["1.250,50", 125050],
    ["12,5", 1250],
    ["12.5", 1250],
    ["0", 0],
    ["0.00", 0],
  ])("parses %s to %i cents", (input, expected) => {
    expect(parseDollarsToMinorUnits(input)).toBe(expected);
  });

  it.each([
    "", // empty
    "   ",
    "abc",
    "12,5,0", // ambiguous repeated comma
    "1,2500", // grouping with a non-3-digit final group
    ",50",
    "50,",
    "12.50.5",
    "-5",
    "1e3",
    "12,50.00", // two decimal marks
  ])("rejects invalid input %s", (input) => {
    expect(parseDollarsToMinorUnits(input)).toBeNull();
  });

  it("reads a 3-digit final group after separators as thousands grouping", () => {
    // Documented disambiguation rule: "12.345" and "12,345" are twelve
    // thousand three hundred forty-five dollars, not 12.345.
    expect(parseDollarsToMinorUnits("12.345")).toBe(1234500);
    expect(parseDollarsToMinorUnits("12,345")).toBe(1234500);
  });

  it("never returns zero for non-zero invalid input", () => {
    for (const input of ["12,5,0", "abc", "1,2500", "-5"]) {
      const parsed = parseDollarsToMinorUnits(input);
      if (parsed !== null) {
        expect(parsed).not.toBe(0);
      }
    }
  });
});
