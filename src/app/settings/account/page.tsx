import { AppShell } from "@/components/app-shell";
import { AccountSettingsView } from "./account-settings-view";

export const metadata = {
  title: "Account settings — QuickQuote",
};

/** Language, password, and session (Этап 7). */
export default function AccountSettingsPage() {
  return (
    <AppShell>
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <AccountSettingsView />
      </main>
    </AppShell>
  );
}
