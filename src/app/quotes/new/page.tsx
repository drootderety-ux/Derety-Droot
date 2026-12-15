import { QuoteEditor } from "@/components/quotes/quote-editor";
import { AppShell } from "@/components/app-shell";

export const metadata = {
  title: "New document — QuickQuote",
};

export default function NewQuotePage() {
  return (
    <AppShell>
      <main className="container mx-auto max-w-7xl px-4 py-8">
        <QuoteEditor mode="create" />
      </main>
    </AppShell>
  );
}
