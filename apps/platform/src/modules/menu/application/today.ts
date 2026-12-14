import { getTenantDb } from "@cubierto/db";
import { isAvailableAt, readAvailability } from "../domain/availability";
import { summarizeMenus, type TodayMenu } from "../domain/today";

/**
 * PLT-13 · Hoy, la parte de la carta: cartas publicadas y la que está en vigor ahora (MENU-06) y
 * lo agotado (MENU-04). Del local de la sesión (getTenantDb); la zona horaria es la del local.
 */

const alive = { deletedAt: null } as const;
const byPosition = [{ position: "asc" as const }, { createdAt: "asc" as const }];

export async function getTodayMenu(tenantId: string, timeZone: string, now = new Date()): Promise<TodayMenu> {
  const menus = await getTenantDb(tenantId).menu.findMany({
    where: alive,
    orderBy: byPosition,
    select: {
      id: true,
      name: true,
      isPublished: true,
      availability: true,
      sections: {
        where: alive,
        orderBy: byPosition,
        select: { items: { where: alive, orderBy: byPosition, select: { id: true, name: true, isAvailable: true } } },
      },
    },
  });
  return summarizeMenus(
    menus.map((menu) => ({
      id: menu.id,
      name: menu.name,
      isPublished: menu.isPublished,
      availableNow: isAvailableAt(readAvailability(menu.availability), now, timeZone),
      items: menu.sections.flatMap((section) => section.items),
    })),
  );
}
