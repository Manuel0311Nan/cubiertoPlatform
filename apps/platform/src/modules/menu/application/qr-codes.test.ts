import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { createTable, listTables, setTableActive } from "@/modules/venue/application/tables";
import { GENERAL_CODE } from "../domain/qr";
import { renderQrCardsPdf } from "../infra/print/qr-cards-document";
import { allQrCodes, findQrCode, getQrCodes } from "./qr-codes";

const BASE = "https://app.cubierto.site";
const tenantIds: string[] = [];

async function tenant(venueName = "Casa Brezo") {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `qr-${suffix}`, name: `QR ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().venue.create({ data: { tenantId: created.id, name: venueName } });
  return { id: created.id, slug: created.slug };
}

const seats = { zone: "Terraza", minSeats: 2, maxSeats: 4 };

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const where = { tenantId: { in: tenantIds } };
  await getSystemDb().table.deleteMany({ where });
  await getSystemDb().venue.deleteMany({ where });
  await getSystemDb().tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("MENU-08 · QR general y por mesa", () => {
  test("MENU-08: un QR general y uno por mesa activa, con el token de cada mesa", async () => {
    const { id, slug } = await tenant();
    for (const label of ["10", "2", "3"]) await createTable(id, { label, ...seats });
    const three = (await listTables(id)).find((t) => t.label === "3")!;
    await setTableActive(id, three.id, false);

    const codes = (await getQrCodes(id, BASE))!;
    expect(codes.venueName).toBe("Casa Brezo");
    expect(codes.general).toEqual({ code: GENERAL_CODE, table: null, zone: null, url: `${BASE}/c/${slug}` });
    expect(codes.tables.map((t) => t.table)).toEqual(["2", "10"]);
    expect(codes.inactiveTables).toBe(1);
    const tokens = new Map((await listTables(id)).map((t) => [t.id, t.qrToken]));
    for (const code of codes.tables) expect(code.url).toBe(`${BASE}/c/${slug}?t=${tokens.get(code.code)}`);
    expect(allQrCodes(codes).map((c) => c.code)[0]).toBe(GENERAL_CODE);
  });

  test("MENU-08: una mesa desactivada no tiene QR que descargar", async () => {
    const { id } = await tenant();
    const created = await createTable(id, { label: "1", ...seats });
    if (!created.ok) throw new Error("mesa");
    await setTableActive(id, created.id, false);
    const codes = (await getQrCodes(id, BASE))!;
    expect(findQrCode(codes, created.id)).toBeNull();
    expect(findQrCode(codes, GENERAL_CODE)).toBe(codes.general);
  });

  test("MENU-08 (aislamiento): el local B no ve ni descarga los QR de las mesas del local A", async () => {
    const a = await tenant();
    const b = await tenant("Otro bar");
    const created = await createTable(a.id, { label: "7", ...seats });
    if (!created.ok) throw new Error("mesa");
    const codesB = (await getQrCodes(b.id, BASE))!;
    expect(codesB.tables).toEqual([]);
    expect(findQrCode(codesB, created.id)).toBeNull();
    expect(codesB.general.url).toBe(`${BASE}/c/${b.slug}`);
  });

  test("MENU-08: el PDF sale en A4 con cuatro tarjetas por hoja", async () => {
    const { id } = await tenant("Mesón Señorío de Łódź");
    for (const label of ["1", "2", "3", "4", "Barra"]) await createTable(id, { label, ...seats });
    const codes = (await getQrCodes(id, BASE))!;
    const pdf = await renderQrCardsPdf({
      venueName: codes.venueName,
      shortUrl: "app.cubierto.site/c/x",
      codes: allQrCodes(codes),
      texts: { title: "Códigos QR", scan: "Escanea para ver la carta", paper: "¿Prefieres la carta en papel?", table: (l) => `Mesa ${l}` },
    });
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    // 6 tarjetas (general + 5 mesas) → 2 hojas A4 (595,28 × 841,89 pt).
    expect(text.match(/\/Type \/Page\b/g)?.length).toBe(2);
    expect(text).toMatch(/\/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/);
  }, 30_000);
});
