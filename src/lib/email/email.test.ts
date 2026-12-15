import { describe, expect, it } from "vitest";
import { renderEmail, escapeHtml } from "@/lib/email/templates";
import { getSmtpConfig, isProdEmailConfigured, sendEmail } from "@/lib/email/email";

describe("renderEmail", () => {
  it("renders the verification email in en and ru", () => {
    const en = renderEmail({ kind: "verification", locale: "en", url: "https://qq.test/verify?token=abc" });
    const ru = renderEmail({ kind: "verification", locale: "ru", url: "https://qq.test/verify?token=abc" });
    expect(en.subject).toContain("Confirm your email");
    expect(ru.subject).toContain("Подтвердите email");
    expect(en.html).toContain("https://qq.test/verify?token=abc");
    expect(ru.html).toContain("https://qq.test/verify?token=abc");
  });

  it("renders the password reset email in en and ru", () => {
    const en = renderEmail({ kind: "passwordReset", locale: "en", url: "https://qq.test/reset?token=abc" });
    const ru = renderEmail({ kind: "passwordReset", locale: "ru", url: "https://qq.test/reset?token=abc" });
    expect(en.subject).toContain("Reset your password");
    expect(ru.subject).toContain("Сброс пароля");
  });

  it("renders the decision notification with client, document, and link", () => {
    const en = renderEmail({
      kind: "decisionNotification",
      locale: "en",
      approved: true,
      clientName: "Acme Corp",
      documentLabel: "QT-2026-001 — Website redesign",
      documentUrl: "https://qq.test/quotes/abc",
    });
    expect(en.subject).toContain("QT-2026-001 — Website redesign");
    expect(en.html).toContain("Acme Corp");
    expect(en.html).toContain("https://qq.test/quotes/abc");

    const ru = renderEmail({
      kind: "decisionNotification",
      locale: "ru",
      approved: false,
      clientName: "ООО Ромашка",
      documentLabel: "QT-2026-002",
      documentUrl: "https://qq.test/quotes/abc",
    });
    expect(ru.subject).toContain("QT-2026-002");
    expect(ru.html).toContain("ООО Ромашка");
  });

  it("escapes HTML in client names and document labels", () => {
    const rendered = renderEmail({
      kind: "decisionNotification",
      locale: "en",
      approved: true,
      clientName: '<script>alert(1)</script>',
      documentLabel: "<b>QT-1</b>",
      documentUrl: "https://qq.test/quotes/abc",
    });
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).not.toContain("<b>QT-1</b>");
  });

  it("keeps inline CSS only — no external images or scripts", () => {
    const rendered = renderEmail({ kind: "verification", locale: "en", url: "https://qq.test/v" });
    expect(rendered.html).not.toMatch(/<img/i);
    expect(rendered.html).not.toMatch(/<script/i);
    expect(rendered.html).toContain("style=");
  });
});

describe("escapeHtml", () => {
  it("escapes the dangerous five", () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });
});

describe("email transport configuration", () => {
  it("is unconfigured without SMTP_HOST", () => {
    delete process.env.SMTP_HOST;
    expect(getSmtpConfig()).toBeNull();
  });

  it("the production gate fails closed without SMTP", () => {
    const originalEnv = process.env.NODE_ENV;
    const env = process.env as { NODE_ENV?: string };
    try {
      env.NODE_ENV = "production";
      delete process.env.SMTP_HOST;
      expect(isProdEmailConfigured()).toBe(false);
      process.env.SMTP_HOST = "smtp.test";
      expect(isProdEmailConfigured()).toBe(true);
    } finally {
      env.NODE_ENV = originalEnv;
      delete process.env.SMTP_HOST;
    }
  });

  it("dev fallback logs [DEV EMAIL] with the full message", async () => {
    delete process.env.SMTP_HOST;
    const logged: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => logged.push(args.join(" "));
    try {
      const result = await sendEmail({ to: "user@test", subject: "Hello", html: "<p>Body</p>" });
      expect(result).toBe("dev-logged");
    } finally {
      console.log = originalLog;
    }
    expect(logged.join("\n")).toContain("[DEV EMAIL]");
    expect(logged.join("\n")).toContain("user@test");
    expect(logged.join("\n")).toContain("Hello");
  });
});
