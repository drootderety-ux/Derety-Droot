import { QuoteEditor } from "@/components/quotes/quote-editor";

export const metadata = {
  title: "Edit document — QuickQuote",
};

export default function EditQuotePage({ params }: { params: { quoteId: string } }) {
  return (
    <main className="container mx-auto max-w-7xl px-4 py-8">
      <QuoteEditor mode="edit" quoteId={params.quoteId} />
    </main>
  );
}
