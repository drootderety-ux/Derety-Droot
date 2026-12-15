import type { Prisma, QuoteItem } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { quoteCreateSchema, type QuoteCreateInput } from "@/lib/validation";
import { assertWithinLimit, getUserForLimits } from "@/lib/plan-limits";
import { requireOwnedClient } from "@/lib/owned-client";
import { usagePeriod } from "@/lib/usage-period";
import { calculateQuote, type QuoteDocumentInput } from "@/lib/quote-calc";

/**
 * Free-plan gate for document creation. Counted from UsageCounter, which is
 * never decremented on delete — deleting documents does not restore quota.
 */
async function assertQuotesWithinLimit(userId: string): Promise<void> {
  const user = await getUserForLimits(userId);
  const counter = await prisma.usageCounter.findUnique({
    where: { userId_period: { userId, period: usagePeriod() } },
  });
  await assertWithinLimit(user, "quotes", counter?.quotesCreated ?? 0);
}

function calcInputFrom(input: QuoteCreateInput): QuoteDocumentInput {
  return {
    items: input.items.map((item) => ({
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountPercent: item.discountPercent,
      taxRate: item.taxRate,
      isSection: item.isSection,
    })),
    discountType: input.discountType,
    discountValue: input.discountValue,
    taxMode: input.taxMode,
    taxRate: input.taxRate,
  };
}

function itemRows(input: QuoteCreateInput, totals: ReturnType<typeof calculateQuote>) {
  // Server always recomputes totals and never trusts client-side sums.
  return input.items.map((item, index): Omit<QuoteItem, "id" | "quoteId" | "createdAt" | "updatedAt"> => {
    const section = item.isSection;
    return {
      position: index,
      catalogItemId: null,
      name: item.name,
      description: item.description,
      unit: section ? null : item.unit,
      quantity: section ? 0 : item.quantity,
      unitPrice: section ? 0 : item.unitPrice,
      discountPercent: section ? 0 : item.discountPercent,
      taxRate: section ? null : item.taxRate,
      lineTotal: totals.lineItems[index]?.lineTotal ?? 0,
      isSection: section,
    };
  });
}

/**
 * Document number `${numberPrefix}-${YYYY}-${seq}`, unique per user. The seq
 * is derived inside the transaction; the @@unique([userId, number]) constraint
 * is the race-condition backstop.
 */
async function createQuoteWithNumber(
  userId: string,
  input: QuoteCreateInput,
  clientId: string | null,
  clientSnapshot: Record<string, string | null>,
  companySnapshot: Record<string, string | null>,
  profile: { numberPrefix: string } | null
) {
  const issueDate = new Date(`${input.issueDate}T00:00:00Z`);
  const prefix = profile?.numberPrefix ?? "QT";
  const pattern = `${prefix}-${issueDate.getUTCFullYear()}-`;
  const totals = calculateQuote(calcInputFrom(input));
  const rows = itemRows(input, totals);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const existing = await tx.quote.findMany({
          where: { userId, number: { startsWith: pattern } },
          select: { number: true },
        });
        const maxSeq = existing.reduce((max, quote) => {
          const seq = Number(quote.number.slice(pattern.length));
          return Number.isFinite(seq) && seq > max ? seq : max;
        }, 0);
        const number = `${pattern}${String(maxSeq + 1).padStart(3, "0")}`;

        const quote = await tx.quote.create({
          data: {
            userId,
            type: input.type,
            number,
            title: input.title,
            status: "DRAFT",
            clientId,
            clientSnapshot: clientSnapshot as Prisma.InputJsonValue,
            companySnapshot: companySnapshot as Prisma.InputJsonValue,
            issueDate,
            validUntil: input.validUntil ? new Date(`${input.validUntil}T00:00:00Z`) : null,
            currency: "USD",
            taxMode: input.taxMode,
            taxRate: input.taxRate,
            discountType: input.discountType,
            discountValue: input.discountValue,
            notes: input.notes,
            paymentTerms: input.paymentTerms,
            subtotal: totals.subtotal,
            discountTotal: totals.discountTotal,
            taxTotal: totals.taxTotal,
            total: totals.total,
            items: { create: rows },
            events: { create: { type: "CREATED", meta: { number } } },
          },
        });

        await tx.usageCounter.upsert({
          where: { userId_period: { userId, period: usagePeriod() } },
          update: { quotesCreated: { increment: 1 } },
          create: { userId, period: usagePeriod(), quotesCreated: 1 },
        });

        return quote;
      });
    } catch (error) {
      // P2002: another request took the number — retry with a fresh seq.
      if ((error as { code?: string }).code === "P2002" && attempt < 2) continue;
      throw error;
    }
  }
  throw new ApiError(500, "NUMBER_GENERATION_FAILED", "Could not allocate a document number. Try again.");
}

export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();
    const input = parseBodyOr400(await readJsonBody(req), quoteCreateSchema);

    const client = input.clientId ? await requireOwnedClient(userId, input.clientId) : null;
    const profile = await prisma.companyProfile.findUnique({ where: { userId } });
    await assertQuotesWithinLimit(userId);

    // Immutable copies of client/company data at issue time (ТЗ §3.6).
    const clientSnapshot: Record<string, string | null> = client
      ? {
          name: client.name,
          contactPerson: client.contactPerson,
          email: client.email,
          phone: client.phone,
          address: client.address,
          taxId: client.taxId,
        }
      : { name: "" };
    const companySnapshot: Record<string, string | null> = profile
      ? {
          companyName: profile.companyName,
          legalName: profile.legalName,
          taxId: profile.taxId,
          licenseNumber: profile.licenseNumber,
          regNumber: profile.regNumber,
          address: profile.address,
          phone: profile.phone,
          email: profile.email,
          website: profile.website,
          bankName: profile.bankName,
          bankAccount: profile.bankAccount,
          bankBic: profile.bankBic,
          corrAccount: profile.corrAccount,
        }
      : { companyName: "" };

    const quote = await createQuoteWithNumber(userId, input, client?.id ?? null, clientSnapshot, companySnapshot, profile);

    return Response.json({ quote: serializeQuote(quote) }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

function serializeQuote(quote: {
  id: string;
  number: string;
  type: string;
  status: string;
  total: number;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  currency: string;
  issueDate: Date;
}) {
  return {
    id: quote.id,
    number: quote.number,
    type: quote.type,
    status: quote.status,
    subtotal: quote.subtotal,
    discountTotal: quote.discountTotal,
    taxTotal: quote.taxTotal,
    total: quote.total,
    currency: quote.currency,
    issueDate: quote.issueDate.toISOString(),
  };
}
