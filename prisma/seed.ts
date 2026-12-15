/**
 * Idempotent seed: safe to run repeatedly.
 * Creates the admin and demo accounts, demo profile data, and the WELCOME10
 * promo code. Existing records are left untouched (create-if-missing).
 */

import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";

const prisma = new PrismaClient();

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

async function ensureUser(email: string, password: string, options: { isAdmin?: boolean } = {}) {
  return prisma.user.upsert({
    where: { email },
    update: options.isAdmin ? { isAdmin: true } : {},
    create: {
      email,
      passwordHash: await hash(password, 12),
      isAdmin: options.isAdmin ?? false,
      emailVerifiedAt: new Date(),
    },
  });
}

async function ensureClient(userId: string, data: { name: string; email?: string; phone?: string; contactPerson?: string; address?: string }) {
  const existing = await prisma.client.findFirst({ where: { userId, name: data.name } });
  if (existing) return existing;
  return prisma.client.create({ data: { userId, ...data } });
}

async function ensureCatalogItem(
  userId: string,
  data: { name: string; unitPrice: number; unit?: string; category?: string; description?: string; taxRate?: number }
) {
  const existing = await prisma.catalogItem.findFirst({ where: { userId, name: data.name } });
  if (existing) return existing;
  return prisma.catalogItem.create({ data: { userId, ...data } });
}

/** Line total in minor units: qty × unitPrice, half-up rounded. */
function lineTotal(quantity: number, unitPrice: number, discountPercent = 0): number {
  const gross = quantity * unitPrice;
  return Math.round(gross * (1 - discountPercent / 100));
}

async function ensureQuote(
  userId: string,
  data: {
    number: string;
    title: string;
    status: "DRAFT" | "SENT" | "APPROVED" | "REJECTED";
    clientId: string;
    clientSnapshot: object;
    companySnapshot: object;
    items: { name: string; quantity: number; unitPrice: number; unit?: string }[];
    events: { type: string; daysAgo: number; meta?: object }[];
    withPublicLink: boolean;
  }
) {
  const existing = await prisma.quote.findUnique({
    where: { userId_number: { userId, number: data.number } },
  });
  if (existing) return existing;

  const subtotal = data.items.reduce((sum, item) => sum + lineTotal(item.quantity, item.unitPrice), 0);
  const taxRate = 0;
  const taxTotal = Math.round(subtotal * taxRate);
  const total = subtotal + taxTotal;

  return prisma.quote.create({
    data: {
      userId,
      number: data.number,
      type: "QUOTE",
      title: data.title,
      status: data.status,
      clientId: data.clientId,
      clientSnapshot: data.clientSnapshot as object,
      companySnapshot: data.companySnapshot as object,
      issueDate: daysAgo(7),
      validUntil: daysFromNow(14),
      currency: "USD",
      taxMode: "EXCLUSIVE",
      taxRate,
      subtotal,
      discountTotal: 0,
      taxTotal,
      total,
      notes: "Thank you for your business.",
      paymentTerms: "Net 14",
      publicToken: data.withPublicLink ? `seed-${data.number.toLowerCase()}` : null,
      publicEnabled: data.withPublicLink,
      sentAt: data.status === "DRAFT" ? null : daysAgo(6),
      viewCount: data.status === "APPROVED" || data.status === "REJECTED" ? 2 : 0,
      firstViewedAt:
        data.status === "APPROVED" || data.status === "REJECTED" ? daysAgo(5) : null,
      lastViewedAt:
        data.status === "APPROVED" || data.status === "REJECTED" ? daysAgo(4) : null,
      decidedAt: data.status === "APPROVED" || data.status === "REJECTED" ? daysAgo(4) : null,
      decisionByName:
        data.status === "APPROVED" || data.status === "REJECTED"
          ? (data.clientSnapshot as { name?: string }).name ?? null
          : null,
      decisionComment: data.status === "REJECTED" ? "Budget needs to be re-approved internally." : null,
      decisionIp: data.status === "APPROVED" || data.status === "REJECTED" ? "203.0.113.10" : null,
      decisionUserAgent:
        data.status === "APPROVED" || data.status === "REJECTED" ? "Mozilla/5.0 (seed)" : null,
      items: {
        create: data.items.map((item, index) => ({
          position: index,
          name: item.name,
          unit: item.unit ?? null,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discountPercent: 0,
          lineTotal: lineTotal(item.quantity, item.unitPrice),
        })),
      },
      events: {
        create: data.events.map((event) => ({
          type: event.type,
          meta: event.meta as object | undefined,
          createdAt: daysAgo(event.daysAgo),
        })),
      },
    },
  });
}

async function main() {
  await ensureUser("admin@quickquote.test", "Admin12345!", { isAdmin: true });
  const demo = await ensureUser("demo@quickquote.test", "Demo12345!");

  await prisma.companyProfile.upsert({
    where: { userId: demo.id },
    update: {},
    create: {
      userId: demo.id,
      companyName: "Demo Roofing LLC",
      legalName: "Demo Roofing LLC",
      taxId: "74-1234567",
      licenseNumber: "TX-ROOF-004512",
      address: "123 Main St, Austin, TX 78701",
      phone: "+1 (512) 555-0100",
      email: "hello@demoroofing.test",
      website: "https://demoroofing.test",
      currency: "USD",
      defaultTaxMode: "EXCLUSIVE",
      defaultTaxRate: 0,
      defaultTaxLabel: "Sales tax",
      defaultValidityDays: 14,
      numberPrefix: "QT",
      pageSize: "LETTER",
      documentLocale: "en",
    },
  });

  const clientNames = [
    { name: "Johnson Residence", email: "sarah@johnsonfamily.test", contactPerson: "Sarah Johnson" },
    { name: "Lone Star Cafe", email: "owner@lonestarcafe.test", contactPerson: "Miguel Torres" },
    { name: "Bright Smiles Dental", email: "admin@brightsmiles.test", contactPerson: "Dr. Amy Chen" },
    { name: "Hill Country Realty", email: "deals@hillcountryrealty.test", contactPerson: "Bill Watson" },
    { name: "Metro Storage Co.", email: "ops@metrostorage.test", contactPerson: "Dana Lee" },
  ];
  const clients = [];
  for (const client of clientNames) {
    clients.push(
      await ensureClient(demo.id, {
        ...client,
        address: "Austin, TX",
        phone: "+1 (512) 555-0199",
      })
    );
  }

  const catalogData = [
    { name: "Roof inspection", unitPrice: 15000, unit: "visit", category: "Services" },
    { name: "Asphalt shingle replacement", unitPrice: 45000, unit: "sq (100 sq ft)", category: "Materials & labor" },
    { name: "Gutter installation", unitPrice: 12000, unit: "linear ft", category: "Services" },
    { name: "Flashing repair", unitPrice: 8500, unit: "hour", category: "Services" },
    { name: "Skylight installation", unitPrice: 95000, unit: "unit", category: "Services" },
    { name: "Roof cleaning", unitPrice: 35000, unit: "visit", category: "Services" },
    { name: "Underlayment roll", unitPrice: 7500, unit: "roll", category: "Materials" },
    { name: "Ridge vent", unitPrice: 5500, unit: "unit", category: "Materials" },
    { name: "Chimney repointing", unitPrice: 60000, unit: "job", category: "Services" },
    { name: "Emergency tarp service", unitPrice: 25000, unit: "visit", category: "Services" },
  ];
  for (const item of catalogData) {
    await ensureCatalogItem(demo.id, item);
  }

  const clientSnapshot = {
    name: clients[0].name,
    email: clients[0].email,
    contactPerson: clients[0].contactPerson,
  };
  const companySnapshot = {
    companyName: "Demo Roofing LLC",
    address: "123 Main St, Austin, TX 78701",
    email: "hello@demoroofing.test",
  };

  await ensureQuote(demo.id, {
    number: "QT-0001",
    title: "Full roof replacement — Johnson Residence",
    status: "DRAFT",
    clientId: clients[0].id,
    clientSnapshot,
    companySnapshot,
    items: [
      { name: "Asphalt shingle replacement", quantity: 30, unitPrice: 45000, unit: "sq (100 sq ft)" },
      { name: "Underlayment roll", quantity: 12, unitPrice: 7500, unit: "roll" },
      { name: "Ridge vent", quantity: 6, unitPrice: 5500, unit: "unit" },
    ],
    events: [{ type: "CREATED", daysAgo: 7 }],
    withPublicLink: false,
  });

  await ensureQuote(demo.id, {
    number: "QT-0002",
    title: "Gutters and flashing — Lone Star Cafe",
    status: "SENT",
    clientId: clients[1].id,
    clientSnapshot: { name: clients[1].name, email: clients[1].email, contactPerson: clients[1].contactPerson },
    companySnapshot,
    items: [
      { name: "Gutter installation", quantity: 80, unitPrice: 12000, unit: "linear ft" },
      { name: "Flashing repair", quantity: 4, unitPrice: 8500, unit: "hour" },
    ],
    events: [
      { type: "CREATED", daysAgo: 7 },
      { type: "SENT", daysAgo: 6, meta: { channel: "public-link" } },
    ],
    withPublicLink: true,
  });

  await ensureQuote(demo.id, {
    number: "QT-0003",
    title: "Skylight installation — Bright Smiles Dental",
    status: "APPROVED",
    clientId: clients[2].id,
    clientSnapshot: { name: clients[2].name, email: clients[2].email, contactPerson: clients[2].contactPerson },
    companySnapshot,
    items: [
      { name: "Skylight installation", quantity: 2, unitPrice: 95000, unit: "unit" },
      { name: "Roof inspection", quantity: 1, unitPrice: 15000, unit: "visit" },
    ],
    events: [
      { type: "CREATED", daysAgo: 7 },
      { type: "SENT", daysAgo: 6, meta: { channel: "public-link" } },
      { type: "VIEWED", daysAgo: 5 },
      { type: "VIEWED", daysAgo: 4 },
      { type: "APPROVED", daysAgo: 4, meta: { by: "Dr. Amy Chen" } },
    ],
    withPublicLink: true,
  });

  await ensureQuote(demo.id, {
    number: "QT-0004",
    title: "Chimney repointing — Hill Country Realty",
    status: "REJECTED",
    clientId: clients[3].id,
    clientSnapshot: { name: clients[3].name, email: clients[3].email, contactPerson: clients[3].contactPerson },
    companySnapshot,
    items: [{ name: "Chimney repointing", quantity: 1, unitPrice: 60000, unit: "job" }],
    events: [
      { type: "CREATED", daysAgo: 7 },
      { type: "SENT", daysAgo: 6, meta: { channel: "public-link" } },
      { type: "VIEWED", daysAgo: 5 },
      { type: "REJECTED", daysAgo: 4, meta: { comment: "Budget needs to be re-approved internally." } },
    ],
    withPublicLink: true,
  });

  await prisma.promoCode.upsert({
    where: { code: "WELCOME10" },
    update: {},
    create: { code: "WELCOME10", type: "PERCENT_OFF", value: 10 },
  });

  // Demo extra-days promo for the stage 6 checkout; existing records untouched.
  await prisma.promoCode.upsert({
    where: { code: "EXTRA5" },
    update: {},
    create: { code: "EXTRA5", type: "EXTRA_DAYS", value: 5, maxUses: 100 },
  });

  console.log("Seed complete:");
  console.log("  admin@quickquote.test / Admin12345! (admin)");
  console.log("  demo@quickquote.test / Demo12345! (demo with sample data)");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
