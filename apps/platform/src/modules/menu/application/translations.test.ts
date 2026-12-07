import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { listAiJobs } from "@/modules/ai/application/jobs";
import { uploadImage } from "@/modules/media/application/images";
import { DISH_PHOTO, type ItemInput, type MenuInput } from "../domain/menu";
import { localizeMenus } from "../domain/public";
import { createItem, createMenu, createSection, duplicateMenu, getMenuEditor, setMenuPublished, updateItem } from "./editor";
import { getPublicMenuData } from "./public-menu";
import {
  applyTranslationJob,
  getPublishedTranslations,
  getTranslationBatch,
  getTranslationOverview,
  getTranslationReview,
  runTranslationJobs,
  saveReviewedTranslations,
  setEnabledLocales,
  startTranslation,
} from "./translations";

const tenantIds: string[] = [];
const now = () => new Date();

async function tenant() {
  const suffix = uniqueSuffix();
  const db = getSystemDb();
  const created = await db.tenant.create({ data: { slug: `tr-${suffix}`, name: `Bar ${suffix}` } });
  await db.venue.create({ data: { tenantId: created.id, name: `Bar ${suffix}` } });
  await db.tenantModule.create({ data: { tenantId: created.id, module: "MENU", status: "ACTIVE", overrideReason: "test" } });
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

/** Una carta publicada con una sección y los platos dados. */
async function menuWith(tenantId: string, dishes: ItemInput[]) {
  const menuId = await createMenu(tenantId, carta);
  const sectionId = (await createSection(tenantId, menuId, { name: "Para compartir", description: null }))!;
  const itemIds: string[] = [];
  for (const item of dishes) itemIds.push((await createItem(tenantId, sectionId, item))!);
  await setMenuPublished(tenantId, menuId, true);
  return { menuId, sectionId, itemIds };
}

/** Traduce con el proveedor simulado (AI-08) y devuelve la tanda. */
async function translateAll(tenantId: string, locale: "en" | "fr", batch = `b${uniqueSuffix()}`.replace(/[^A-Za-z0-9_-]/g, "").padEnd(10, "x")) {
  const started = await startTranslation(tenantId, locale, batch, "Bar");
  if (!started.ok) throw new Error(started.code);
  await runTranslationJobs(tenantId, started.jobIds, { now });
  return started;
}

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.translation.deleteMany({ where });
  await db.aiUsage.deleteMany({ where });
  await db.aiJob.deleteMany({ where });
  await db.aiSettings.deleteMany({ where });
  await db.menuSettings.deleteMany({ where });
  await db.menuItem.deleteMany({ where });
  await db.menuSection.deleteMany({ where });
  await db.menu.deleteMany({ where });
  await db.tenantModule.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("MENU-07 · traducción asistida", () => {
  test("MENU-07: \"Traducir con IA\" deja borradores DRAFT_AI que no se publican hasta revisarlos", async () => {
    const tenantId = await tenant();
    await setEnabledLocales(tenantId, ["en", "xx"]);
    const { itemIds } = await menuWith(tenantId, [dish("Croquetas", { description: "Seis unidades" }), dish("Pulpo a feira", { keepName: true })]);

    const started = await translateAll(tenantId, "en");
    expect(started.entries).toBe(4); // carta, sección y dos platos
    expect(await getTranslationBatch(tenantId, "en", started.batch)).toMatchObject({ status: "DONE", total: 4, done: 4, error: null });

    const review = await getTranslationReview(tenantId, "en");
    const rows = review[0]!.rows;
    expect(rows.map((r) => r.status)).toEqual(["DRAFT_AI", "DRAFT_AI", "DRAFT_AI", "DRAFT_AI"]);
    expect(rows.find((r) => r.id === itemIds[0])!.fields).toEqual({ name: "[EN] Croquetas", description: "[EN] Seis unidades", priceNote: undefined });
    // "No traducir el nombre": el nombre se queda igual.
    expect(rows.find((r) => r.id === itemIds[1])!.fields!.name).toBe("Pulpo a feira");

    // Sin revisar, nada se publica: la carta pública no ofrece el inglés.
    expect(await getPublishedTranslations(tenantId)).toEqual({ locales: [], byLocale: {} });

    const saved = await saveReviewedTranslations(
      tenantId,
      "en",
      rows.map((row) => ({ key: row.key, name: row.key.startsWith("MenuItem") ? `${row.fields!.name} ✓` : row.fields!.name, description: row.fields?.description ?? "", priceNote: "" })),
    );
    expect(saved).toBe(4);
    const data = await getPublicMenuData(tenantId);
    expect(data.translations.locales).toEqual(["en"]);
    const english = localizeMenus(data, "en").menus[0]!.sections[0]!.items;
    expect(english.map((i) => i.name)).toEqual(["[EN] Croquetas ✓", "Pulpo a feira"]);
    expect(english[0]!.description).toBe("[EN] Seis unidades");
    // Los alérgenos no pasan por la traducción.
    expect(english[0]!.allergens).toEqual(["GLUTEN"]);
  });

  test("MENU-07: editar el nombre en español marca la traducción como STALE y la pública vuelve al español", async () => {
    const tenantId = await tenant();
    await setEnabledLocales(tenantId, ["en"]);
    const { itemIds } = await menuWith(tenantId, [dish("Croquetas"), dish("Bravas")]);
    await translateAll(tenantId, "en");
    const rows = (await getTranslationReview(tenantId, "en"))[0]!.rows;
    await saveReviewedTranslations(tenantId, "en", rows.map((r) => ({ key: r.key, name: r.fields!.name, description: "", priceNote: "" })));

    await updateItem(tenantId, itemIds[0]!, dish("Croquetas de jamón"));
    const stored = await getTenantDb(tenantId).translation.findFirst({ where: { entityId: itemIds[0]!, locale: "en" } });
    expect(stored!.status).toBe("STALE");
    const names = localizeMenus(await getPublicMenuData(tenantId), "en").menus[0]!.sections[0]!.items.map((i) => i.name);
    expect(names).toEqual(["Croquetas de jamón", "[EN] Bravas"]);

    // Volver a traducir solo encarga lo desactualizado; lo revisado y al día no se paga otra vez.
    const again = await translateAll(tenantId, "en");
    expect(again.entries).toBe(1);
    expect((await getTranslationOverview(tenantId)).find((o) => o.locale === "en")).toMatchObject({ total: 4, reviewed: 3, draft: 1, stale: 0, missing: 0 });
    expect(await startTranslation(tenantId, "fr", "abcdefghij")).toEqual({ ok: false, code: "LOCALE_DISABLED" });
  });

  test("MENU-07: una carta larga va en trozos de 40 textos y pulsar dos veces no duplica el trabajo", async () => {
    const tenantId = await tenant();
    await setEnabledLocales(tenantId, ["fr"]);
    await menuWith(tenantId, Array.from({ length: 45 }, (_, i) => dish(`Plato ${i + 1}`)));
    const first = await startTranslation(tenantId, "fr", "doble-click1");
    const second = await startTranslation(tenantId, "fr", "doble-click1");
    expect(first.ok && first.jobIds).toHaveLength(2);
    expect(second.ok && second.jobIds).toEqual(first.ok && first.jobIds);
    expect(await getTranslationBatch(tenantId, "fr", "doble-click1")).toMatchObject({ status: "RUNNING", total: 47, done: 0 });
  });

  test("MENU-07: un trabajo terminado no pisa lo que el OWNER revisó después", async () => {
    const tenantId = await tenant();
    await setEnabledLocales(tenantId, ["en"]);
    await menuWith(tenantId, [dish("Croquetas")]);
    await translateAll(tenantId, "en");
    const [job] = await listAiJobs(tenantId, { taskId: "menu.translate", status: "DONE" });
    const rows = (await getTranslationReview(tenantId, "en"))[0]!.rows;
    await saveReviewedTranslations(tenantId, "en", rows.map((r) => ({ key: r.key, name: `Revisado ${r.source.name}`, description: "", priceNote: "" })));
    expect(await applyTranslationJob(tenantId, job!)).toBe(0);
    expect((await getTranslationReview(tenantId, "en"))[0]!.rows.every((r) => r.status === "REVIEWED" && r.fields!.name.startsWith("Revisado"))).toBe(true);
  });

  test("MENU-07: sin presupuesto de IA la tanda falla con su código y no deja borradores", async () => {
    const tenantId = await tenant();
    await setEnabledLocales(tenantId, ["en"]);
    await getTenantDb(tenantId).aiSettings.create({ data: { tenantId, monthlyBudgetMicros: 0 } });
    await menuWith(tenantId, [dish("Croquetas")]);
    const started = await translateAll(tenantId, "en");
    expect(await getTranslationBatch(tenantId, "en", started.batch)).toMatchObject({ status: "FAILED", error: "AI_BUDGET_EXCEEDED" });
    expect(await getTenantDb(tenantId).translation.count()).toBe(0);
  });

  test("MENU-07: aislamiento: el local B no ve ni publica las traducciones del A", async () => {
    const a = await tenant();
    const b = await tenant();
    await setEnabledLocales(a, ["en"]);
    await setEnabledLocales(b, ["en"]);
    await menuWith(a, [dish("Croquetas")]);
    await translateAll(a, "en");
    const rows = (await getTranslationReview(a, "en"))[0]!.rows;
    // B intenta guardar con las claves de A: no son filas suyas.
    expect(await saveReviewedTranslations(b, "en", rows.map((r) => ({ key: r.key, name: "hack", description: "", priceNote: "" })))).toBe(0);
    expect(await getTranslationReview(b, "en")).toEqual([]);
    expect(await getPublishedTranslations(b)).toEqual({ locales: [], byLocale: {} });
    expect(await getTenantDb(b).translation.count()).toBe(0);
  });
});

describe("MENU-03 · fotos de los platos", () => {
  test("MENU-03: la foto se guarda por su clave, sale en la carta pública y la copia de una carta la comparte", async () => {
    const tenantId = await tenant();
    const bytes = new Uint8Array(await sharp({ create: { width: 1600, height: 1200, channels: 3, background: "#c84" } }).jpeg().toBuffer());
    const uploaded = await uploadImage({ tenantId, kind: "dish", bytes, ...DISH_PHOTO });
    if (!uploaded.ok) throw new Error(uploaded.code);
    const { menuId, itemIds } = await menuWith(tenantId, [dish("Croquetas", { imageKey: uploaded.key }), dish("Bravas")]);

    const items = (await getPublicMenuData(tenantId)).menus[0]!.sections[0]!.items;
    expect(items[0]!.photo).toEqual({ small: `https://img.test/${uploaded.key.replace(".webp", "-480.webp")}`, large: `https://img.test/${uploaded.key}` });
    expect(items[1]!.photo).toBeNull();

    // Guardar el plato sin tocar la foto la conserva; quitarla la quita.
    await updateItem(tenantId, itemIds[0]!, dish("Croquetas caseras"));
    expect((await getMenuEditor(tenantId, menuId))!.sections[0]!.items[0]!.imageKey).toBe(uploaded.key);
    const copyId = (await duplicateMenu(tenantId, menuId, "(copia)"))!;
    expect((await getMenuEditor(tenantId, copyId))!.sections[0]!.items[0]!.imageKey).toBe(uploaded.key);
    await updateItem(tenantId, itemIds[0]!, dish("Croquetas caseras", { imageKey: null }));
    expect((await getMenuEditor(tenantId, menuId))!.sections[0]!.items[0]!.imageKey).toBeNull();
  });

  test("MENU-03: aislamiento: una clave de foto de otro local no se sirve", async () => {
    const a = await tenant();
    const b = await tenant();
    await menuWith(b, [dish("Croquetas", { imageKey: `t/${a}/dish/abc.webp` })]);
    expect((await getPublicMenuData(b)).menus[0]!.sections[0]!.items[0]!.photo).toBeNull();
  });
});
