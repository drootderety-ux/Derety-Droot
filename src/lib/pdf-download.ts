/**
 * Client-side PDF download (ТЗ FR-20): POSTs the render route and saves the
 * streamed PDF under the server-provided Content-Disposition filename, so the
 * naming rule stays in one place (the API).
 */
import { ApiClientError } from "@/lib/api-client";

export async function downloadQuotePdf(quoteId: string): Promise<void> {
  const response = await fetch(`/api/quotes/${quoteId}/pdf`, { method: "POST" });

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const error = (body ?? {}) as { error?: { code?: string; message?: string } };
    throw new ApiClientError(
      response.status,
      error.error?.code ?? "UNKNOWN",
      error.error?.message ?? "Could not download the PDF. Please try again."
    );
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "quote.pdf";
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
