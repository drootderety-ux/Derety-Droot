import { describe, expect, it } from "vitest";
import { calculateQuote, roundHalfUp, type QuoteDocumentInput, type QuoteLineInput } from "./quote-calc";

function line(overrides: Partial<QuoteLineInput> = {}): QuoteLineInput {
  return { quantity: 1, unitPrice: 1000, discountPercent: 0, taxRate: null, isSection: false, ...overrides };
}

function doc(items: QuoteLineInput[], overrides: Partial<QuoteDocumentInput> = {}): QuoteDocumentInput {
  return { items, discountType: "NONE", discountValue: 0, taxMode: "NONE", taxRate: 0, ...overrides };
}

function sumLineTotals(items: QuoteLineInput[]): number {
  return calculateQuote(doc(items)).subtotal;
}

describe("roundHalfUp", () => {
  it("rounds .5 up and below .5 down", () => {
    expect(roundHalfUp(12.5)).toBe(13);
    expect(roundHalfUp(12.49)).toBe(12);
  });
});

describe("calculateQuote — basics", () => {
  it("returns all zeros for an empty items list", () => {
    const totals = calculateQuote(doc([]));
    expect(totals).toMatchObject({ subtotal: 0, discountTotal: 0, taxTotal: 0, total: 0 });
    expect(totals.taxBreakdown).toEqual([]);
    expect(totals.lineItems).toEqual([]);
  });

  it("computes a single line without discounts or tax", () => {
    const totals = calculateQuote(doc([line({ quantity: 2, unitPrice: 1500 })]));
    expect(totals.subtotal).toBe(3000);
    expect(totals.total).toBe(3000);
    expect(totals.lineItems[0].lineTotal).toBe(3000);
  });

  it("handles fractional quantity 0.5 × $333.33 (ТЗ §4.3.9)", () => {
    const totals = calculateQuote(doc([line({ quantity: 0.5, unitPrice: 33333 })]));
    // 16666.5 → half-up → 16667
    expect(totals.subtotal).toBe(16667);
    expect(totals.lineItems[0].lineTotal).toBe(16667);
  });

  it("rounds half-up on the .5 boundary (0.125 × $1.00)", () => {
    const totals = calculateQuote(doc([line({ quantity: 0.125, unitPrice: 100 })]));
    expect(totals.subtotal).toBe(13);
  });

  it("sums multiple lines into the subtotal", () => {
    const subtotal = sumLineTotals([line({ quantity: 1, unitPrice: 1000 }), line({ quantity: 3, unitPrice: 250 })]);
    expect(subtotal).toBe(1750);
  });

  it("handles large quantities (1000 × $12,345.67)", () => {
    const totals = calculateQuote(doc([line({ quantity: 1000, unitPrice: 1234567 })]));
    expect(totals.subtotal).toBe(12_345_670_00);
    expect(totals.total).toBe(12_345_670_00);
  });
});

describe("calculateQuote — line discounts", () => {
  it("applies a 50% positional discount (single rounding: 101 → 51)", () => {
    const totals = calculateQuote(doc([line({ quantity: 1, unitPrice: 101, discountPercent: 50 })]));
    expect(totals.lineItems[0].lineTotal).toBe(51);
    expect(totals.subtotal).toBe(51);
  });

  it("counts positional discounts in discountTotal without subtracting them twice", () => {
    const totals = calculateQuote(doc([line({ quantity: 2, unitPrice: 1000, discountPercent: 25 })]));
    expect(totals.subtotal).toBe(1500);
    expect(totals.discountTotal).toBe(500);
    expect(totals.total).toBe(1500);
  });

  it("clamps discountPercent above 100 so totals never go negative", () => {
    const totals = calculateQuote(doc([line({ discountPercent: 150 })]));
    expect(totals.subtotal).toBe(0);
    expect(totals.discountTotal).toBe(1000);
    expect(totals.total).toBe(0);
  });

  it("reports the effective tax rate but no tax when taxMode is NONE", () => {
    const totals = calculateQuote(doc([line({ taxRate: 8.25 })], { taxMode: "NONE", taxRate: 8.25 }));
    expect(totals.taxTotal).toBe(0);
    expect(totals.taxBreakdown).toEqual([]);
    expect(totals.lineItems[0].taxRate).toBeNull();
  });
});

describe("calculateQuote — sections", () => {
  it("excludes sections from all amounts but keeps them in lineItems", () => {
    const totals = calculateQuote(
      doc([
        line({ isSection: true, quantity: 0, unitPrice: 0 }),
        line({ quantity: 1, unitPrice: 2000 }),
        line({ isSection: true, quantity: 0, unitPrice: 0 }),
        line({ quantity: 1, unitPrice: 3000 }),
      ])
    );
    expect(totals.subtotal).toBe(5000);
    expect(totals.lineItems[0].lineTotal).toBe(0);
    expect(totals.lineItems).toHaveLength(4);
  });
});

describe("calculateQuote — document discount", () => {
  const items = [line({ quantity: 1, unitPrice: 6000 }), line({ quantity: 1, unitPrice: 4000 })];

  it("applies PERCENT document discount", () => {
    const totals = calculateQuote(doc(items, { discountType: "PERCENT", discountValue: 10 }));
    expect(totals.subtotal).toBe(10000);
    expect(totals.discountTotal).toBe(1000);
    expect(totals.total).toBe(9000);
  });

  it("applies FIXED document discount in minor units", () => {
    const totals = calculateQuote(doc(items, { discountType: "FIXED", discountValue: 2500 }));
    expect(totals.discountTotal).toBe(2500);
    expect(totals.total).toBe(7500);
  });

  it("clamps FIXED discount above subtotal", () => {
    const totals = calculateQuote(doc([line({ unitPrice: 5000 })], { discountType: "FIXED", discountValue: 99999 }));
    expect(totals.discountTotal).toBe(5000);
    expect(totals.total).toBe(0);
    expect(totals.taxTotal).toBe(0);
  });

  it("rounds PERCENT document discount half-up (subtotal 25¢, 50% → 13¢)", () => {
    const totals = calculateQuote(doc([line({ unitPrice: 25 })], { discountType: "PERCENT", discountValue: 50 }));
    expect(totals.discountTotal).toBe(13);
    expect(totals.total).toBe(12);
  });

  it("adds positional and document discounts into one discountTotal", () => {
    const totals = calculateQuote(
      doc(
        [line({ quantity: 1, unitPrice: 6000, discountPercent: 10 }), line({ quantity: 1, unitPrice: 4000 })],
        { discountType: "FIXED", discountValue: 1000 }
      )
    );
    // positional 600 + document 1000
    expect(totals.discountTotal).toBe(1600);
    expect(totals.subtotal).toBe(9400);
    expect(totals.total).toBe(8400);
  });
});

describe("calculateQuote — EXCLUSIVE tax", () => {
  it("adds tax on top of the discounted base", () => {
    const totals = calculateQuote(
      doc([line({ unitPrice: 10000 })], { taxMode: "EXCLUSIVE", taxRate: 8.25 })
    );
    expect(totals.subtotal).toBe(10000);
    expect(totals.taxTotal).toBe(825);
    expect(totals.total).toBe(10825);
  });

  it("rounds group tax half-up on the cent boundary", () => {
    // 16667 × 8.25% = 1375.0275 → 1375
    const totals = calculateQuote(
      doc([line({ quantity: 0.5, unitPrice: 33333 })], { taxMode: "EXCLUSIVE", taxRate: 8.25 })
    );
    expect(totals.subtotal).toBe(16667);
    expect(totals.taxTotal).toBe(1375);
    expect(totals.total).toBe(18042);
  });

  it("applies tax after the document discount", () => {
    const totals = calculateQuote(
      doc([line({ unitPrice: 10000 })], {
        discountType: "PERCENT",
        discountValue: 10,
        taxMode: "EXCLUSIVE",
        taxRate: 10,
      })
    );
    expect(totals.taxBreakdown).toEqual([{ rate: 10, base: 9000, tax: 900 }]);
    expect(totals.total).toBe(9900);
  });
});

describe("calculateQuote — INCLUSIVE tax", () => {
  it("extracts tax from prices and keeps total equal to the base", () => {
    const totals = calculateQuote(doc([line({ unitPrice: 10800 })], { taxMode: "INCLUSIVE", taxRate: 8 }));
    // tax = 10800 × 8 / 108 = 800
    expect(totals.taxTotal).toBe(800);
    expect(totals.total).toBe(10800);
    expect(totals.taxBreakdown).toEqual([{ rate: 8, base: 10800, tax: 800 }]);
  });

  it("extracts INCLUSIVE tax from the discounted base", () => {
    const totals = calculateQuote(
      doc([line({ unitPrice: 10800 })], {
        discountType: "FIXED",
        discountValue: 800,
        taxMode: "INCLUSIVE",
        taxRate: 8,
      })
    );
    // base 10000 → tax = 10000 × 8/108 = 740.74… → 741
    expect(totals.taxTotal).toBe(741);
    expect(totals.total).toBe(10000);
  });

  it("yields zero tax for a zero rate", () => {
    const totals = calculateQuote(doc([line({ unitPrice: 5000 })], { taxMode: "INCLUSIVE", taxRate: 0 }));
    expect(totals.taxTotal).toBe(0);
    expect(totals.total).toBe(5000);
  });
});

describe("calculateQuote — mixed rates", () => {
  it("builds a breakdown per rate and sums it into taxTotal", () => {
    const totals = calculateQuote(
      doc([line({ unitPrice: 10000, taxRate: 10 }), line({ unitPrice: 5000, taxRate: 0 })], {
        taxMode: "EXCLUSIVE",
        taxRate: 8.25,
      })
    );
    expect(totals.taxBreakdown).toEqual([
      { rate: 0, base: 5000, tax: 0 },
      { rate: 10, base: 10000, tax: 1000 },
    ]);
    expect(totals.taxTotal).toBe(1000);
    expect(totals.total).toBe(16000);
  });

  it("lets a line override the document rate", () => {
    const totals = calculateQuote(
      doc([line({ unitPrice: 10000, taxRate: 5 }), line({ unitPrice: 10000 })], {
        taxMode: "EXCLUSIVE",
        taxRate: 8,
      })
    );
    expect(totals.taxBreakdown).toEqual([
      { rate: 5, base: 10000, tax: 500 },
      { rate: 8, base: 10000, tax: 800 },
    ]);
    expect(totals.lineItems[0].taxRate).toBe(5);
    expect(totals.lineItems[1].taxRate).toBe(8);
  });

  it("distributes the document discount across rates so bases sum to the discounted base", () => {
    const totals = calculateQuote(
      doc(
        [line({ unitPrice: 10000, taxRate: 10 }), line({ unitPrice: 10000, taxRate: 5 })],
        { discountType: "FIXED", discountValue: 1000, taxMode: "EXCLUSIVE", taxRate: 8 }
      )
    );
    // 1000 split evenly: 500 per rate group
    expect(totals.taxBreakdown).toEqual([
      { rate: 5, base: 9500, tax: 475 },
      { rate: 10, base: 9500, tax: 950 },
    ]);
    expect(totals.taxBreakdown.reduce((sum, g) => sum + g.base, 0)).toBe(19000);
    expect(totals.total).toBe(19000 + 1425);
  });

  it("rounds group tax once per group, not per line (2 lines × 33¢ at 10%)", () => {
    // Per line 33 × 10% = 3.3 → per-line rounding would give 4+4 = 8;
    // group base 66 → 6.6 → 7.
    const totals = calculateQuote(
      doc([line({ unitPrice: 33 }), line({ unitPrice: 33 })], { taxMode: "EXCLUSIVE", taxRate: 10 })
    );
    expect(totals.taxTotal).toBe(7);
  });

  it("allocates per-line tax so line amounts sum to taxTotal", () => {
    const items = [line({ unitPrice: 3333 }), line({ unitPrice: 3333 }), line({ unitPrice: 3333 })];
    const totals = calculateQuote(doc(items, { taxMode: "EXCLUSIVE", taxRate: 8.25 }));
    const lineTaxSum = totals.lineItems.reduce((sum, l) => sum + l.taxAmount, 0);
    expect(lineTaxSum).toBe(totals.taxTotal);
  });

  it("allocates per-line INCLUSIVE tax across mixed rates without drift", () => {
    const items = [line({ unitPrice: 9999, taxRate: 8 }), line({ unitPrice: 7777, taxRate: 5 })];
    const totals = calculateQuote(doc(items, { taxMode: "INCLUSIVE", taxRate: 8 }));
    const lineTaxSum = totals.lineItems.reduce((sum, l) => sum + l.taxAmount, 0);
    expect(lineTaxSum).toBe(totals.taxTotal);
    expect(totals.total).toBe(totals.subtotal - calculateQuote(doc(items, { taxMode: "INCLUSIVE", taxRate: 8 })).discountTotal);
  });
});

describe("calculateQuote — composite", () => {
  it("combines sections, positional and document discounts, and mixed exclusive rates", () => {
    const totals = calculateQuote(
      doc(
        [
          line({ isSection: true, quantity: 0, unitPrice: 0 }),
          line({ quantity: 2, unitPrice: 5000, discountPercent: 10, taxRate: 10 }),
          line({ isSection: true, quantity: 0, unitPrice: 0 }),
          line({ quantity: 1, unitPrice: 10000 }),
        ],
        { discountType: "PERCENT", discountValue: 5, taxMode: "EXCLUSIVE", taxRate: 8.25 }
      )
    );
    // line 1: 10000 − 10% = 9000; line 2: 10000; subtotal 19000
    // doc discount 5% = 950 → base 18050
    expect(totals.subtotal).toBe(19000);
    expect(totals.discountTotal).toBe(950 + 1000);
    expect(totals.taxBreakdown).toEqual([
      { rate: 8.25, base: 9500, tax: 784 }, // 9500 × 8.25% = 783.75 → 784
      { rate: 10, base: 8550, tax: 855 },
    ]);
    expect(totals.taxTotal).toBe(1639);
    expect(totals.total).toBe(18050 + 1639);
    // sections show zero amounts
    expect(totals.lineItems[0].lineTotal).toBe(0);
    expect(totals.lineItems[2].taxRate).toBeNull();
  });

  it("never produces negative totals with a maximal percentage discount", () => {
    const totals = calculateQuote(
      doc([line({ quantity: 3, unitPrice: 999, discountPercent: 50 })], {
        discountType: "PERCENT",
        discountValue: 100,
        taxMode: "EXCLUSIVE",
        taxRate: 20,
      })
    );
    expect(totals.subtotal).toBe(1499);
    expect(totals.total).toBe(0);
    expect(totals.taxTotal).toBe(0);
    // positional (2997 − 1499) + document (1499) reconcile with the gross total
    expect(totals.discountTotal).toBe(2997);
  });
});
