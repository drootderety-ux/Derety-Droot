import { describe, expect, it } from "vitest";
import {
  catalogItemCreateSchema,
  clientCreateSchema,
  companyProfileUpdateSchema,
  dollarToMinorUnits,
  quoteCreateSchema,
  quoteItemSchema,
} from "@/lib/validation";

describe("clientCreateSchema", () => {
  it("requires a name", () => {
    const result = clientCreateSchema.safeParse({ name: "" });
    expect(result.success).toBe(false);
  });

  it("accepts a name-only payload (quick add) and nulls empty optionals", () => {
    const result = clientCreateSchema.parse({ name: "Johnson Residence", email: "" });
    expect(result.name).toBe("Johnson Residence");
    expect(result.email).toBeNull();
    expect(result.phone).toBeNull();
  });

  it("rejects an invalid email", () => {
    const result = clientCreateSchema.safeParse({ name: "X", email: "not-an-email" });
    expect(result.success).toBe(false);
  });

  it("trims the name", () => {
    const result = clientCreateSchema.parse({ name: "  Lone Star Cafe  " });
    expect(result.name).toBe("Lone Star Cafe");
  });

  it("rejects names over 200 characters", () => {
    const result = clientCreateSchema.safeParse({ name: "a".repeat(201) });
    expect(result.success).toBe(false);
  });
});

describe("dollarToMinorUnits", () => {
  it("converts dollars to cents", () => {
    expect(dollarToMinorUnits.parse(12.5)).toBe(1250);
    expect(dollarToMinorUnits.parse(0.1 + 0.2)).toBe(30);
  });

  it("rejects negative prices", () => {
    expect(dollarToMinorUnits.safeParse(-1).success).toBe(false);
  });
});

describe("catalogItemCreateSchema", () => {
  it("stores unitPrice in minor units from a dollar input", () => {
    const result = catalogItemCreateSchema.parse({
      name: "Roof inspection",
      unitPrice: 150,
      taxRate: null,
    });
    expect(result.unitPrice).toBe(15000);
    expect(result.taxRate).toBeNull();
  });

  it("rejects a tax rate outside 0-100", () => {
    const result = catalogItemCreateSchema.safeParse({
      name: "X",
      unitPrice: 10,
      taxRate: 101,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing price", () => {
    const result = catalogItemCreateSchema.safeParse({ name: "X" });
    expect(result.success).toBe(false);
  });
});

describe("companyProfileUpdateSchema", () => {
  it("accepts an optional license number", () => {
    const result = companyProfileUpdateSchema.parse({
      companyName: "Demo Roofing LLC",
      licenseNumber: "TX-ROOF-004512",
    });
    expect(result.licenseNumber).toBe("TX-ROOF-004512");
  });

  it("nulls an empty license number", () => {
    const result = companyProfileUpdateSchema.parse({
      companyName: "Demo Roofing LLC",
      licenseNumber: "",
    });
    expect(result.licenseNumber).toBeNull();
  });

  it("requires a company name", () => {
    const result = companyProfileUpdateSchema.safeParse({ companyName: "" });
    expect(result.success).toBe(false);
  });
});


describe("quoteCreateSchema — percent scale (QQ-005)", () => {
  const base = {
    issueDate: "2026-01-15",
    discountValue: 0,
    items: [
      {
        name: "Framing",
        quantity: 1,
        unitPrice: 1000,
        discountPercent: 0,
        taxRate: null,
        isSection: false,
      },
    ],
  };

  it("accepts an 8.875% document tax rate", () => {
    const result = quoteCreateSchema.safeParse({ ...base, taxMode: "EXCLUSIVE", taxRate: 8.875 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.taxRate).toBe(8.875);
  });

  it("accepts an 8.875% per-line tax rate and a 12.5% line discount", () => {
    const result = quoteCreateSchema.safeParse({
      ...base,
      items: [{ ...base.items[0], taxRate: 8.875, discountPercent: 12.5 }],
    });
    expect(result.success).toBe(true);
  });

  it("rejects a tax rate with more than 4 decimal places", () => {
    const result = quoteCreateSchema.safeParse({ ...base, taxRate: 8.87555 });
    expect(result.success).toBe(false);
  });

  it("rejects a line discount with more than 4 decimal places", () => {
    const result = quoteCreateSchema.safeParse({
      ...base,
      items: [{ ...base.items[0], discountPercent: 12.34567 }],
    });
    expect(result.success).toBe(false);
  });

  it("rejects a percent document discount with more than 4 decimal places", () => {
    const result = quoteCreateSchema.safeParse({
      ...base,
      discountType: "PERCENT",
      discountValue: 12.345678,
    });
    expect(result.success).toBe(false);
  });

  it("accepts an integer-cent FIXED discount (scale check passes)", () => {
    const result = quoteCreateSchema.safeParse({
      ...base,
      discountType: "FIXED",
      discountValue: 2500,
    });
    expect(result.success).toBe(true);
  });
});

describe("quoteItemSchema — line amount range (QQ-005)", () => {
  const base = { name: "Roof", quantity: 1, unitPrice: 1000, discountPercent: 0, taxRate: null, isSection: false };

  it("rejects a line whose gross amount exceeds the 32-bit Int column", () => {
    const result = quoteItemSchema.safeParse({ ...base, quantity: 100_000, unitPrice: 1_000_000_000 });
    expect(result.success).toBe(false);
    if (!result.success) {
      const messages = result.error.issues.map((issue) => issue.message).join(" ");
      expect(messages).toMatch(/Line amount is too large/);
    }
  });

  it("accepts a large but storable line ($2,000,000)", () => {
    const result = quoteItemSchema.safeParse({ ...base, quantity: 2000, unitPrice: 1_000_000 });
    expect(result.success).toBe(true);
  });
});

describe("catalogItemCreateSchema — percent scale (QQ-005)", () => {
  it("accepts an 8.875% tax rate", () => {
    const result = catalogItemCreateSchema.safeParse({ name: "X", unitPrice: 100, taxRate: 8.875 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.taxRate).toBe(8.875);
  });

  it("rejects a tax rate with more than 4 decimal places", () => {
    const result = catalogItemCreateSchema.safeParse({ name: "X", unitPrice: 100, taxRate: 8.87555 });
    expect(result.success).toBe(false);
  });
});

describe("companyProfileUpdateSchema — percent scale (QQ-005)", () => {
  it("accepts an 8.875% default tax rate", () => {
    const result = companyProfileUpdateSchema.safeParse({ companyName: "Demo", defaultTaxRate: 8.875 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.defaultTaxRate).toBe(8.875);
  });

  it("rejects a default tax rate with more than 4 decimal places", () => {
    const result = companyProfileUpdateSchema.safeParse({ companyName: "Demo", defaultTaxRate: 8.87555 });
    expect(result.success).toBe(false);
  });
});
