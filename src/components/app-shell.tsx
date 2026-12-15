import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { AppNav } from "./app-nav";

/**
 * Server shell for signed-in pages: resolves the session and renders the
 * shared navigation with the admin entry only for admins. Pages keep their
 * own <main> container.
 */
export async function AppShell({ children }: { children: React.ReactNode }) {
  const userId = (await auth())?.user?.id;
  const user = userId
    ? await prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } })
    : null;

  return (
    <>
      <AppNav isAdmin={user?.isAdmin === true} />
      {children}
    </>
  );
}
