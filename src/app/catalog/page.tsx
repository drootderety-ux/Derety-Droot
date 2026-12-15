import { CatalogView } from "./catalog-view";
import { AppShell } from "@/components/app-shell";

export const metadata = {
  title: "Price list — QuickQuote",
};

export default function CatalogPage() {
  return (
    <AppShell>
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <CatalogView />
      </main>
    </AppShell>
  );
}
