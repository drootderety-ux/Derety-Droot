import { ApiError } from "@/lib/api";
import type { ZodError, ZodType } from "zod";

/** First issue message is the user-facing one; the field is for inline display. */
export function formatValidationIssues(error: ZodError): { message: string; field?: string } {
  const issue = error.issues[0];
  return { message: issue?.message ?? "Invalid input", field: issue?.path.join(".") };
}

export function parseBodyOr400<T extends ZodType>(body: unknown, schema: T): import("zod").output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const { message } = formatValidationIssues(parsed.error);
    throw new ApiError(400, "VALIDATION_ERROR", message);
  }
  return parsed.data;
}
