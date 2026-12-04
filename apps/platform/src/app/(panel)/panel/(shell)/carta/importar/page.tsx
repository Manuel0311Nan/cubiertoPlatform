import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { es } from "@/i18n/es";
import { listMenus } from "@/modules/menu/application/editor";
import { ImportForm } from "@/modules/menu/ui/import-form";
import { MenuTabs } from "@/modules/menu/ui/menu-tabs";
import { requirePanel } from "@/modules/tenancy/panel";
import { SectionHeading, SectionPage } from "@/ui/panel/section-page";

export const metadata: Metadata = { title: es.menu.import.metaTitle };
// MENU-11: la acción de esta página sigue leyendo la carta en `after()` tras responder; una carta de
// 8 fotos con 3 lecturas a la vez cabe de sobra en 5 minutos (máximo de Vercel Hobby con Fluid compute).
export const maxDuration = 300;

/** MENU-11: crear la carta desde fotos o un PDF. Solo OWNER con el módulo de carta. */
export default async function ImportMenuPage() {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  if (panel.membership.role !== "OWNER") notFound();
  const menus = await listMenus(panel.membership.tenantId);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading section="menu" />
      {menus.length > 0 ? <MenuTabs menus={menus} currentId="import" /> : null}
      <div className="max-w-[40rem] rounded-2xl border border-line bg-white p-4 md:p-5">
        <ImportForm />
      </div>
    </div>
  );
}
