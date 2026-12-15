import { describe, expect, it } from "vitest";
import { pdfPageOptions } from "./pdf-page";
import { generateToken } from "./tokens";

describe("pdfPageOptions", () => {
  it("maps LETTER to 8.5x11in with 0.6in margins", () => {
    expect(pdfPageOptions("LETTER")).toEqual({
      width: "8.5in",
      height: "11in",
      margin: { top: "0.6in", bottom: "0.6in", left: "0.6in", right: "0.6in" },
    });
  });

  it("maps A4 to the A4 format with 15mm margins", () => {
    expect(pdfPageOptions("A4")).toEqual({
      format: "A4",
      margin: { top: "15mm", bottom: "15mm", left: "15mm", right: "15mm" },
    });
  });

  it("falls back to LETTER for missing or unknown values", () => {
    expect(pdfPageOptions(null).width).toBe("8.5in");
    expect(pdfPageOptions(undefined).margin.left).toBe("0.6in");
    expect(pdfPageOptions("A5").width).toBe("8.5in");
  });
});

describe("generateToken (share token)", () => {
  it("produces 64 hex characters (32 crypto bytes)", () => {
    const token = generateToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is unique across generations", () => {
    const tokens = new Set(Array.from({ length: 1000 }, () => generateToken()));
    expect(tokens.size).toBe(1000);
  });
});
