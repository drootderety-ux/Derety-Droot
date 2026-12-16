import { describe, expect, it } from "vitest";
import { buildPayload, parsePercent, type EditorDocumentState } from "./quote-form";

describe("parsePercent", () => {
  it("parses integer and 2-decimal percents as before", () => {
    expect(parsePercent("8")).toBe(8);
    expect(parsePercent("12.5")).toBe(12.5);
    expect(parsePercent("0")).toBe(0);
  });

  it("parses 3- and 4-decimal rates (8.875% US tax)", () => {
    expect(parsePercent("8.875")).toBe(8.875);
    expect(parsePercent("7.125")).toBe(7.125);
    expect(parsePercent("8.8750")).toBe(8.875);
  });

  it("accepts a comma decimal separator and surrounding whitespace", () => {
    expect(parsePercent(" 8,875 ")).toBe(8.875);
  });

  it("rejects more than 4 decimal places", () => {
    expect(parsePercent("8.87555")).toBeNull();
  });

  it("rejects out-of-range and malformed input", () => {
    expect(parsePercent("101")).toBeNull();
    expect(parsePercent("-1")).toBeNull();
    expect(parsePercent("")).toBeNull();
    expect(parsePercent("abc")).toBeNull();
    expect(parsePercent("8.8.75")).toBeNull();
  });
});

function emptyState(): EditorDocumentState {
  return {
    type: "QUOTE",
    title: "Test",
    client: null,
    issueDate: "2026-01-15",
    validUntil: "",
    taxMode: "EXCLUSIVE",
    taxRate: "8.875",
    discountType: "NONE",
    discountValue: "",
    notes: "",
    paymentTerms: "",
    items: [
      {
        key: "item-1",
        name: "Roof repair",
        unit: "sq ft",
        quantity: "1.005",
        unitPrice: "100.00",
        discountPercent: "12.5",
        taxRate: "8.875",
        isSection: false,
      },
    ],
  };
}

describe("buildPayload — 8.875% end to end", () => {
  it("carries the 3-decimal rate and the fractional quantity into the payload", () => {
    const payload = buildPayload(emptyState());
    expect(payload).not.toBeNull();
    expect(payload?.taxRate).toBe(8.875);
    expect(payload?.items[0].quantity).toBe(1.005);
    expect(payload?.items[0].discountPercent).toBe(12.5);
    expect(payload?.items[0].taxRate).toBe(8.875);
  });
});
