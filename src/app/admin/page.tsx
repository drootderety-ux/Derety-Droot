import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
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
  const userId = (await auth())?.user?.id;
  if (!userId) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isAdmin: true, isActive: true },
  });
  if (!user?.isAdmin || user.isActive === false) {
    notFound();
  }

  return (
    <main className="container mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">Admin</h1>
      <AdminView />
    </main>
  );
}
