import { readFileSync } from "node:fs";
import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { runAiTask } from "@/modules/ai/application/run-ai-task";
import { menuTranslateV1 } from "@/modules/ai/tasks/menu-translate/v1";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { getItem, getMenuEditor, listMenus, setMenuPublished, updateItem } from "./editor";
import { getMenuImport, runMenuImport, startMenuImport, type ImportFile } from "./menu-import";

const tenantIds: string[] = [];
const names = { menu: "Carta", section: "Platos" };
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../ai/tasks/menu-import/fixtures/${name}`, import.meta.url)));
const photo = (): ImportFile => ({ data: fixture("carta-casa-brezo.jpg"), mediaType: "image/jpeg" });

async function tenant() {
  const suffix = uniqueSuffix();
  const db = getSystemDb();
  const created = await db.tenant.create({ data: { slug: `mi-${suffix}`, name: `Importa ${suffix}` } });
  await db.venue.create({ data: { tenantId: created.id, name: `Importa ${suffix}` } });
  tenantIds.push(created.id);
  return created.id;
}

async function importFiles(tenantId: string, files: ImportFile[], mock?: Parameters<typeof runMenuImport>[4]["mock"]) {
  const started = await startMenuImport(tenantId, null, files);
  if (!started.ok) throw new Error(started.code);
  const status = await runMenuImport(tenantId, started.importId, files, started.parts, { names, mock });
  return { status, importId: started.importId, parts: started.parts };
}

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.menuItem.deleteMany({ where });
  await db.menuSection.deleteMany({ where });
  await db.menu.deleteMany({ where });
  await db.menuImport.deleteMany({ where });
  await db.aiUsage.deleteMany({ where });
  await db.aiSettings.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("MENU-11 · crear la carta desde fotos o un PDF", () => {
  test("MENU-11: con el proveedor simulado, dos fotos crean una carta sin publicar con los platos por revisar", async () => {
    const tenantId = await tenant();
    const { status, importId } = await importFiles(tenantId, [photo(), photo()]);
    expect(status).toBe("DONE");

    const view = await getMenuImport(tenantId, importId);
    expect(view).toMatchObject({ status: "DONE", partsTotal: 2, partsDone: 2, itemCount: 4 });
    const menu = await getMenuEditor(tenantId, view!.menuIds[0]!);
    expect(menu).toMatchObject({ name: "Carta", isPublished: false });
    // La parte 2 empieza sin título: continúa la última sección de la parte 1 ("Del mar") y añade la suya.
    expect(menu!.sections.map((s) => [s.name, s.items.map((i) => i.name)])).toEqual([
      ["Entrantes", ["Croquetas de jamón"]],
      ["Del mar", ["Pulpo a la brasa", "Plato de la parte 2"]],
      ["Sección de la parte 2", ["Otro plato de la parte 2"]],
    ]);
    const croquetas = menu!.sections[0]!.items[0]!;
    expect(croquetas.prices).toEqual([
      { label: "Media", priceCents: 650 },
      { label: "Ración", priceCents: 1100 },
    ]);
    expect(menu!.sections[1]!.items[0]).toMatchObject({ prices: [], priceNote: "S/M" });
  });

  test("MENU-11 y CLAUDE.md §11: la importación nunca marca alérgenos; solo los sugiere", async () => {
    const tenantId = await tenant();
    await importFiles(tenantId, [photo()]);
    const items = await getTenantDb(tenantId).menuItem.findMany();
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.allergens).toEqual([]);
      expect(item.mayContain).toEqual([]);
      expect(item.needsReview).toBe(true);
    }
    expect(items.find((i) => i.name === "Croquetas de jamón")?.suggestedAllergens).toEqual(["GLUTEN", "EGGS", "MILK"]);
  });

  test("MENU-11: una carta con platos sin revisar no se publica; guardar cada plato lo revisa", async () => {
    const tenantId = await tenant();
    const { importId } = await importFiles(tenantId, [photo()]);
    const menuId = (await getMenuImport(tenantId, importId))!.menuIds[0]!;

    expect(await setMenuPublished(tenantId, menuId, true)).toEqual({ ok: false, code: "NEEDS_REVIEW", count: 2 });
    expect((await listMenus(tenantId))[0]).toMatchObject({ reviewCount: 2 });

    const editor = await getMenuEditor(tenantId, menuId);
    for (const section of editor!.sections) {
      for (const item of section.items) {
        await updateItem(tenantId, item.id, { ...item, allergens: ["GLUTEN"], isAvailable: true });
        expect((await getItem(tenantId, item.id))!.needsReview).toBe(false);
      }
    }
    expect(await setMenuPublished(tenantId, menuId, true)).toEqual({ ok: true });
    expect(await setMenuPublished(tenantId, menuId, false)).toEqual({ ok: true });
  });

  test("MENU-11: un PDF de 3 páginas se lee en 2 partes y los archivos no se guardan en ninguna tabla", async () => {
    const tenantId = await tenant();
    const { status, importId, parts } = await importFiles(tenantId, [{ data: fixture("carta-3-paginas.pdf"), mediaType: "application/pdf" }]);
    expect(status).toBe("DONE");
    expect(parts).toHaveLength(2);
    const row = await getSystemDb().menuImport.findUniqueOrThrow({ where: { id: importId } });
    expect(Object.keys(row).sort()).toEqual(["createdAt", "createdById", "error", "finishedAt", "id", "itemCount", "menuIds", "partsDone", "partsTotal", "status", "tenantId"]);
    // AiUsage guarda solo metadatos (AI-07): una fila por llamada, sin contenido.
    const usage = await getTenantDb(tenantId).aiUsage.findMany({ where: { taskId: "menu.import" } });
    expect(usage).toHaveLength(2);
  });

  test("MENU-11: si una parte falla, la importación falla entera y no crea nada", async () => {
    const tenantId = await tenant();
    const { status, importId } = await importFiles(tenantId, [photo(), photo()], ({ input }) => {
      if (input.part === 2) throw new Error("proveedor caído");
      return JSON.stringify({ nothingFound: false, menus: [{ name: "Carta", kind: "A_LA_CARTE", setPrice: null, sections: [{ name: "A", note: null, items: [{ name: "B", description: null, prices: [], priceNote: "S/M", tags: [], suggestedAllergens: [] }] }] }] });
    });
    expect(status).toBe("FAILED");
    expect(await getMenuImport(tenantId, importId)).toMatchObject({ status: "FAILED", error: "AI_PROVIDER_ERROR", menuIds: [] });
    expect(await getTenantDb(tenantId).menu.count()).toBe(0);
  });

  test("MENU-11: una foto que no es una carta termina en NOTHING_FOUND", async () => {
    const tenantId = await tenant();
    const { status, importId } = await importFiles(tenantId, [photo()], () => JSON.stringify({ nothingFound: true, menus: [] }));
    expect(status).toBe("FAILED");
    expect(await getMenuImport(tenantId, importId)).toMatchObject({ error: "NOTHING_FOUND" });
  });

  test("MENU-11: como mucho 5 importaciones al día por local", async () => {
    const tenantId = await tenant();
    for (let i = 0; i < 5; i += 1) expect((await startMenuImport(tenantId, null, [photo()])).ok).toBe(true);
    expect(await startMenuImport(tenantId, null, [photo()])).toEqual({ ok: false, code: "DAILY_LIMIT" });
  });

  test("MENU-11 y AI-04: la importación no gasta el presupuesto del local ni se corta por él", async () => {
    const tenantId = await tenant();
    const db = getTenantDb(tenantId);
    // Presupuesto agotado con otra tarea: la traducción se corta, la importación no.
    await db.aiUsage.create({
      data: { tenantId, taskId: "menu.translate", taskVersion: 1, provider: "anthropic", model: "anthropic:claude-haiku-5-5", inputTokens: 1, outputTokens: 1, costMicros: 2_000_000, latencyMs: 1, status: "ok" },
    });
    expect(await runAiTask(tenantId, menuTranslateV1, { targetLocale: "en", entries: [{ key: "k", name: "Pan" }] })).toEqual({ ok: false, code: "AI_BUDGET_EXCEEDED" });
    expect((await importFiles(tenantId, [photo()])).status).toBe("DONE");

    // Y al revés: lo que gasta la importación no cuenta en el presupuesto del local.
    const other = await tenant();
    await getTenantDb(other).aiUsage.create({
      data: { tenantId: other, taskId: "menu.import", taskVersion: 1, provider: "anthropic", model: "anthropic:claude-sonnet-5-5", inputTokens: 1, outputTokens: 1, costMicros: 5_000_000, latencyMs: 1, status: "ok" },
    });
    expect(await runAiTask(other, menuTranslateV1, { targetLocale: "en", entries: [{ key: "k", name: "Pan" }] })).toMatchObject({ ok: true });
  });

  test("MENU-11 · aislamiento: el local B no ve la importación ni las cartas del A", async () => {
    const a = await tenant();
    const b = await tenant();
    const { importId } = await importFiles(a, [photo()]);
    expect(await getMenuImport(b, importId)).toBeNull();
    const menuId = (await getMenuImport(a, importId))!.menuIds[0]!;
    expect(await getMenuEditor(b, menuId)).toBeNull();
    expect(await setMenuPublished(b, menuId, false)).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});
