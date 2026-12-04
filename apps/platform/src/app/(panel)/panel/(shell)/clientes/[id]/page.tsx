import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { es } from "@/i18n/es";
import { getCustomer } from "@/modules/reservations/application/customers";
import { anonymizeCustomerAction } from "@/modules/reservations/staff-actions";
import { CustomerNotesForm } from "@/modules/reservations/ui/customer-notes-form";
import { requirePanel } from "@/modules/tenancy/panel";
import { SectionPage } from "@/ui/panel/section-page";

const t = es.customers;

export const metadata: Metadata = { title: t.profileMetaTitle };

const longDate = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const formatDate = (date: string) => longDate.format(new Date(`${date}T00:00:00Z`));

/** RES-13 · ficha de un cliente: contacto, visitas, no presentados, notas, alergias e historial. */
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("RESERVATIONS")) return <SectionPage section="customers" />;
  const { id } = await params;
  const customer = await getCustomer(panel.membership.tenantId, id);
  if (!customer) notFound();
  const timezone = panel.venue?.timezone ?? "Europe/Madrid";
  const since = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: timezone }).format(customer.createdAt);

  return (
    <div className="flex max-w-[52rem] flex-col gap-6">
      <Link href="/panel/clientes" className="link self-start">
        {t.back}
      </Link>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em] md:text-[2.125rem]">{customer.name || t.noName}</h1>
        <p className="text-mute">{t.since(since)}</p>
      </div>

      {customer.anonymized ? (
        <p className="rounded-2xl border border-line bg-white p-5">{t.anonymized}</p>
      ) : (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-2xl border border-line bg-white p-5">
            <dt className="text-mute">{t.phone}</dt>
            <dd className="font-[650]">{customer.phone ? <a href={`tel:${customer.phone}`} className="link">{customer.phone}</a> : "—"}</dd>
            <dt className="text-mute">{t.email}</dt>
            <dd className="font-[650] break-all">{customer.email ?? "—"}</dd>
            <dt className="text-mute">{t.stats.visits}</dt>
            <dd className="font-[650]">{customer.visitCount}</dd>
            <dt className="text-mute">{t.stats.noShows}</dt>
            <dd className="font-[650]">{customer.noShowCount}</dd>
          </dl>
          {customer.marketingConsent ? <p className="text-sm">{t.marketing}</p> : null}

          {customer.dietaryNotes ? (
            <section aria-labelledby="dietary-title" className="flex flex-col gap-1.5 rounded-2xl border-2 border-saffron bg-white p-5">
              <h2 id="dietary-title" className="font-[750]">
                {t.dietary}
              </h2>
              <p>{customer.dietaryNotes}</p>
              <p className="text-sm text-mute">{t.dietaryHint}</p>
            </section>
          ) : null}

          <CustomerNotesForm id={customer.id} notes={customer.notes} />
        </>
      )}

      <section aria-labelledby="history-title" className="flex flex-col gap-3">
        <h2 id="history-title" className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
          {t.history}
        </h2>
        {customer.history.length === 0 ? (
          <p className="text-mute">{t.historyEmpty}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
            {customer.history.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 px-4 py-3">
                <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <Link href={`/panel/reservas?dia=${r.date}`} className="link font-[650]">
                    {t.historyItem(formatDate(r.date), r.time, r.partySize)}
                  </Link>
                  <span className="text-sm">{t.statusLabels[r.status]}</span>
                </span>
                <span className="text-sm text-mute">
                  {t.sourceLabels[r.source]} · {r.code}
                </span>
                {r.customerComment ? <span className="text-sm">{r.customerComment}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {panel.membership.role === "OWNER" && !customer.anonymized ? (
        <details className="text-sm">
          <summary className="btn min-h-11 cursor-pointer list-none px-3.5">{t.anonymize.open}</summary>
          <div className="mt-2 flex max-w-[40rem] flex-col gap-2 rounded-xl border-2 border-tomato bg-white p-4">
            <p className="font-[650]">{t.anonymize.title}</p>
            <p>{t.anonymize.body}</p>
            <form action={anonymizeCustomerAction}>
              <input type="hidden" name="id" value={customer.id} />
              <button type="submit" className="btn min-h-11 border-tomato px-3.5 text-tomato-ink">
                {t.anonymize.confirm}
              </button>
            </form>
          </div>
        </details>
      ) : null}
    </div>
  );
}
