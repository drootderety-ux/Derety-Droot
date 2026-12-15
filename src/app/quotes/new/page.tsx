import { QuoteEditor } from "@/components/quotes/quote-editor";

export const metadata = {
  title: "New document — QuickQuote",
};

export default function NewQuotePage() {
  return (
    <main className="container mx-auto max-w-7xl px-4 py-8">
      <QuoteEditor mode="create" />
    </main>
  );
}
