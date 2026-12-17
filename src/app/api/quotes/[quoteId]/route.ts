import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { quoteUpdateSchema } from "@/lib/validation";
import { requireOwnedClient } from "@/lib/owned-client";
import { calculateQuote, totalsStorageError, type QuoteDocumentInput } from "@/lib/quote-calc";

type RouteContext = { params: { quoteId: string } };

async function requireOwnedQuote(userId: string, quoteId: string) {
  const quote = await prisma.quote.findFirst({ where: { id: quoteId, userId, deletedAt: null } });
  if (!quote) {
    throw new ApiError(404, "NOT_FOUND", "Document not found.");
  }
  return quote;
}

/** GET is not the stage-5 list endpoint — it serves the /quotes/[quoteId]/edit route only. */
export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const quote = await prisma.quote.findFirst({
      where: { id: params.quoteId, userId, deletedAt: null },
      include: { items: { orderBy: { position: "asc" } } },
    });
    if (!quote) {
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }
    return Response.json({ quote });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const existing = await requireOwnedQuote(userId, params.quoteId);
    if (existing.status !== "DRAFT") {
      // FR-16: APPROVED documents are locked; editing SENT documents lands in stage 5.
      throw new ApiError(409, "QUOTE_NOT_EDITABLE", "Only drafts can be edited.");
    }

    const input = parseBodyOr400(await readJsonBody(req), quoteUpdateSchema);
    // The client is fetched in the same transaction that writes the snapshots
    // (bug 3.1): PATCH updates clientId, so the immutable copies must be
    // rewritten from the NEW client — stale details from the previous client
    // would render on the document and leak to whoever opens the public link.
    const newClient = input.clientId ? await requireOwnedClient(userId, input.clientId) : null;
    const profile = await prisma.companyProfile.findUnique({ where: { userId } });

    const clientSnapshot: Record<string, string | null> = newClient
      ? {
          name: newClient.name,
          contactPerson: newClient.contactPerson,
          email: newClient.email,
          phone: newClient.phone,
          address: newClient.address,
          taxId: newClient.taxId,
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

    // Server always recalculates from the items — client totals are never trusted.
    const totals = calculateQuote({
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
    } satisfies QuoteDocumentInput);

    // Pre-DB range check: money columns are 32-bit Int — reject oversized
    // documents with a clear 400 instead of an unhandled Prisma error.
    const rangeError = totalsStorageError(totals);
    if (rangeError) throw new ApiError(400, "TOTALS_OUT_OF_RANGE", rangeError);

    const issueDate = new Date(`${input.issueDate}T00:00:00Z`);
    const quote = await prisma.$transaction(async (tx) => {
      const updated = await tx.quote.update({
        where: { id: existing.id },
        data: {
          type: input.type,
          title: input.title,
          clientId: input.clientId,
          // Snapshots always mirror the current client selection: rewritten
          // from the new client on change, cleared to the empty shape when
          // the client is removed from the draft.
          clientSnapshot: clientSnapshot as Prisma.InputJsonValue,
          companySnapshot: companySnapshot as Prisma.InputJsonValue,
          issueDate,
          validUntil: input.validUntil ? new Date(`${input.validUntil}T00:00:00Z`) : null,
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
        },
      });
      await tx.quoteItem.deleteMany({ where: { quoteId: existing.id } });
      await tx.quoteItem.createMany({
        data: input.items.map((item, index) => ({
          quoteId: existing.id,
          position: index,
          catalogItemId: null,
          name: item.name,
          description: item.description,
          unit: item.isSection ? null : item.unit,
          quantity: item.isSection ? 0 : item.quantity,
          unitPrice: item.isSection ? 0 : item.unitPrice,
          discountPercent: item.isSection ? 0 : item.discountPercent,
          taxRate: item.isSection ? null : item.taxRate,
          lineTotal: totals.lineItems[index]?.lineTotal ?? 0,
          isSection: item.isSection,
        })),
      });
      await tx.quoteEvent.create({
        data: { quoteId: existing.id, type: "UPDATED", meta: { number: updated.number } },
      });
      return updated;
    });

    return Response.json({
      quote: {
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
      } as const,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}


/**
 * Soft delete (ТЗ §4.5): hides the document from the dashboard and card but
 * keeps the row and its event history. Quota is not restored — UsageCounter
 * is never decremented, so deleting a document does not free a Free-plan slot.
 */
export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const quote = await prisma.quote.findFirst({
      where: { id: params.quoteId, userId, deletedAt: null },
      select: { id: true },
    });
    if (!quote) {
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }

    const deletedAt = new Date();
    await prisma.quote.update({ where: { id: quote.id }, data: { deletedAt } });
    return Response.json({ deletedAt: deletedAt.toISOString() });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
