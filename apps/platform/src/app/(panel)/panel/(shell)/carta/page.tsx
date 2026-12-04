import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { es } from "@/i18n/es";
import { listMenus } from "@/modules/menu/application/editor";
import Link from "next/link";
import { menuFormValues, menuPath, SERVICE_PATH } from "@/modules/menu/domain/menu";
import { IMPORT_PATH } from "@/modules/menu/domain/menu-import";
import { MenuForm } from "@/modules/menu/ui/menu-form";
import { requirePanel } from "@/modules/tenancy/panel";
import { Alert } from "@/ui/forms/field-error";
import { SectionPage } from "@/ui/panel/section-page";

const t = es.menu.editor;

export const metadata: Metadata = { title: es.menu.metaTitle };

/**
 * MENU-02 · Carta: abre la primera carta del local, o el alta de la primera si aún no hay.
 * Al personal lo lleva a los agotados en servicio (MENU-04).
 */
export default async function MenuHome({ searchParams }: { searchParams: Promise<{ aviso?: string; error?: string }> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  // MENU-04: el personal no edita la carta (00-plataforma §3); su pantalla es la de agotados.
  if (panel.membership.role !== "OWNER") redirect(SERVICE_PATH);

  const [menus, params] = await Promise.all([listMenus(panel.membership.tenantId), searchParams]);
  const first = menus[0];
  if (first) redirect(`${menuPath(first.id)}${params.aviso ? `?aviso=${encodeURIComponent(params.aviso)}` : params.error ? "?error=notFound" : ""}`);

  return (
    <SectionPage section="menu">
      {params.aviso === "menuDeleted" ? (
        <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm leading-snug">
          {t.notices.menuDeleted}
        </p>
      ) : null}
      {params.error ? <Alert>{t.notFound}</Alert> : null}
      <div className="flex max-w-[40rem] flex-col gap-4">
        <div>
          <h2 className="text-[1.5rem] font-[750] tracking-[-0.02em]">{t.emptyTitle}</h2>
          <p className="max-w-[60ch] text-mute">{t.emptyBody}</p>
        </div>
        {/* MENU-11: lo más rápido para un local nuevo es leer la carta de papel. */}
        <div className="flex flex-col gap-2 rounded-2xl border-2 border-saffron bg-white p-4 md:p-5">
          <h3 className="text-[1.25rem] font-[750] tracking-[-0.02em]">{es.menu.import.title}</h3>
          <p className="max-w-[60ch] text-mute">{es.menu.import.intro}</p>
          <Link href={IMPORT_PATH} className="btn btn-primary self-start">
            {t.importLink}
          </Link>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 md:p-5">
          <MenuForm menuId={null} initial={{ ...menuFormValues(), name: es.menu.types.A_LA_CARTE.name }} cancelHref="/panel" />
        </div>
      </div>
    </SectionPage>
  );
}
