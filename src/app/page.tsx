import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { auth } from "@/auth";

/** Signed-in users land on the dashboard; the marketing page stays public. */
export default async function LandingPage() {
  if (await auth()) redirect("/dashboard");

  return (
    <main className="flex min-h-screen flex-col">
      <header className="container flex h-16 items-center justify-between">
        <div className="flex items-center gap-2 font-semibold">
          <FileText className="h-5 w-5 text-primary" aria-hidden />
          QuickQuote
        </div>
        <nav className="flex items-center gap-2">
          <Button variant="ghost" asChild>
            <Link href="/pricing">Pricing</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/login">Log in</Link>
          </Button>
          <Button asChild>
            <Link href="/signup">Sign up</Link>
          </Button>
        </nav>
      </header>

      <section className="container flex flex-1 flex-col items-center justify-center gap-6 py-24 text-center">
        <h1 className="max-w-2xl text-4xl font-bold tracking-tight sm:text-5xl">
          Quotes and estimates your clients can approve in one click
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          Build branded quotes, share a public link, and get sign-off faster. Built for small businesses
          and contractors in the US.
        </p>
        <div className="flex gap-3">
          <Button size="lg" asChild>
            <Link href="/signup">Get started free</Link>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <Link href="/pricing">See pricing</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}
