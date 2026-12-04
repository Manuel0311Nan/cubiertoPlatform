import { matchesSearch } from "./public";

/** MENU-04: lo que ve el personal en la pantalla de agotados (sin precios ni alérgenos). */

export interface ServiceItem {
  id: string;
  name: string;
  isAvailable: boolean;
}

export interface ServiceSection {
  id: string;
  name: string;
  items: ServiceItem[];
}

export interface ServiceMenu {
  id: string;
  name: string;
  isPublished: boolean;
  sections: ServiceSection[];
}

export function countSoldOut(menus: readonly ServiceMenu[]): number {
  return menus.reduce((total, menu) => total + menu.sections.reduce((n, section) => n + section.items.filter((item) => !item.isAvailable).length, 0), 0);
}

/** Aplica los cambios aún sin confirmar (un toque) sobre lo que llegó del servidor. */
export function withAvailability(menus: readonly ServiceMenu[], pending: ReadonlyMap<string, boolean>): ServiceMenu[] {
  if (pending.size === 0) return [...menus];
  return menus.map((menu) => ({
    ...menu,
    sections: menu.sections.map((section) => ({
      ...section,
      items: section.items.map((item) => (pending.has(item.id) ? { ...item, isAvailable: pending.get(item.id)! } : item)),
    })),
  }));
}

/** Búsqueda por nombre (sin tildes ni mayúsculas); quita secciones y cartas que se quedan vacías. */
export function searchService(menus: readonly ServiceMenu[], query: string): ServiceMenu[] {
  if (query.trim() === "") return [...menus];
  return menus
    .map((menu) => ({
      ...menu,
      sections: menu.sections
        .map((section) => ({ ...section, items: section.items.filter((item) => matchesSearch({ name: item.name, description: null }, query)) }))
        .filter((section) => section.items.length > 0),
    }))
    .filter((menu) => menu.sections.length > 0);
}
