import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { ItemInput, MenuInput } from "../domain/menu";
import { createItem, createMenu, createSection, setItemAvailable, setMenuPublished } from "./editor";
import { getTodayMenu } from "./today";

const tenantIds: string[] = [];
// Lunes 14 de diciembre de 2026, 21:00 en Madrid: el menú del día (13:00–16:00) ya no está en vigor.
const NOW = new Date("2026-12-14T20:00:00Z");

async function tenant() {
  const suffix = uniqueSuffix();
  const db = getSystemDb();
  const created = await db.tenant.create({ data: { slug: `hoyc-${suffix}`, name: `Hoy carta ${suffix}` } });
  await db.venue.create({ data: { tenantId: created.id, name: created.name } });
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

async function menuWith(tenantId: string, input: MenuInput, dishes: string[], published = true) {
  const menuId = await createMenu(tenantId, input);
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

describe("PLT-13 · Hoy, carta", () => {
  test("PLT-13: la carta a la vista ahora, el menú del día fuera de su horario, los borradores y lo agotado", async () => {
    const tenantId = await tenant();
    const main = await menuWith(tenantId, carta, ["Croquetas", "Bravas"]);
    await menuWith(tenantId, { ...carta, name: "Menú del día", availability: [{ days: [1, 2, 3, 4, 5], from: "13:00", to: "16:00" }] }, ["Lentejas"]);
    await menuWith(tenantId, { ...carta, name: "Navidad" }, ["Cordero"], false);
    await setItemAvailable(tenantId, main.ids[0]!, false);

    const today = await getTodayMenu(tenantId, "Europe/Madrid", NOW);
    expect(today).toEqual({
      total: 3,
      live: [expect.objectContaining({ name: "Carta", dishes: 2 })],
      later: [expect.objectContaining({ name: "Menú del día" })],
      drafts: [expect.objectContaining({ name: "Navidad" })],
      soldOut: [{ id: main.ids[0], name: "Croquetas", menuName: "Carta" }],
    });
  });

  test("PLT-13: aislamiento, el local B no ve las cartas ni los agotados del local A", async () => {
    const a = await tenant();
    const b = await tenant();
    const main = await menuWith(a, carta, ["Pulpo"]);
    await setItemAvailable(a, main.ids[0]!, false);
    expect(await getTodayMenu(b, "Europe/Madrid", NOW)).toEqual({ total: 0, live: [], later: [], drafts: [], soldOut: [] });
  });
});
