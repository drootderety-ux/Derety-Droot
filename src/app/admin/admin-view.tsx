"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { UsersTab } from "./users-tab";
import { PaymentsTab } from "./payments-tab";
import { PromoTab } from "./promo-tab";
import { AuditTab } from "./audit-tab";

const TABS = [
  { id: "users", label: "Users" },
  { id: "payments", label: "Payments" },
  { id: "promo", label: "Promo codes" },
  { id: "audit", label: "Audit log" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export function AdminView() {
  const [tab, setTab] = useState<TabId>("users");

  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Admin sections">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            onClick={() => setTab(entry.id)}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
              tab === entry.id ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
            )}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === "users" ? <UsersTab /> : null}
      {tab === "payments" ? <PaymentsTab /> : null}
      {tab === "promo" ? <PromoTab /> : null}
      {tab === "audit" ? <AuditTab /> : null}
    </div>
  );
}
