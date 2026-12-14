/** PLT-13 · Hoy, la parte de la carta. Funciones puras. */

export interface TodayMenuInput {
  id: string;
  name: string;
  isPublished: boolean;
  /** Dentro de su horario ahora mismo (MENU-06); una carta sin horario siempre lo está. */
  availableNow: boolean;
  items: { id: string; name: string; isAvailable: boolean }[];
}

export interface TodayMenu {
  /** Cartas que no están borradas, publicadas o no. */
  total: number;
  /** Publicadas y en su horario: las que ve ahora el comensal, en su orden. */
  live: { id: string; name: string; dishes: number }[];
  /** Publicadas pero fuera de su horario (el menú del día por la noche, por ejemplo). */
  later: { id: string; name: string }[];
  /** Sin publicar: borradores que el comensal no ve. */
  drafts: { id: string; name: string }[];
  /** Platos agotados (MENU-04) de las cartas publicadas primero, con el nombre de su carta. */
  soldOut: { id: string; name: string; menuName: string }[];
}

export function summarizeMenus(menus: readonly TodayMenuInput[]): TodayMenu {
  const published = menus.filter((m) => m.isPublished);
  const ordered = [...published, ...menus.filter((m) => !m.isPublished)];
  // Un plato puede repetirse en dos cartas (copias): cada fila es un plato distinto, con su id.
  return {
    total: menus.length,
    live: published.filter((m) => m.availableNow).map((m) => ({ id: m.id, name: m.name, dishes: m.items.length })),
    later: published.filter((m) => !m.availableNow).map((m) => ({ id: m.id, name: m.name })),
    drafts: menus.filter((m) => !m.isPublished).map((m) => ({ id: m.id, name: m.name })),
    soldOut: ordered.flatMap((m) => m.items.filter((i) => !i.isAvailable).map((i) => ({ id: i.id, name: i.name, menuName: m.name }))),
  };
}
