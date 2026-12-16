import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActivePageUser } from "@/lib/page-auth";
import { AdminView } from "./admin-view";

export const metadata = {
  title: "Admin — QuickQuote",
};

/**
 * Admin area (Change #1). The DB check is authoritative; non-admins and
 * anonymous visitors get the same 404 so the area's existence is not revealed
 * (the middleware already drops anonymous cookie-less requests).
 */
export default async function AdminPage() {
  // Same session recheck as the API routes (owner review round 4): a
  // deactivated admin or a revoked session is dropped before the admin check.
  const userId = await getActivePageUser();
  if (!userId) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isAdmin: true },
  });
  if (!user?.isAdmin) {
    notFound();
  }

  return (
    <main className="container mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">Admin</h1>
      <AdminView />
    </main>
  );
}
