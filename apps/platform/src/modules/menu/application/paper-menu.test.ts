import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { es } from "@/i18n/es";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { ItemInput, MenuInput } from "../domain/menu";
import type { PaperFormat } from "../domain/paper-menu";
import { renderPaperMenuPdf } from "../infra/print/paper-menu-document";
import { createItem, createMenu, createSection, deleteItem, setItemAvailable, setMenuPublished, updateItem } from "./editor";
import { getPaperMenu, type PaperMenu } from "./paper-menu";

const BASE = "https://app.cubierto.site";
const tenantIds: string[] = [];

async function tenant() {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `pm-${suffix}`, name: `Papel ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().venue.create({ data: { tenantId: created.id, name: "Casa Brezo" } });
  return { id: created.id, slug: created.slug };
}

const carta: MenuInput = { name: "Carta", description: null, type: "A_LA_CARTE", setPriceCents: null, availability: null };
const dish = (name: string, priceCents = 900): ItemInput => ({
  name,
  description: "Con pan de la casa",
  prices: [{ label: null, priceCents }],
  priceNote: null,
  allergens: ["GLUTEN", "EGGS"],
  mayContain: ["SESAME"],
  tags: [],
  isAvailable: true,
});

async function menuWith(tenantId: string, dishes: string[], published = true) {
  const menuId = await createMenu(tenantId, carta);
  if (published) await setMenuPublished(tenantId, menuId, true);
  const sectionId = (await createSection(tenantId, menuId, { name: "Entrantes", description: null }))!;
  const ids: string[] = [];
  for (const d of dishes) ids.push((await createItem(tenantId, sectionId, dish(d)))!);
  return { menuId, ids };
}

const render = (paper: PaperMenu, format: PaperFormat) =>
  renderPaperMenuPdf({
    format,
    venueName: paper.venueName,
    menu: paper.menu,
    availability: null,
    allergenNoticeExtra: paper.allergenNoticeExtra,
    qrUrl: paper.qrUrl,
    printedOn: "4 de diciembre de 2026",
    texts: { ...es.menu.paper.pdf, allergenNames: es.menu.allergens, tagNames: es.menu.tags },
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

describe("MENU-10 · carta en papel", () => {
  test("MENU-10: mismos datos que la carta pública: un precio cambiado sale en el siguiente PDF", async () => {
    const { id, slug } = await tenant();
    const { menuId, ids } = await menuWith(id, ["Croquetas", "Tortilla"]);
    await updateItem(id, ids[0]!, dish("Croquetas", 1250));
    const paper = (await getPaperMenu(id, menuId, BASE))!;
    expect(paper.venueName).toBe("Casa Brezo");
    expect(paper.qrUrl).toBe(`${BASE}/c/${slug}`);
    const items = paper.menu.sections[0]!.items;
    expect(items.map((i) => i.name)).toEqual(["Croquetas", "Tortilla"]);
    expect(items[0]!.prices).toEqual([{ label: null, priceCents: 1250 }]);
    expect(items[0]!.allergens).toEqual(["GLUTEN", "EGGS"]);
  });

  test("MENU-10: sin platos quitados; un agotado de hoy sigue en el papel", async () => {
    const { id } = await tenant();
    const { menuId, ids } = await menuWith(id, ["Croquetas", "Tortilla", "Flan"]);
    await deleteItem(id, ids[1]!);
    await setItemAvailable(id, ids[2]!, false);
    const paper = (await getPaperMenu(id, menuId, BASE))!;
    expect(paper.menu.sections[0]!.items.map((i) => i.name)).toEqual(["Croquetas", "Flan"]);
  });

  test("MENU-10: una carta sin publicar no se imprime", async () => {
    const { id } = await tenant();
    const { menuId } = await menuWith(id, ["Croquetas"], false);
    expect(await getPaperMenu(id, menuId, BASE)).toBeNull();
  });

  test("MENU-10 (aislamiento): el local B no imprime la carta del local A", async () => {
    const a = await tenant();
    const b = await tenant();
    const { menuId } = await menuWith(a.id, ["Croquetas"]);
    expect(await getPaperMenu(b.id, menuId, BASE)).toBeNull();
    expect(await getPaperMenu(a.id, menuId, BASE)).not.toBeNull();
  });

  test("MENU-10: PDF en A4 y en A5; una carta larga ocupa varias hojas", async () => {
    const { id } = await tenant();
    const { menuId } = await menuWith(id, Array.from({ length: 40 }, (_, i) => `Plato ${i + 1}`));
    const paper = (await getPaperMenu(id, menuId, BASE))!;
    const a4 = (await render(paper, "a4")).toString("latin1");
    const a5 = (await render(paper, "a5")).toString("latin1");
    expect(a4.startsWith("%PDF-")).toBe(true);
    expect(a4).toMatch(/\/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/);
    expect(a5).toMatch(/\/MediaBox \[0 0 419\.5\d* 595\.2\d*\]/);
    const pages = (pdf: string) => Number(/\/Count (\d+)/.exec(pdf)?.[1]);
    expect(pages(a4)).toBeGreaterThan(1);
    expect(pages(a5)).toBeGreaterThanOrEqual(pages(a4));
  }, 30_000);
});
