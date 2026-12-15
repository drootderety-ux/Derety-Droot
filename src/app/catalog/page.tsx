import { CatalogView } from "./catalog-view";

export const metadata = {
  title: "Price list — QuickQuote",
};

export default function CatalogPage() {
  return (
    <main className="container mx-auto max-w-3xl px-4 py-8">
      <CatalogView />
    </main>
  );
}
