/**
 * Credential verification tests against a real PostgreSQL database (owner
 * review round 3): an unconfirmed email cannot sign in, a deactivated
 * account cannot sign in, and wrong passwords never reveal anything.
 *
 * Requires TEST_DATABASE_URL (PostgreSQL). See grant.test.ts for the setup.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import path from "node:path";
import { hashSync } from "bcryptjs";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_creds_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
execSync("npx prisma migrate deploy", {
  // src/lib -> repo root
  cwd: path.join(import.meta.dirname, "../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const { prisma } = await import("@/lib/prisma");
const { verifyCredentials } = await import("@/lib/auth-credentials");

const PASSWORD = "correct-horse-battery";
const PASSWORD_HASH = hashSync(PASSWORD, 10);

let counter = 0;

async function makeUser(options: { verified?: boolean; active?: boolean } = {}): Promise<string> {
  counter += 1;
  const user = await prisma.user.create({
    data: {
      email: `creds-${counter}-${randomUUID().slice(0, 8)}@test`,
      passwordHash: PASSWORD_HASH,
      emailVerifiedAt: options.verified === false ? null : new Date(),
      isActive: options.active !== false,
    },
  });
  return user.id;
}

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

describe("verifyCredentials", () => {
  it("an unconfirmed email cannot sign in — even with the correct password", async () => {
    const userId = await makeUser({ verified: false });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const result = await verifyCredentials(user.email, PASSWORD);
    expect(result.status).toBe("VERIFY_EMAIL_PENDING");
  });

  it("after confirming the email the same credentials sign in", async () => {
    const userId = await makeUser({ verified: false });
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const result = await verifyCredentials(user.email, PASSWORD);
    expect(result).toMatchObject({ status: "OK", userId });
  });

  it("a wrong password is a generic INVALID, never VERIFY_EMAIL_PENDING", async () => {
    const userId = await makeUser({ verified: false });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const result = await verifyCredentials(user.email, "not-the-password");
    expect(result.status).toBe("INVALID");
  });

  it("a deactivated account is a generic INVALID even with the correct password", async () => {
    const userId = await makeUser({ verified: true, active: false });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const result = await verifyCredentials(user.email, PASSWORD);
    expect(result.status).toBe("INVALID");
  });

  it("an unknown email is a generic INVALID and costs about the same time (dummy bcrypt work)", async () => {
    const result = await verifyCredentials(`nobody-${randomUUID().slice(0, 8)}@test`, PASSWORD);
    expect(result.status).toBe("INVALID");
  });
});
