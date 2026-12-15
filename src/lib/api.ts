import { auth } from "@/auth";
import { ApiError } from "@/lib/api-error";
import { prisma } from "@/lib/prisma";

export { ApiError };

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export function apiErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
  }
  console.error(error);
  return Response.json(
    { error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." } },
    { status: 500 }
  );
}

export interface AuthContext {
  userId: string;
}

/**
 * Auth gate for every API route: returns the session userId or throws 401.
 * All queries in route handlers must scope by this userId — an ID in the
 * request is a claim, never a fact.
 */
export async function requireUserId(): Promise<AuthContext> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    throw new ApiError(401, "UNAUTHORIZED", "You must be signed in to do that.");
  }
  return { userId };
}

export async function requireAdmin(): Promise<AuthContext> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    // 404, not 403: an ordinary user must not learn that the admin area exists.
    throw new ApiError(404, "NOT_FOUND", "Not found.");
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } });
  if (!user?.isAdmin) {
    throw new ApiError(404, "NOT_FOUND", "Not found.");
  }
  return { userId };
}

/** Parse a JSON body, mapping malformed JSON to a 400 instead of a 500. */
export async function readJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
}
