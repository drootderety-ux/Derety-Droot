import { describe, expect, it } from "vitest";
import {
  catalogItemCreateSchema,
  clientCreateSchema,
  companyProfileUpdateSchema,
  dollarToMinorUnits,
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
