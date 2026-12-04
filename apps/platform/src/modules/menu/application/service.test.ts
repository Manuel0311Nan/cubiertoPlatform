import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { ItemInput, MenuInput } from "../domain/menu";
import { countSoldOut } from "../domain/service";
import { createItem, createMenu, createSection, deleteItem, deleteMenu, setItemAvailable, setMenuPublished } from "./editor";
import { getServiceMenus, restockAll } from "./service";

const tenantIds: string[] = [];

async function tenant() {
  const suffix = uniqueSuffix();
  const db = getSystemDb();
  const created = await db.tenant.create({ data: { slug: `sv-${suffix}`, name: `Servicio ${suffix}` } });
  await db.venue.create({ data: { tenantId: created.id, name: `Servicio ${suffix}` } });
  tenantIds.push(created.id);
  return created.id;
}

const carta: MenuInput = { name: "Carta", description: null, type: "A_LA_CARTE", setPriceCents: null, availability: null };
const dish = (name: string): ItemInput => ({
  name,
  description: null,
  prices: [{ label: null, priceCents: 900 }],
  priceNote: null,
  allergens: [],
  mayContain: [],
  tags: [],
  isAvailable: true,
});

/** Una carta con una sección y esos platos; devuelve los ids en el mismo orden. */
async function menuWith(tenantId: string, name: string, dishes: string[], published = true) {
  const menuId = await createMenu(tenantId, { ...carta, name });
  if (published) await setMenuPublished(tenantId, menuId, true);
  const sectionId = (await createSection(tenantId, menuId, { name: "Platos", description: null }))!;
  const ids: string[] = [];
  for (const d of dishes) ids.push((await createItem(tenantId, sectionId, dish(d)))!);
  return { menuId, ids };
}

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.menuItem.deleteMany({ where });
  await db.menuSection.deleteMany({ where });
  await db.menu.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("MENU-04 · agotados en servicio", () => {
  test("MENU-04: lista las cartas publicadas primero, sin platos borrados ni cartas vacías", async () => {
    const tenantId = await tenant();
    await menuWith(tenantId, "Borrador", ["Tarta"], false);
    const main = await menuWith(tenantId, "Carta", ["Croquetas", "Bravas"]);
    await createMenu(tenantId, { ...carta, name: "Vacía" });
    await deleteItem(tenantId, main.ids[1]!);

    const menus = await getServiceMenus(tenantId);
    expect(menus.map((m) => [m.name, m.isPublished])).toEqual([
      ["Carta", true],
      ["Borrador", false],
    ]);
    expect(menus[0]!.sections[0]!.items.map((i) => i.name)).toEqual(["Croquetas"]);
  });

  test("MENU-04: marcar agotado y reponer todo; solo cuenta los platos que se ven", async () => {
    const tenantId = await tenant();
    const { ids } = await menuWith(tenantId, "Carta", ["Croquetas", "Bravas", "Tarta"]);
    const gone = await menuWith(tenantId, "Antigua", ["Gazpacho"]);
    await setItemAvailable(tenantId, ids[0]!, false);
    await setItemAvailable(tenantId, ids[2]!, false);
    await setItemAvailable(tenantId, gone.ids[0]!, false);
    await deleteMenu(tenantId, gone.menuId);
    expect(countSoldOut(await getServiceMenus(tenantId))).toBe(2);

    expect(await restockAll(tenantId)).toBe(2);
    expect(countSoldOut(await getServiceMenus(tenantId))).toBe(0);
    expect(await restockAll(tenantId)).toBe(0);
  });

  test("MENU-04: aislamiento: otro local no ve ni repone ni marca los platos de este", async () => {
    const a = await tenant();
    const b = await tenant();
    const { ids } = await menuWith(a, "Carta A", ["Croquetas"]);
    await setItemAvailable(a, ids[0]!, false);

    expect(await getServiceMenus(b)).toEqual([]);
    expect(await restockAll(b)).toBe(0);
    expect(await setItemAvailable(b, ids[0]!, true)).toBe(false);
    expect(countSoldOut(await getServiceMenus(a))).toBe(1);
  });
});

