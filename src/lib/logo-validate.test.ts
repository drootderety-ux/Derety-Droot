import { describe, expect, it } from "vitest";
import { checkLogoBytes } from "@/lib/logo-validate";

/** Minimal real PNG header (magic bytes + IHDR length/type is enough for the check). */
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe("checkLogoBytes", () => {
  it("accepts a PNG by magic bytes", () => {
    expect(checkLogoBytes(PNG_BYTES)).toEqual({ ok: true, format: "png" });
  });

  it("accepts a JPEG by magic bytes", () => {
    expect(checkLogoBytes(JPG_BYTES)).toEqual({ ok: true, format: "jpg" });
  });

  it.each([
    ["SVG with an onload bypass", Buffer.from('<svg/onload=alert(1) xmlns="http://www.w3.org/2000/svg">')],
    ["SVG with a javascript: href", Buffer.from('<a href="javascript:alert(1)">x</a>')],
    ["SVG with a script block", Buffer.from("<svg><script>alert(1)</script></svg>")],
    ["plain text", Buffer.from("hello")],
    ["HTML masquerading as a logo", Buffer.from("<html><body>hi</body></html>")],
  ])("rejects %s (LOGO_BAD_TYPE)", (_name, bytes) => {
    expect(checkLogoBytes(bytes)).toEqual({ ok: false, code: "LOGO_BAD_TYPE" });
  });

  it("a PNG-header file with trailing junk is a PNG — served as image/png with nosniff, the payload cannot execute as SVG", () => {
    const polyglot = Buffer.concat([PNG_BYTES, Buffer.from("<svg/onload=alert(1)>")]);
    expect(checkLogoBytes(polyglot)).toEqual({ ok: true, format: "png" });
  });

  it("rejects an oversized file before looking at content", () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 0x89);
    expect(checkLogoBytes(big)).toEqual({ ok: false, code: "LOGO_TOO_LARGE" });
  });

  it("rejects an empty file", () => {
    expect(checkLogoBytes(Buffer.alloc(0))).toEqual({ ok: false, code: "LOGO_EMPTY" });
  });

  it("a fake .png extension with SVG content is rejected — extension never decides", () => {
    // The route passes raw bytes only; a File named logo.png with SVG content
    // produces exactly these bytes, and they fail the magic-byte check.
    const fake = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
    expect(checkLogoBytes(fake)).toEqual({ ok: false, code: "LOGO_BAD_TYPE" });
  });
});
