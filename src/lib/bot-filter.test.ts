import { describe, expect, it } from "vitest";
import { isBotUserAgent } from "@/lib/bot-filter";

describe("isBotUserAgent", () => {
  it("counts ordinary browsers", () => {
    expect(isBotUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36")).toBe(false);
    expect(isBotUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Gecko Firefox/128")).toBe(false);
  });

  it("does not count missing or blank user agents", () => {
    expect(isBotUserAgent(null)).toBe(true);
    expect(isBotUserAgent("")).toBe(true);
    expect(isBotUserAgent("   ")).toBe(true);
  });

  it.each([
    "facebookexternalhit/1.1",
    "Slack-ImgProxy 1.1",
    "Discordbot/1.0",
    "TelegramBot (like TwitterBot)",
    "WhatsApp/2.0",
    "Twitterbot/1.0",
    "LinkedInBot/1.0",
    "Googlebot/2.1",
    "Mozilla/5.0 (compatible; BingPreview/1.0b) — crawler",
    "python-requests/2.31",
    "curl/8.0",
    "HeadlessChrome/126",
  ])("does not count %s", (ua) => {
    expect(isBotUserAgent(ua)).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isBotUserAgent("FACEBOOKEXTERNALHIT")).toBe(true);
  });
});
