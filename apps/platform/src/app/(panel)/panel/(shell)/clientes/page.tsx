import type { Metadata } from "next";
import Link from "next/link";
import { es } from "@/i18n/es";
import { searchCustomers } from "@/modules/reservations/application/customers";
import { requirePanel } from "@/modules/tenancy/panel";
import { SectionPage } from "@/ui/panel/section-page";

const t = es.customers;

export const metadata: Metadata = { title: t.metaTitle };

type Search = { q?: string };

/** RES-13 · Clientes: lista con búsqueda por nombre, teléfono o email. Sin datos de salud. */
export default async function CustomersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("RESERVATIONS")) return <SectionPage section="customers" />;
  const q = ((await searchParams).q ?? "").slice(0, 80);
  const { items, more } = await searchCustomers(panel.membership.tenantId, q);

  return (
    <SectionPage section="customers">
      <div className="flex max-w-[52rem] flex-col gap-5">
        <search>
          <form method="get" action="/panel/clientes" className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="customer-q" className="text-sm font-[650]">
                {t.search}
              </label>
              <input
                id="customer-q"
                name="q"
                type="search"
                defaultValue={q}
                maxLength={80}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="search"
                className="input w-[min(22rem,80vw)]"
              />
            </div>
            <button type="submit" className="btn min-h-11">
              {t.searchSubmit}
            </button>
            {q ? (
              <Link href="/panel/clientes" className="link self-center">
                {t.clear}
              </Link>
            ) : null}
          </form>
        </search>

        {items.length === 0 ? (
          <p role="status" className="text-mute">
            {q ? t.noResults(q) : t.empty}
          </p>
        ) : (
          <ul aria-label={t.resultsLabel} className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
            {items.map((c) => (
              <li key={c.id}>
                <Link href={`/panel/clientes/${c.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-paper">
                  <span className="font-[650]">{c.name || t.noName}</span>
                  <span className="text-sm text-mute">{[c.phone, c.email, t.visits(c.visitCount, c.noShowCount)].filter(Boolean).join(" · ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {more ? <p className="text-mute">{t.more}</p> : null}
      </div>
    </SectionPage>
  );
}
