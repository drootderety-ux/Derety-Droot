import { NextResponse, type NextRequest } from "next/server";

// Auth.js v5 JWT session cookie names (plain over http, __Secure- over https).
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/**
 * Fast gate for the admin area: an anonymous request gets the same 404 as a
 * signed-in non-admin, so the area's existence is not revealed. The real
 * isAdmin check stays in the page and on every API route (DB, authoritative).
 */
export function middleware(req: NextRequest) {
  const hasSession = SESSION_COOKIES.some((name) => req.cookies.has(name));
  if (!hasSession) {
    return new NextResponse(null, { status: 404 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin/:path*"],
};
