import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";
import { es } from "@/i18n/es";
import { getPublicMenuData, getTableForToken, resolvePublicMenuTenant } from "@/modules/menu/application/public-menu";
import { menuCacheTag } from "@/modules/menu/domain/cache";
import { splitByAvailability } from "@/modules/menu/domain/availability";
import { parseAvoid } from "@/modules/menu/domain/public";
import { describeAvailability } from "@/modules/menu/ui/format";
import { PublicMenuView } from "@/modules/menu/ui/public-menu-view";

const t = es.publicMenu;

type Params = { slug: string };
type Search = { t?: string; sin?: string | string[]; q?: string };

/**
 * Caché (02-carta-qr §3): la carta se lee de la base de datos una vez y se guarda hasta que el
 * panel la cambia (`revalidateTag("tenant:<id>:menu")`, MENU-03). El local del slug, 5 minutos.
 * La página en sí se pinta en cada visita: depende de la hora (MENU-06) y de la mesa del QR.
 */
const tenantForSlug = (slug: string) => unstable_cache(() => resolvePublicMenuTenant(slug), ["public-menu-tenant", slug], { revalidate: 300 })();
const menuData = (tenantId: string) =>
  unstable_cache(() => getPublicMenuData(tenantId), ["public-menu", tenantId], { tags: [menuCacheTag(tenantId)], revalidate: 3600 })();

/** Tema por defecto de la carta (diseño §2, "cada local"). Los colores de cada local están pendientes de decidir. */
const theme = {
  "--carta-bg": "#FBFAF6",
  "--carta-ink": "#2B2118",
  "--carta-mute": "#5E5246",
  "--carta-line": "#E6DDCC",
  "--carta-chip": "#F1E8D6",
  "--carta-highlight": "#F5E9D2",
  "--carta-accent": "#C8553D",
  "--carta-sold-out": "#A8321F",
} as CSSProperties;

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await tenantForSlug(slug);
  if (!tenant) return {};
  return {
    title: t.metaTitle(tenant.name),
    description: t.metaDescription(tenant.name),
    // La carta de un local es pública y le interesa que la encuentren (el panel no se indexa).
    robots: { index: true, follow: true },
  };
}

/** MENU-01, MENU-05, MENU-06 · `app.<dominio>/c/<slug>`: la carta que se abre con el QR. Sin sesión ni cookies. */
export default async function PublicMenuPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Search> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const tenant = await tenantForSlug(slug);
  if (!tenant) notFound();

  const [data, table] = await Promise.all([menuData(tenant.tenantId), getTableForToken(tenant.tenantId, query.t)]);
  const { now, later } = splitByAvailability(data.menus, new Date(), data.timezone);
  const avoid = parseAvoid(([] as string[]).concat(query.sin ?? []));

  return (
    <div style={theme} className="min-h-dvh bg-[var(--carta-bg)] text-[1.0625rem] text-[var(--carta-ink)]">
      <div className="mx-auto flex max-w-3xl flex-col px-4 md:px-6 lg:max-w-6xl">
        <header className="pt-6 pb-2">
          <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{data.venueName || tenant.name}</h1>
          {table ? <p className="mt-1 font-[600] text-[var(--carta-mute)]">{t.table(table)}</p> : null}
        </header>
        <main>
          <PublicMenuView
            menus={now}
            later={later.map((menu) => ({ menu, when: describeAvailability(menu.availability) ?? "" }))}
            tableToken={table ? (query.t ?? null) : null}
            initialAvoid={avoid}
            initialQuery={typeof query.q === "string" ? query.q.slice(0, 80) : ""}
          />
        </main>
        <footer className="flex flex-col gap-2 border-t border-[var(--carta-line)] py-6 text-[0.9375rem]">
          <p className="font-[650]">{t.notice}</p>
          {data.allergenNoticeExtra ? <p>{data.allergenNoticeExtra}</p> : null}
          <p className="text-[var(--carta-mute)]">{t.vat}</p>
          <p className="text-sm text-[var(--carta-mute)]">{t.madeWith}</p>
        </footer>
      </div>
    </div>
  );
}
