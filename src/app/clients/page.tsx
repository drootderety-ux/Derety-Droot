import { ClientsView } from "./clients-view";
import { AppShell } from "@/components/app-shell";

export const metadata = {
  title: "Clients — QuickQuote",
};

export default function ClientsPage() {
  return (
    <AppShell>
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <ClientsView />
      </main>
    </AppShell>
  );
}
