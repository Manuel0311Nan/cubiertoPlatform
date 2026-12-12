import { disconnectDb, getSystemDb } from "@cubierto/db";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { memoryImages } from "@/modules/media/infra/store";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { createZone, deleteZone, getFloorPlan, removeZonePhoto, renameZone, saveZoneLayout, setZonePhoto } from "./floor";
import { createTable, setTableActive } from "./tables";

const tenantIds: string[] = [];

async function tenant() {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `p-${suffix}`, name: `Plano ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().venue.create({ data: { tenantId: created.id, name: created.name } });
  return created.id;
}

async function table(tenantId: string, label: string, floorLabel: string | null = null) {
  const result = await createTable(tenantId, { label, floorLabel, zone: null, minSeats: 1, maxSeats: 4 });
  if (!result.ok) throw new Error(result.code);
  return result.id;
}

async function zone(tenantId: string, name = "Sala") {
  const result = await createZone(tenantId, name);
  if (!result.ok) throw new Error(result.code);
  return result.id;
}

const at = (id: string, x = 100, y = 100) => ({ id, x, y, width: 60, height: 60, rotation: 0, shape: "SQUARE" as const });

async function photo(width: number, height: number): Promise<Uint8Array> {
  const image = sharp({ create: { width, height, channels: 3, background: { r: 90, g: 120, b: 80 } } })
    .jpeg()
    .withExif({ IFD0: { Make: "Phone" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 29/1 0/1" } });
  return new Uint8Array(await image.toBuffer());
}

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const where = { tenantId: { in: tenantIds } };
  await getSystemDb().table.deleteMany({ where });
  await getSystemDb().floorZone.deleteMany({ where });
  await getSystemDb().venue.deleteMany({ where });
  await getSystemDb().tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("RES-21 · zonas, foto y mesas del plano", () => {
  test("RES-21: guarda las mesas colocadas; las que ya no vienen vuelven a Sin colocar", async () => {
    const id = await tenant();
    const sala = await zone(id);
    const [m1, m2] = [await table(id, "1"), await table(id, "Terraza grande 2", "T2")];
    expect(await saveZoneLayout(id, sala, [at(m1), { ...at(m2, 400, 300), rotation: 45, shape: "RECT", width: 100 }])).toEqual({ ok: true });
    let plan = await getFloorPlan(id);
    expect(plan.zones).toEqual([expect.objectContaining({ id: sala, name: "Sala", photo: null, canvas: { width: 1000, height: 625 } })]);
    expect(plan.tables.find((t) => t.id === m2)).toMatchObject({ floorZoneId: sala, floorLabel: "T2", x: 400, y: 300, rotation: 45, shape: "RECT", width: 100 });

    expect(await saveZoneLayout(id, sala, [at(m2, 410, 300)])).toEqual({ ok: true });
    plan = await getFloorPlan(id);
    expect(plan.tables.find((t) => t.id === m1)).toMatchObject({ floorZoneId: null, x: null, y: null });
    expect(plan.tables.find((t) => t.id === m2)).toMatchObject({ x: 410 });
  });

  test("RES-21: una mesa desactivada, de otro local o fuera del lienzo no se guarda, y no se guarda nada", async () => {
    const id = await tenant();
    const other = await tenant();
    const sala = await zone(id);
    const mine = await table(id, "1");
    const off = await table(id, "2");
    await setTableActive(id, off, false);
    const foreign = await table(other, "1");

    expect(await saveZoneLayout(id, sala, [at(mine), at(off)])).toEqual({ ok: false, code: "INVALID_TABLE" });
    expect(await saveZoneLayout(id, sala, [at(mine), at(foreign)])).toEqual({ ok: false, code: "INVALID_TABLE" });
    // Sin foto el lienzo mide 1000 × 625.
    expect(await saveZoneLayout(id, sala, [at(mine, 500, 700)])).toEqual({ ok: false, code: "OUT_OF_CANVAS" });
    expect((await getFloorPlan(id)).tables.find((t) => t.id === mine)).toMatchObject({ floorZoneId: null });
  });

  test("RES-21: una foto de 4000 × 3000 se guarda a 2000 × 1500 sin metadatos; cambiarla no mueve las mesas y borra la anterior", async () => {
    const id = await tenant();
    const sala = await zone(id);
    const m1 = await table(id, "1");
    await saveZoneLayout(id, sala, [at(m1, 700, 600)]);

    expect(await setZonePhoto(id, sala, await photo(4000, 3000))).toEqual({ ok: true });
    let plan = await getFloorPlan(id);
    const first = plan.zones[0]!;
    expect(first.photo).toMatchObject({ width: 2000, height: 1500 });
    expect(first.canvas).toEqual({ width: 1000, height: 750 });
    const firstKey = first.photo!.url.replace("https://img.test/", "");
    const stored = memoryImages.get(firstKey)!;
    const meta = await sharp(stored.body).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 2000, height: 1500 });
    expect(meta.exif).toBeUndefined();

    expect(await setZonePhoto(id, sala, await photo(1200, 900))).toEqual({ ok: true });
    plan = await getFloorPlan(id);
    expect(memoryImages.has(firstKey)).toBe(false);
    expect(plan.tables[0]).toMatchObject({ x: 700, y: 600 });

    expect(await setZonePhoto(id, sala, new TextEncoder().encode("no es una foto"))).toEqual({ ok: false, code: "IMAGE_UNREADABLE" });
    expect(await removeZonePhoto(id, sala)).toBe(true);
    expect((await getFloorPlan(id)).zones[0]!.photo).toBeNull();
  });

  test("RES-21: borrar una zona deja sus mesas en Sin colocar y no borra ninguna mesa", async () => {
    const id = await tenant();
    const sala = await zone(id);
    const terraza = await zone(id, "Terraza");
    expect(await createZone(id, "terraza")).toEqual({ ok: false, code: "NAME_TAKEN" });
    expect(await renameZone(id, terraza, "Sala")).toEqual({ ok: false, code: "NAME_TAKEN" });
    expect(await renameZone(id, terraza, "Terraza cubierta")).toEqual({ ok: true, id: terraza });
    const m1 = await table(id, "1");
    await saveZoneLayout(id, sala, [at(m1)]);
    await setZonePhoto(id, sala, await photo(800, 600));

    expect(await deleteZone(id, sala)).toBe(true);
    const plan = await getFloorPlan(id);
    expect(plan.zones.map((z) => z.name)).toEqual(["Terraza cubierta"]);
    expect(plan.tables).toEqual([expect.objectContaining({ id: m1, floorZoneId: null, x: null })]);
    expect(await saveZoneLayout(id, sala, [at(m1)])).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await deleteZone(id, sala)).toBe(false);
  });

  test("RES-21: aislamiento: el local B no ve ni cambia las zonas, la foto ni las mesas del local A", async () => {
    const a = await tenant();
    const b = await tenant();
    const sala = await zone(a);
    const m1 = await table(a, "1");
    await saveZoneLayout(a, sala, [at(m1)]);
    await setZonePhoto(a, sala, await photo(800, 600));

    expect(await getFloorPlan(b)).toEqual({ zones: [], tables: [] });
    expect(await saveZoneLayout(b, sala, [at(m1)])).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await setZonePhoto(b, sala, await photo(800, 600))).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await renameZone(b, sala, "Mía")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await removeZonePhoto(b, sala)).toBe(false);
    expect(await deleteZone(b, sala)).toBe(false);
    expect((await getFloorPlan(a)).zones[0]).toMatchObject({ name: "Sala", photo: expect.objectContaining({ width: 800 }) });
  });
});
