"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { useLocale } from "@/components/locale-provider";
import { UsersTab } from "./users-tab";
import { PaymentsTab } from "./payments-tab";
import { PromoTab } from "./promo-tab";
import { AuditTab } from "./audit-tab";

const TAB_IDS = ["users", "payments", "promo", "audit"] as const;

type TabId = (typeof TAB_IDS)[number];

export function AdminView() {
  const { t } = useLocale();
  const [tab, setTab] = useState<TabId>("users");
  const tabLabels: Record<TabId, string> = {
    users: t.admin.tabUsers,
    payments: t.admin.tabPayments,
    promo: t.admin.tabPromo,
    audit: t.admin.tabAudit,
  };

  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label={t.admin.sectionsTitle}>
        {TAB_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
              tab === id ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
            )}
          >
            {tabLabels[id]}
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
