import { ClientsView } from "./clients-view";

export const metadata = {
  title: "Clients — QuickQuote",
};

export default function ClientsPage() {
  return (
    <main className="container mx-auto max-w-3xl px-4 py-8">
      <ClientsView />
    </main>
  );
}
