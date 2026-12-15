"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocale } from "@/components/locale-provider";
import { cn } from "@/lib/utils";

/** Primary destinations for a signed-in user; admin is conditional. */
const NAV_LINKS = [
  { href: "/dashboard", key: "dashboard" },
  { href: "/clients", key: "clients" },
  { href: "/catalog", key: "priceList" },
] as const;

/**
 * Shared top navigation for signed-in pages (Этап 7 polish): one place for
 * branding, primary links, and the settings/admin/sign-out menu. Touch
 * targets are 44px (h-11) per the acceptance criteria.
 */
export function AppNav({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useLocale();
  const pathname = usePathname();
  const router = useRouter();

  async function signOut() {
    await fetch("/api/auth/signout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const isActive = (href: string) => pathname.startsWith(href);

  return (
    <header className="border-b bg-background">
      <div className="container flex h-14 items-center justify-between gap-4 px-4">
        <div className="flex min-w-0 items-center gap-6">
          <Link href="/dashboard" className="flex shrink-0 items-center gap-2 font-semibold">
            <FileText className="h-5 w-5 text-primary" aria-hidden />
            <span className="hidden sm:inline">QuickQuote</span>
          </Link>
          <nav className="flex items-center gap-1" aria-label={t.nav.menu}>
            {NAV_LINKS.map(({ href, key }) => (
              <Link
                key={href}
                href={href}
                aria-current={isActive(href) ? "page" : undefined}
                className={cn(
                  "flex h-11 items-center rounded-md px-3 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground",
                  isActive(href) ? "text-foreground" : "text-muted-foreground"
                )}
              >
                {t.nav[key]}
              </Link>
            ))}
          </nav>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-11 px-3">
              {t.nav.settings}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem asChild className="h-11 cursor-pointer">
              <Link href="/settings/company">{t.nav.company}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="h-11 cursor-pointer">
              <Link href="/settings/account">{t.nav.account}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="h-11 cursor-pointer">
              <Link href="/settings/billing">{t.nav.billing}</Link>
            </DropdownMenuItem>
            {isAdmin ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild className="h-11 cursor-pointer">
                  <Link href="/admin">{t.nav.admin}</Link>
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="h-11 cursor-pointer" onSelect={() => void signOut()}>
              {t.nav.signOut}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
