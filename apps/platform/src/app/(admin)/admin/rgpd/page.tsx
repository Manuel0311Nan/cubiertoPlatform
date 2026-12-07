import type { Metadata } from "next";
import { adminPrivacy as t } from "@/i18n/es-rgpd";
import { listCanceledTenants } from "@/modules/privacy/application/canceled-tenants";
import { PrivacySearch } from "@/modules/privacy/ui/privacy-search";

export const metadata: Metadata = { title: t.metaTitle };

const dateFormat = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Madrid" });

/** PLT-10 · Superadmin → RGPD: peticiones de acceso y borrado, y locales dados de baja. El layout ya exige superadmin. */
export default async function AdminPrivacyPage() {
  const canceled = await listCanceledTenants();
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-8 px-5 py-7 md:px-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.title}</h1>
        <p className="max-w-[62ch] text-mute">{t.intro}</p>
      </div>
      <p className="max-w-[62ch] rounded-xl border-2 border-saffron bg-white p-3 text-sm leading-snug">{t.legalPending}</p>

      <PrivacySearch />

      <section aria-labelledby="canceled-title" className="flex flex-col gap-2">
        <h2 id="canceled-title" className="text-[1.25rem] font-[750]">
          {t.scheduled.title}
        </h2>
        <p className="max-w-[62ch] text-mute">{t.scheduled.intro}</p>
        {canceled.length === 0 ? (
          <p className="text-mute">{t.scheduled.none}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
            {canceled.map((tenant) => (
              <li key={tenant.tenantId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <b className="font-[700]">{tenant.name}</b>
                <span className="text-sm text-mute">
                  {tenant.anonymizedAt ? t.scheduled.done(dateFormat.format(tenant.anonymizedAt)) : t.scheduled.due(dateFormat.format(tenant.dueAt))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
