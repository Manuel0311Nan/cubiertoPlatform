import { getTenantDb, Prisma } from "@cubierto/db";
import type { AllergenKey, MenuTagKey } from "../domain/allergens";
import { readAvailability, type Availability } from "../domain/availability";
import type { ItemInput, MenuInput, MenuTypeKey, SectionInput } from "../domain/menu";
import { readPrices, type PriceOption } from "../domain/price";
import { markTranslationsStale } from "./translations";

/**
 * MENU-02, MENU-03, MENU-06: cartas, secciones y platos del local. Todo por getTenantDb; los
 * permisos (módulo MENU y papel) los comprueban las acciones. Nada se borra de verdad: se marca
 * `deletedAt` (CLAUDE.md §11). MVP: un local por tenant.
 */

export interface MenuSummary {
  id: string;
  name: string;
  type: MenuTypeKey;
  isPublished: boolean;
  setPriceCents: number | null;
  availability: Availability;
  itemCount: number;
  /** MENU-11: platos importados que el dueño aún no ha revisado. */
  reviewCount: number;
}

export interface EditorItem {
  id: string;
  sectionId: string;
  name: string;
  description: string | null;
  prices: PriceOption[];
  priceNote: string | null;
  allergens: AllergenKey[];
  mayContain: AllergenKey[];
  tags: MenuTagKey[];
  isAvailable: boolean;
  /** MENU-11: importado y sin revisar. */
  needsReview: boolean;
  /** MENU-11: alérgenos que sugiere la IA; solo se marcan si el dueño los acepta. */
  suggestedAllergens: AllergenKey[];
  /** MENU-03: clave de la foto (media). */
  imageKey: string | null;
  /** MENU-07: el nombre no se traduce. */
  keepName: boolean;
}

export interface EditorSection {
  id: string;
  name: string;
  description: string | null;
  items: EditorItem[];
}

export interface MenuEditor extends Omit<MenuSummary, "itemCount" | "reviewCount"> {
  description: string | null;
  sections: EditorSection[];
}

export type Direction = "up" | "down";

const alive = { deletedAt: null } as const;
const byPosition = [{ position: "asc" as const }, { createdAt: "asc" as const }];

async function venueIdOf(tenantId: string): Promise<string> {
  const venue = await getTenantDb(tenantId).venue.findFirstOrThrow({ orderBy: { createdAt: "asc" }, select: { id: true } });
  return venue.id;
}

function toItem(item: {
  id: string;
  sectionId: string;
  name: string;
  description: string | null;
  prices: Prisma.JsonValue;
  priceNote: string | null;
  allergens: AllergenKey[];
  mayContain: AllergenKey[];
  tags: MenuTagKey[];
  isAvailable: boolean;
  needsReview: boolean;
  suggestedAllergens: AllergenKey[];
  imageKey: string | null;
  keepName: boolean;
}): EditorItem {
  return { ...item, prices: readPrices(item.prices) };
}

const itemSelect = {
  id: true,
  sectionId: true,
  name: true,
  description: true,
  prices: true,
  priceNote: true,
  allergens: true,
  mayContain: true,
  tags: true,
  isAvailable: true,
  needsReview: true,
  suggestedAllergens: true,
  imageKey: true,
  keepName: true,
} as const;

// ─── Cartas ────────────────────────────────────────────────────────────────────

export async function listMenus(tenantId: string): Promise<MenuSummary[]> {
  const db = getTenantDb(tenantId);
  const [menus, items] = await Promise.all([
    db.menu.findMany({
      where: alive,
      orderBy: byPosition,
      select: { id: true, name: true, type: true, isPublished: true, setPriceCents: true, availability: true },
    }),
    db.menuItem.findMany({ where: { ...alive, section: alive }, select: { needsReview: true, section: { select: { menuId: true } } } }),
  ]);
  const counts = new Map<string, number>();
  const toReview = new Map<string, number>();
  for (const item of items) {
    counts.set(item.section.menuId, (counts.get(item.section.menuId) ?? 0) + 1);
    if (item.needsReview) toReview.set(item.section.menuId, (toReview.get(item.section.menuId) ?? 0) + 1);
  }
  return menus.map((menu) => ({
    ...menu,
    availability: readAvailability(menu.availability),
    itemCount: counts.get(menu.id) ?? 0,
    reviewCount: toReview.get(menu.id) ?? 0,
  }));
}

/** La carta con sus secciones y platos, en orden. null si no es de este local o está borrada. */
export async function getMenuEditor(tenantId: string, menuId: string): Promise<MenuEditor | null> {
  const db = getTenantDb(tenantId);
  const menu = await db.menu.findFirst({
    where: { id: menuId, ...alive },
    select: { id: true, name: true, description: true, type: true, isPublished: true, setPriceCents: true, availability: true },
  });
  if (!menu) return null;
  const sections = await db.menuSection.findMany({
    where: { menuId, ...alive },
    orderBy: byPosition,
    select: { id: true, name: true, description: true },
  });
  const items = await db.menuItem.findMany({
    where: { sectionId: { in: sections.map((s) => s.id) }, ...alive },
    orderBy: byPosition,
    select: itemSelect,
  });
  return {
    ...menu,
    availability: readAvailability(menu.availability),
    sections: sections.map((section) => ({ ...section, items: items.filter((i) => i.sectionId === section.id).map(toItem) })),
  };
}

function menuData(input: MenuInput) {
  return {
    name: input.name,
    description: input.description,
    type: input.type,
    setPriceCents: input.type === "SET_MENU" ? input.setPriceCents : null,
    availability: input.availability === null ? Prisma.DbNull : (input.availability as Prisma.InputJsonValue),
  };
}

async function nextPosition(count: Promise<{ _max: { position: number | null } }>): Promise<number> {
  return ((await count)._max.position ?? -1) + 1;
}

export async function createMenu(tenantId: string, input: MenuInput): Promise<string> {
  const db = getTenantDb(tenantId);
  const [venueId, position] = await Promise.all([venueIdOf(tenantId), nextPosition(db.menu.aggregate({ where: alive, _max: { position: true } }))]);
  const menu = await db.menu.create({ data: { tenantId, venueId, position, ...menuData(input) }, select: { id: true } });
  return menu.id;
}

export async function updateMenu(tenantId: string, menuId: string, input: MenuInput): Promise<boolean> {
  const updated = await getTenantDb(tenantId).menu.updateMany({ where: { id: menuId, ...alive }, data: menuData(input) });
  if (updated.count === 1) await markTranslationsStale(tenantId, "Menu", menuId, { name: input.name, description: input.description });
  return updated.count === 1;
}

export type PublishResult = { ok: true } | { ok: false; code: "NOT_FOUND" } | { ok: false; code: "NEEDS_REVIEW"; count: number };

/** MENU-11: una carta con platos importados sin revisar no se publica. Dejar de publicar, siempre. */
export async function setMenuPublished(tenantId: string, menuId: string, isPublished: boolean): Promise<PublishResult> {
  const db = getTenantDb(tenantId);
  if (isPublished) {
    const pending = await db.menuItem.count({ where: { ...alive, needsReview: true, section: { ...alive, menuId } } });
    if (pending > 0) return { ok: false, code: "NEEDS_REVIEW", count: pending };
  }
  const updated = await db.menu.updateMany({ where: { id: menuId, ...alive }, data: { isPublished } });
  return updated.count === 1 ? { ok: true } : { ok: false, code: "NOT_FOUND" };
}

export async function deleteMenu(tenantId: string, menuId: string, now = new Date()): Promise<boolean> {
  const updated = await getTenantDb(tenantId).menu.updateMany({ where: { id: menuId, ...alive }, data: { deletedAt: now, isPublished: false } });
  return updated.count === 1;
}

/**
 * MENU-02: copia la carta con sus secciones y platos (útil para el menú del día o una temporada).
 * La copia sale sin publicar, al final, con "(copia)" en el nombre. Devuelve su id.
 */
export async function duplicateMenu(tenantId: string, menuId: string, copySuffix: string): Promise<string | null> {
  const source = await getMenuEditor(tenantId, menuId);
  if (!source) return null;
  const db = getTenantDb(tenantId);
  const [venueId, position] = await Promise.all([venueIdOf(tenantId), nextPosition(db.menu.aggregate({ where: alive, _max: { position: true } }))]);
  return db.$tenantTransaction(async (tx) => {
    const copy = await tx.menu.create({
      data: {
        tenantId,
        venueId,
        position,
        name: `${source.name} ${copySuffix}`.slice(0, 80),
        description: source.description,
        type: source.type,
        setPriceCents: source.setPriceCents,
        availability: source.availability === null ? Prisma.DbNull : (source.availability as Prisma.InputJsonValue),
        isPublished: false,
      },
      select: { id: true },
    });
    for (const [sectionIndex, section] of source.sections.entries()) {
      const newSection = await tx.menuSection.create({
        data: { tenantId, menuId: copy.id, name: section.name, description: section.description, position: sectionIndex },
        select: { id: true },
      });
      if (section.items.length === 0) continue;
      await tx.menuItem.createMany({
        data: section.items.map((item, itemIndex) => ({
          tenantId,
          sectionId: newSection.id,
          position: itemIndex,
          name: item.name,
          description: item.description,
          prices: item.prices as unknown as Prisma.InputJsonValue,
          priceNote: item.priceNote,
          allergens: item.allergens,
          mayContain: item.mayContain,
          tags: item.tags,
          isAvailable: true,
          needsReview: item.needsReview,
          suggestedAllergens: item.suggestedAllergens,
          // La copia comparte las fotos: por eso cambiar de foto no borra la anterior (media).
          imageKey: item.imageKey,
          keepName: item.keepName,
        })),
      });
    }
    return copy.id;
  });
}

/**
 * Sube o baja un elemento entre sus hermanos. Renumera todos (0, 1, 2…) para que posiciones
 * repetidas o con huecos no den saltos raros. Se llama dentro de una transacción.
 */
async function moveAmong(
  siblings: { id: string }[],
  id: string,
  direction: Direction,
  update: (id: string, position: number) => Promise<unknown>,
): Promise<boolean> {
  const index = siblings.findIndex((s) => s.id === id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index === -1 || target < 0 || target >= siblings.length) return false;
  const ordered = [...siblings];
  [ordered[index], ordered[target]] = [ordered[target]!, ordered[index]!];
  for (const [position, sibling] of ordered.entries()) await update(sibling.id, position);
  return true;
}

export async function moveMenu(tenantId: string, menuId: string, direction: Direction): Promise<boolean> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const siblings = await tx.menu.findMany({ where: alive, orderBy: byPosition, select: { id: true } });
    return moveAmong(siblings, menuId, direction, (id, position) => tx.menu.update({ where: { id }, data: { position } }));
  });
}

// ─── Secciones ─────────────────────────────────────────────────────────────────

export async function createSection(tenantId: string, menuId: string, input: SectionInput): Promise<string | null> {
  const db = getTenantDb(tenantId);
  const menu = await db.menu.findFirst({ where: { id: menuId, ...alive }, select: { id: true } });
  if (!menu) return null;
  const position = await nextPosition(db.menuSection.aggregate({ where: { menuId, ...alive }, _max: { position: true } }));
  const section = await db.menuSection.create({ data: { tenantId, menuId, position, ...input }, select: { id: true } });
  return section.id;
}

export async function updateSection(tenantId: string, sectionId: string, input: SectionInput): Promise<boolean> {
  const updated = await getTenantDb(tenantId).menuSection.updateMany({ where: { id: sectionId, ...alive }, data: input });
  if (updated.count === 1) await markTranslationsStale(tenantId, "MenuSection", sectionId, { name: input.name, description: input.description ?? null });
  return updated.count === 1;
}

/** Quita la sección y sus platos (borrado lógico). */
export async function deleteSection(tenantId: string, sectionId: string, now = new Date()): Promise<boolean> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const updated = await tx.menuSection.updateMany({ where: { id: sectionId, ...alive }, data: { deletedAt: now } });
    if (updated.count !== 1) return false;
    await tx.menuItem.updateMany({ where: { sectionId, ...alive }, data: { deletedAt: now } });
    return true;
  });
}

export async function moveSection(tenantId: string, sectionId: string, direction: Direction): Promise<boolean> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const section = await tx.menuSection.findFirst({ where: { id: sectionId, ...alive }, select: { menuId: true } });
    if (!section) return false;
    const siblings = await tx.menuSection.findMany({ where: { menuId: section.menuId, ...alive }, orderBy: byPosition, select: { id: true } });
    return moveAmong(siblings, sectionId, direction, (id, position) => tx.menuSection.update({ where: { id }, data: { position } }));
  });
}

// ─── Platos ────────────────────────────────────────────────────────────────────

/** Plato con el tipo de su carta (el formulario lo necesita: en un menú del día el precio es opcional). */
export async function getItem(tenantId: string, itemId: string): Promise<(EditorItem & { menuId: string; menuType: MenuTypeKey }) | null> {
  const item = await getTenantDb(tenantId).menuItem.findFirst({
    where: { id: itemId, ...alive, section: alive },
    select: { ...itemSelect, section: { select: { menuId: true, menu: { select: { type: true, deletedAt: true } } } } },
  });
  if (!item || item.section.menu.deletedAt) return null;
  const { section, ...rest } = item;
  return { ...toItem(rest), menuId: section.menuId, menuType: section.menu.type };
}

/** Sección viva con su carta: para crear un plato dentro. */
export async function getSectionContext(tenantId: string, sectionId: string): Promise<{ id: string; menuId: string; menuType: MenuTypeKey } | null> {
  const section = await getTenantDb(tenantId).menuSection.findFirst({
    where: { id: sectionId, ...alive, menu: alive },
    select: { id: true, menuId: true, menu: { select: { type: true } } },
  });
  return section ? { id: section.id, menuId: section.menuId, menuType: section.menu.type } : null;
}

/** Guardar la ficha de un plato es revisarlo (MENU-11): deja de estar pendiente. */
function itemData(input: ItemInput) {
  return { ...input, prices: input.prices as unknown as Prisma.InputJsonValue, needsReview: false };
}

export async function createItem(tenantId: string, sectionId: string, input: ItemInput): Promise<string | null> {
  const section = await getSectionContext(tenantId, sectionId);
  if (!section) return null;
  const db = getTenantDb(tenantId);
  const position = await nextPosition(db.menuItem.aggregate({ where: { sectionId, ...alive }, _max: { position: true } }));
  const item = await db.menuItem.create({ data: { tenantId, sectionId, position, ...itemData(input) }, select: { id: true } });
  return item.id;
}

export async function updateItem(tenantId: string, itemId: string, input: ItemInput): Promise<boolean> {
  const db = getTenantDb(tenantId);
  const updated = await db.menuItem.updateMany({ where: { id: itemId, ...alive }, data: itemData(input) });
  if (updated.count !== 1) return false;
  // MENU-07: con otro texto en español, sus traducciones dejan de publicarse hasta revisarlas.
  const item = await db.menuItem.findFirst({ where: { id: itemId }, select: { name: true, description: true, priceNote: true, keepName: true } });
  if (item) await markTranslationsStale(tenantId, "MenuItem", itemId, item);
  return true;
}

export async function deleteItem(tenantId: string, itemId: string, now = new Date()): Promise<boolean> {
  const updated = await getTenantDb(tenantId).menuItem.updateMany({ where: { id: itemId, ...alive }, data: { deletedAt: now } });
  return updated.count === 1;
}

/** MENU-04: agotado / disponible. */
export async function setItemAvailable(tenantId: string, itemId: string, isAvailable: boolean): Promise<boolean> {
  const updated = await getTenantDb(tenantId).menuItem.updateMany({ where: { id: itemId, ...alive }, data: { isAvailable } });
  return updated.count === 1;
}

export async function moveItem(tenantId: string, itemId: string, direction: Direction): Promise<boolean> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const item = await tx.menuItem.findFirst({ where: { id: itemId, ...alive }, select: { sectionId: true } });
    if (!item) return false;
    const siblings = await tx.menuItem.findMany({ where: { sectionId: item.sectionId, ...alive }, orderBy: byPosition, select: { id: true } });
    return moveAmong(siblings, itemId, direction, (id, position) => tx.menuItem.update({ where: { id }, data: { position } }));
  });
}
