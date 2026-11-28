import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { MenuInput } from "../domain/menu";
import { createItem, createMenu, createSection, deleteItem, setItemAvailable, setMenuPublished } from "./editor";
import { getPublicMenuData, getTableForToken, resolvePublicMenuTenant } from "./public-menu";

const tenantIds: string[] = [];

async function tenant(modules: ("MENU" | "RESERVATIONS")[] = ["MENU"]) {
  const suffix = uniqueSuffix();
  const db = getSystemDb();
  const created = await db.tenant.create({ data: { slug: `pub-${suffix}`, name: `Bar ${suffix}` } });
  const venue = await db.venue.create({ data: { tenantId: created.id, name: `Bar ${suffix}` } });
  for (const key of modules) await db.tenantModule.create({ data: { tenantId: created.id, module: key, status: "ACTIVE", overrideReason: "test" } });
  tenantIds.push(created.id);
  return { tenantId: created.id, slug: created.slug, venueId: venue.id };
}

const carta: MenuInput = { name: "Carta", description: null, type: "A_LA_CARTE", setPriceCents: null, availability: null };
const dish = (name: string) => ({ name, description: null, prices: [{ label: null, priceCents: 950 }], priceNote: null, allergens: ["GLUTEN" as const], mayContain: [], tags: [], isAvailable: true });

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.menuItem.deleteMany({ where });
  await db.menuSection.deleteMany({ where });
  await db.menu.deleteMany({ where });
  await db.table.deleteMany({ where });
  await db.tenantModule.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("MENU-01 · carta pública", () => {
  test("MENU-01: solo las cartas publicadas, sin lo borrado, con lo agotado marcado", async () => {
    const { tenantId, slug } = await tenant();
    const published = await createMenu(tenantId, carta);
    await setMenuPublished(tenantId, published, true);
    await createMenu(tenantId, { ...carta, name: "Borrador" });
    const section = (await createSection(tenantId, published, { name: "Para compartir", description: null }))!;
    await createItem(tenantId, section, dish("Croquetas"));
    const soldOut = (await createItem(tenantId, section, dish("Pulpo")))!;
    await setItemAvailable(tenantId, soldOut, false);
    const removed = (await createItem(tenantId, section, dish("Quitado")))!;
    await deleteItem(tenantId, removed);

    expect(await resolvePublicMenuTenant(slug)).toMatchObject({ tenantId });
    const data = await getPublicMenuData(tenantId);
    expect(data.menus.map((m) => m.name)).toEqual(["Carta"]);
    expect(data.menus[0]!.sections[0]!.items.map((i) => [i.name, i.isAvailable, i.prices])).toEqual([
      ["Croquetas", true, [{ label: null, priceCents: 950 }]],
      ["Pulpo", false, [{ label: null, priceCents: 950 }]],
    ]);
  });

  test("MENU-01 / CLAUDE.md §6.4: sin el módulo MENU, sin local o con el local suspendido no hay carta", async () => {
    const without = await tenant(["RESERVATIONS"]);
    expect(await resolvePublicMenuTenant(without.slug)).toBeNull();
    expect(await resolvePublicMenuTenant("no-existe-este-local")).toBeNull();
    const suspended = await tenant();
    await getSystemDb().tenant.update({ where: { id: suspended.tenantId }, data: { status: "SUSPENDED" } });
    expect(await resolvePublicMenuTenant(suspended.slug)).toBeNull();
  });

  test("MENU-01: la carta del local A no aparece con el slug del local B", async () => {
    const a = await tenant();
    const b = await tenant();
    const menuId = await createMenu(a.tenantId, carta);
    await setMenuPublished(a.tenantId, menuId, true);
    const resolved = await resolvePublicMenuTenant(b.slug);
    expect(resolved?.tenantId).toBe(b.tenantId);
    expect((await getPublicMenuData(resolved!.tenantId)).menus).toEqual([]);
  });

  test("MENU-01: token de mesa de otro local, inexistente o de una mesa desactivada → carta sin mesa", async () => {
    const a = await tenant();
    const b = await tenant();
    const db = getSystemDb();
    await db.table.create({ data: { tenantId: a.tenantId, venueId: a.venueId, label: "7", maxSeats: 4, qrToken: "tokenDeLaMesaSiete123" } });
    await db.table.create({ data: { tenantId: a.tenantId, venueId: a.venueId, label: "8", maxSeats: 4, qrToken: "tokenDeLaMesaOcho1234", active: false } });

    expect(await getTableForToken(a.tenantId, "tokenDeLaMesaSiete123")).toBe("7");
    expect(await getTableForToken(b.tenantId, "tokenDeLaMesaSiete123")).toBeNull();
    expect(await getTableForToken(a.tenantId, "tokenDeLaMesaOcho1234")).toBeNull();
    expect(await getTableForToken(a.tenantId, "noexiste000000000000")).toBeNull();
    expect(await getTableForToken(a.tenantId, "' or 1=1 --")).toBeNull();
    expect(await getTableForToken(a.tenantId, undefined)).toBeNull();
  });
});
