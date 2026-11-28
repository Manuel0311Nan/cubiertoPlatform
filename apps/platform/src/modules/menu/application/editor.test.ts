import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { ItemInput, MenuInput } from "../domain/menu";
import {
  createItem,
  createMenu,
  createSection,
  deleteItem,
  deleteMenu,
  deleteSection,
  duplicateMenu,
  getItem,
  getMenuEditor,
  listMenus,
  moveItem,
  moveMenu,
  setItemAvailable,
  setMenuPublished,
  updateItem,
} from "./editor";

const tenantIds: string[] = [];

async function tenant() {
  const suffix = uniqueSuffix();
  const db = getSystemDb();
  const created = await db.tenant.create({ data: { slug: `m-${suffix}`, name: `Carta ${suffix}` } });
  await db.venue.create({ data: { tenantId: created.id, name: `Carta ${suffix}` } });
  tenantIds.push(created.id);
  return created.id;
}

const carta: MenuInput = { name: "Carta", description: null, type: "A_LA_CARTE", setPriceCents: null, availability: null };
const dish = (name: string, overrides: Partial<ItemInput> = {}): ItemInput => ({
  name,
  description: null,
  prices: [{ label: null, priceCents: 950 }],
  priceNote: null,
  allergens: ["GLUTEN"],
  mayContain: [],
  tags: [],
  isAvailable: true,
  ...overrides,
});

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

describe("MENU-02 y MENU-03 · editor de la carta", () => {
  test("MENU-02: cartas, secciones y platos en orden, con precios en céntimos", async () => {
    const tenantId = await tenant();
    const menuId = await createMenu(tenantId, carta);
    const sectionId = (await createSection(tenantId, menuId, { name: "Para compartir", description: null }))!;
    await createItem(tenantId, sectionId, dish("Croquetas"));
    await createItem(tenantId, sectionId, dish("Vino", { prices: [{ label: "Copa", priceCents: 350 }, { label: "Botella", priceCents: 1800 }] }));

    const editor = await getMenuEditor(tenantId, menuId);
    expect(editor).toMatchObject({ name: "Carta", isPublished: false, sections: [{ name: "Para compartir" }] });
    expect(editor!.sections[0]!.items.map((i) => [i.name, i.prices])).toEqual([
      ["Croquetas", [{ label: null, priceCents: 950 }]],
      ["Vino", [{ label: "Copa", priceCents: 350 }, { label: "Botella", priceCents: 1800 }]],
    ]);
    expect(await listMenus(tenantId)).toMatchObject([{ id: menuId, itemCount: 2 }]);
  });

  test("MENU-02: subir y bajar reordena sin saltos; en el borde no hace nada", async () => {
    const tenantId = await tenant();
    const a = await createMenu(tenantId, { ...carta, name: "A" });
    const b = await createMenu(tenantId, { ...carta, name: "B" });
    const c = await createMenu(tenantId, { ...carta, name: "C" });
    expect(await moveMenu(tenantId, c, "up")).toBe(true);
    expect(await moveMenu(tenantId, a, "up")).toBe(false);
    expect((await listMenus(tenantId)).map((m) => m.name)).toEqual(["A", "C", "B"]);

    const sectionId = (await createSection(tenantId, a, { name: "S", description: null }))!;
    const x = (await createItem(tenantId, sectionId, dish("X")))!;
    await createItem(tenantId, sectionId, dish("Y"));
    await moveItem(tenantId, x, "down");
    expect((await getMenuEditor(tenantId, a))!.sections[0]!.items.map((i) => i.name)).toEqual(["Y", "X"]);
    expect(b).toBeTruthy();
  });

  test("MENU-02: duplicar copia secciones y platos, sin publicar y con todo disponible", async () => {
    const tenantId = await tenant();
    const menuId = await createMenu(tenantId, { ...carta, type: "SET_MENU", setPriceCents: 1450, availability: [{ days: [1, 2, 3, 4, 5], from: "13:00", to: "16:00" }] });
    await setMenuPublished(tenantId, menuId, true);
    const sectionId = (await createSection(tenantId, menuId, { name: "Primeros", description: "A elegir" }))!;
    const soldOut = (await createItem(tenantId, sectionId, dish("Lentejas", { prices: [] })))!;
    await setItemAvailable(tenantId, soldOut, false);

    const copyId = (await duplicateMenu(tenantId, menuId, "(copia)"))!;
    const copy = await getMenuEditor(tenantId, copyId);
    expect(copy).toMatchObject({
      name: "Carta (copia)",
      type: "SET_MENU",
      setPriceCents: 1450,
      isPublished: false,
      availability: [{ days: [1, 2, 3, 4, 5], from: "13:00", to: "16:00" }],
      sections: [{ name: "Primeros", description: "A elegir", items: [{ name: "Lentejas", isAvailable: true }] }],
    });
    expect((await getMenuEditor(tenantId, menuId))!.sections[0]!.items[0]!.isAvailable).toBe(false);
  });

  test("MENU-02: borrar es lógico: desaparece del editor pero la fila sigue", async () => {
    const tenantId = await tenant();
    const menuId = await createMenu(tenantId, carta);
    const sectionId = (await createSection(tenantId, menuId, { name: "S", description: null }))!;
    const itemId = (await createItem(tenantId, sectionId, dish("X")))!;
    await createItem(tenantId, sectionId, dish("Y"));

    expect(await deleteItem(tenantId, itemId)).toBe(true);
    expect(await getItem(tenantId, itemId)).toBeNull();
    expect(await deleteSection(tenantId, sectionId)).toBe(true);
    expect((await getMenuEditor(tenantId, menuId))!.sections).toEqual([]);
    expect(await getTenantDb(tenantId).menuItem.count({ where: { deletedAt: { not: null } } })).toBe(2);

    await setMenuPublished(tenantId, menuId, true);
    expect(await deleteMenu(tenantId, menuId)).toBe(true);
    expect(await getMenuEditor(tenantId, menuId)).toBeNull();
    expect(await getTenantDb(tenantId).menu.findFirst({ where: { id: menuId } })).toMatchObject({ isPublished: false });
  });

  test("MENU-03: editar un plato cambia precios, alérgenos y estado", async () => {
    const tenantId = await tenant();
    const menuId = await createMenu(tenantId, carta);
    const sectionId = (await createSection(tenantId, menuId, { name: "S", description: null }))!;
    const itemId = (await createItem(tenantId, sectionId, dish("Croquetas")))!;
    await updateItem(tenantId, itemId, dish("Croquetas de jamón", { prices: [{ label: null, priceCents: 1050 }], allergens: ["GLUTEN", "MILK"], isAvailable: false }));
    expect(await getItem(tenantId, itemId)).toMatchObject({
      name: "Croquetas de jamón",
      prices: [{ label: null, priceCents: 1050 }],
      allergens: ["GLUTEN", "MILK"],
      isAvailable: false,
      menuId,
      menuType: "A_LA_CARTE",
    });
  });
});

describe("Aislamiento", () => {
  test("PLT §9: el local B no ve ni toca las cartas, secciones y platos del local A", async () => {
    const a = await tenant();
    const b = await tenant();
    const menuId = await createMenu(a, carta);
    const sectionId = (await createSection(a, menuId, { name: "S", description: null }))!;
    const itemId = (await createItem(a, sectionId, dish("X")))!;

    expect(await listMenus(b)).toEqual([]);
    expect(await getMenuEditor(b, menuId)).toBeNull();
    expect(await getItem(b, itemId)).toBeNull();
    expect(await createSection(b, menuId, { name: "Intrusa", description: null })).toBeNull();
    expect(await createItem(b, sectionId, dish("Intruso"))).toBeNull();
    expect(await updateItem(b, itemId, dish("Cambiado"))).toBe(false);
    expect(await setItemAvailable(b, itemId, false)).toBe(false);
    expect(await deleteMenu(b, menuId)).toBe(false);
    expect(await duplicateMenu(b, menuId, "(copia)")).toBeNull();
    expect(await moveItem(b, itemId, "up")).toBe(false);
    expect(await getItem(a, itemId)).toMatchObject({ name: "X", isAvailable: true });
  });
});
