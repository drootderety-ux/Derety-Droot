import { CompanySettingsView } from "./company-settings-view";

export const metadata = {
  title: "Company settings — QuickQuote",
};

export default function CompanySettingsPage() {
  return (
    <main className="container mx-auto max-w-3xl px-4 py-8">
      <CompanySettingsView />
    </main>
  );
}
