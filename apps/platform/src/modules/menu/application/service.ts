import { getTenantDb } from "@cubierto/db";
import type { ServiceMenu } from "../domain/service";

/**
 * MENU-04: agotados durante el servicio. Lo usan OWNER y STAFF; los permisos (módulo MENU y una
 * membresía activa) los comprueban las acciones. Todo por getTenantDb (CLAUDE.md §6.1).
 */

const alive = { deletedAt: null } as const;
const byPosition = [{ position: "asc" as const }, { createdAt: "asc" as const }];

/** Todas las cartas del local con sus platos, publicadas primero; sin secciones vacías. */
export async function getServiceMenus(tenantId: string): Promise<ServiceMenu[]> {
  const menus = await getTenantDb(tenantId).menu.findMany({
    where: alive,
    orderBy: byPosition,
    select: {
      id: true,
      name: true,
      isPublished: true,
      sections: {
        where: alive,
        orderBy: byPosition,
        select: {
          id: true,
          name: true,
          items: { where: alive, orderBy: byPosition, select: { id: true, name: true, isAvailable: true } },
        },
      },
    },
  });
  return menus
    .map((menu) => ({ ...menu, sections: menu.sections.filter((section) => section.items.length > 0) }))
    .filter((menu) => menu.sections.length > 0)
    .sort((a, b) => Number(b.isPublished) - Number(a.isPublished));
}

/** "Reponer todo" al terminar el servicio: devuelve cuántos platos vuelven a estar disponibles. */
export async function restockAll(tenantId: string): Promise<number> {
  const updated = await getTenantDb(tenantId).menuItem.updateMany({ where: { ...alive, isAvailable: false, section: { ...alive, menu: alive } }, data: { isAvailable: true } });
  return updated.count;
}
