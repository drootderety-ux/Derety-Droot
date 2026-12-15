import { describe, expect, it } from "vitest";
import { trustedForwardedIp, allTrustedForwardedIps, clientIpFromRequest } from "@/lib/client-ip";

describe("trustedForwardedIp", () => {
  it("returns null for a null/empty chain", () => {
    expect(trustedForwardedIp(null, 0)).toBeNull();
    expect(trustedForwardedIp(null, 2)).toBeNull();
    expect(trustedForwardedIp("", 2)).toBeNull();
  });

  it("with 0 trusted proxies the whole chain is untrusted (spoofable)", () => {
    expect(trustedForwardedIp("1.2.3.4, 5.6.7.8", 0)).toBeNull();
  });

  it("takes the element N positions from the end", () => {
    // client, proxy1, proxy2 with 2 trusted proxies → proxy1 saw the socket.
    expect(trustedForwardedIp("1.2.3.4, 5.6.7.8, 9.9.9.9", 2)).toBe("5.6.7.8");
  });

  it("with 1 trusted proxy trusts the last element", () => {
    expect(trustedForwardedIp("1.2.3.4, 5.6.7.8", 1)).toBe("5.6.7.8");
  });

  it("a chain shorter than the trusted count yields null", () => {
    expect(trustedForwardedIp("1.2.3.4", 2)).toBeNull();
  });

  it("trims whitespace and drops empty entries", () => {
    expect(trustedForwardedIp(" 1.2.3.4 , , 5.6.7.8", 1)).toBe("5.6.7.8");
  });
});

describe("allTrustedForwardedIps", () => {
  it("slices the tail with the trusted count", () => {
    expect(allTrustedForwardedIps("a, b, c", 2)).toEqual(["b", "c"]);
  });

  it("is empty when nothing is trusted", () => {
    expect(allTrustedForwardedIps("a, b", 0)).toEqual([]);
  });
});

describe("clientIpFromRequest", () => {
  it("falls back to the socket address when the XFF chain is untrusted", () => {
    const req = new Request("https://x.test", { headers: { "x-forwarded-for": "6.6.6.6" } });
    expect(clientIpFromRequest(req, "10.0.0.1")).toBe("10.0.0.1");
  });

  it("with the default TRUSTED_PROXY_COUNT=0 the spoofable XFF value never wins", () => {
    const req = new Request("https://x.test", { headers: { "x-forwarded-for": "6.6.6.6" } });
    expect(clientIpFromRequest(req, "10.0.0.1")).not.toBe("6.6.6.6");
  });

  it("returns null when neither the chain nor a socket address is available", () => {
    const req = new Request("https://x.test", { headers: { "x-forwarded-for": "6.6.6.6" } });
    expect(clientIpFromRequest(req, null)).toBeNull();
  });
});
