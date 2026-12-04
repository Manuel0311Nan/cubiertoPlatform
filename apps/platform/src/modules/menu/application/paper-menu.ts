import { getTenantSlug } from "@/modules/tenancy/application/panel-data";
import type { PublicMenu } from "../domain/public";
import { qrTargetUrl } from "../domain/qr";
import { getPublicMenuData } from "./public-menu";

/**
 * MENU-10: lo que lleva la carta en papel. Los mismos datos que la carta pública (MENU-01): solo
 * cartas publicadas, con sus secciones y platos vivos, y el QR general del local.
 */
export interface PaperMenu {
  slug: string;
  venueName: string;
  timezone: string;
  allergenNoticeExtra: string | null;
  menu: PublicMenu;
  qrUrl: string;
}

/** null si la carta no existe, es de otro local, está borrada o sin publicar. */
export async function getPaperMenu(tenantId: string, menuId: string, baseUrl: string): Promise<PaperMenu | null> {
  const [data, slug] = await Promise.all([getPublicMenuData(tenantId), getTenantSlug(tenantId)]);
  const menu = data.menus.find((m) => m.id === menuId);
  if (!menu || !slug) return null;
  return {
    slug,
    venueName: data.venueName,
    timezone: data.timezone,
    allergenNoticeExtra: data.allergenNoticeExtra,
    menu,
    qrUrl: qrTargetUrl(baseUrl, slug),
  };
}
