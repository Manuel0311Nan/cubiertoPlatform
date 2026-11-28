import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { es } from "@/i18n/es";
import { listMenus } from "@/modules/menu/application/editor";
import { MENU_PATH, menuFormValues } from "@/modules/menu/domain/menu";
import { MenuForm } from "@/modules/menu/ui/menu-form";
import { MenuTabs } from "@/modules/menu/ui/menu-tabs";
import { requirePanel } from "@/modules/tenancy/panel";
import { SectionHeading, SectionPage } from "@/ui/panel/section-page";

export const metadata: Metadata = { title: es.menu.metaTitle };

/** MENU-02: nueva carta (menú del día, bebidas, temporada…). */
export default async function NewMenuPage() {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  if (panel.membership.role !== "OWNER") notFound();
  const menus = await listMenus(panel.membership.tenantId);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading section="menu" />
      <MenuTabs menus={menus} currentId="new" />
      <div className="max-w-[40rem] rounded-2xl border border-line bg-white p-4 md:p-5">
        <MenuForm menuId={null} initial={menuFormValues()} cancelHref={MENU_PATH} />
      </div>
    </div>
  );
}
