import type { Metadata } from "next";
import Link from "next/link";
import { es } from "@/i18n/es";
import { restockAllAction } from "@/modules/menu/actions";
import { getServiceMenus } from "@/modules/menu/application/service";
import { MENU_PATH, SERVICE_PATH } from "@/modules/menu/domain/menu";
import { countSoldOut } from "@/modules/menu/domain/service";
import { ServiceBoard } from "@/modules/menu/ui/service-board";
import { requirePanel } from "@/modules/tenancy/panel";
import { SubmitButton } from "@/ui/forms/submit-button";
import { SectionPage } from "@/ui/panel/section-page";

const t = es.menu.service;

export const metadata: Metadata = { title: t.metaTitle };

type Params = { q?: string; confirmar?: string; aviso?: string; n?: string };

/**
 * MENU-04 · Agotados en servicio (OWNER y STAFF). Sin el módulo MENU, SectionPage ofrece activarlo.
 * "Reponer todo" pide confirmación en la propia página (`?confirmar=reponer`), como el editor.
 */
export default async function ServicePage({ searchParams }: { searchParams: Promise<Params> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;

  const [menus, params] = await Promise.all([getServiceMenus(panel.membership.tenantId), searchParams]);
  const soldOut = countSoldOut(menus);
  const restocked = params.aviso === "restocked" ? Number.parseInt(params.n ?? "0", 10) : null;
  const confirming = params.confirmar === "reponer" && soldOut > 0;

  return (
    <div className="flex max-w-[44rem] flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.title}</h1>
          <p className="max-w-[60ch] text-mute">{t.intro}</p>
        </div>
        {panel.membership.role === "OWNER" ? (
          <Link href={MENU_PATH} className="link py-2">
            {t.backToEditor}
          </Link>
        ) : null}
      </div>

      {restocked !== null && Number.isFinite(restocked) ? (
        <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm leading-snug">
          {t.restocked(restocked)}
        </p>
      ) : null}

      {confirming ? (
        <section aria-labelledby="reponer-titulo" className="flex flex-col gap-3 rounded-2xl border-2 border-ink bg-white p-4">
          <h2 id="reponer-titulo" className="text-[1.25rem] font-[750] tracking-[-0.02em]">
            {t.restockTitle}
          </h2>
          <p>{t.restockBody(soldOut)}</p>
          <div className="flex flex-wrap items-center gap-3">
            <form action={restockAllAction}>
              <SubmitButton className="btn btn-primary" pendingLabel={es.settings.saving}>
                {t.restockConfirm}
              </SubmitButton>
            </form>
            <Link href={SERVICE_PATH} className="link px-2 py-2.5">
              {t.cancel}
            </Link>
          </div>
        </section>
      ) : soldOut > 0 ? (
        <Link href={`${SERVICE_PATH}?confirmar=reponer`} className="btn self-start">
          {t.restock}
        </Link>
      ) : null}

      {menus.length === 0 ? (
        <p className="rounded-2xl border border-line bg-white p-5">{t.empty}</p>
      ) : (
        <ServiceBoard menus={menus} initialQuery={params.q ?? ""} />
      )}
    </div>
  );
}
