import { es } from "@/i18n/es";
import { requireOwner } from "@/modules/tenancy/panel";
import { SectionHeading } from "@/ui/panel/section-page";
import { SettingsTab } from "@/ui/panel/settings-tab";

const t = es.settings;

/**
 * Ajustes (D17–D19): solo para el responsable (00-plataforma §3: STAFF no ve facturación ni equipo).
 * Apartados: El local (PLT-04), Mesas (PLT-05), Plano (RES-21) y Reservas (RES-11, si el local las tiene) y Equipo (PLT-03) y Plan y factura (BILL-10).
 */
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const panel = await requireOwner();
  return (
    <div className="flex flex-col gap-6">
      <SectionHeading section="settings" />
      <nav aria-label={t.tabsLabel} className="border-b border-line">
        <ul className="flex gap-1 overflow-x-auto">
          <li>
            <SettingsTab href="/panel/ajustes/local">{t.tabs.venue}</SettingsTab>
          </li>
          <li>
            <SettingsTab href="/panel/ajustes/mesas">{t.tabs.tables}</SettingsTab>
          </li>
          {panel.modules.includes("RESERVATIONS") ? (
            <li>
              <SettingsTab href="/panel/ajustes/plano">{t.tabs.floor}</SettingsTab>
            </li>
          ) : null}
          {panel.modules.includes("RESERVATIONS") ? (
            <li>
              <SettingsTab href="/panel/ajustes/reservas">{t.tabs.reservations}</SettingsTab>
            </li>
          ) : null}
          <li>
            <SettingsTab href="/panel/ajustes/equipo">{t.tabs.team}</SettingsTab>
          </li>
          <li>
            <SettingsTab href="/panel/ajustes/plan">{t.tabs.plan}</SettingsTab>
          </li>
        </ul>
      </nav>
      {children}
    </div>
  );
}
