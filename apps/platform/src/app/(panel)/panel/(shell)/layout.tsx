import type { Metadata } from "next";
import { after } from "next/server";
import { es } from "@/i18n/es";
import { BillingBanner } from "@/modules/billing/ui/billing-banner";
import { sweepOutboxOpportunistically } from "@/modules/notifications/application/outbox";
import { requirePanel } from "@/modules/tenancy/panel";
import { PanelShell } from "@/ui/panel/panel-shell";

export const metadata: Metadata = { title: es.panel.metaTitle };

/** Panel del local (PLT-02, paso 5 del primer hito). El local sale de la sesión, nunca de la URL. */
export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const panel = await requirePanel();
  // PLT-08, barrido oportunista: reintentos del outbox mientras hay actividad (como mucho uno por minuto).
  after(() => sweepOutboxOpportunistically());
  return (
    <PanelShell panel={panel}>
      <BillingBanner tenantId={panel.membership.tenantId} isOwner={panel.membership.role === "OWNER"} />
      {children}
    </PanelShell>
  );
}
