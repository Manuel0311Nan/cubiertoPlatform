import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { getVenueSiteData, getWebsiteAdmin, resolveVenueSiteTenant, saveWebsite } from "./venue-site";

const tenantIds: string[] = [];
const now = new Date("2026-12-08T10:00:00Z");

async function tenant(modules: ModuleKeyValue[] = ["SITE", "MENU", "RESERVATIONS"]) {
  const suffix = uniqueSuffix();
  const db = getSystemDb();
  const created = await db.tenant.create({ data: { slug: `w-${suffix}`, name: `Local ${suffix}` } });
  tenantIds.push(created.id);
  await db.venue.create({
    data: {
      tenantId: created.id,
      name: `Bar ${suffix}`,
      addressLine: "Calle Mayor 12",
      city: "Alcalá de Henares",
      phone: "+34600123456",
      whatsappPhone: "+34611222333",
      openingHours: { "2": [{ open: "13:00", close: "16:00" }] },
    },
  });
  for (const key of modules) await db.tenantModule.create({ data: { tenantId: created.id, module: key, status: "ACTIVE" } });
  return created;
}

const save = (tenantId: string, status: "IN_PROGRESS" | "LIVE" | "PAUSED", primaryDomain: string) =>
  saveWebsite({ tenantId, status, primaryDomain, platformDomain: "cubierto.site", actorUserId: null, now });

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.auditLog.deleteMany({ where });
  await db.website.deleteMany({ where });
  await db.tenantModule.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("WEB-16 · <slug>.cubierto.site", () => {
  test("WEB-16: local sin web → página mínima con sus datos y sus módulos", async () => {
    const created = await tenant(["MENU"]);
    const resolved = await resolveVenueSiteTenant(created.slug);
    expect(resolved).toEqual({ tenantId: created.id, name: created.name, modules: ["MENU"] });
    const data = await getVenueSiteData(resolved!);
    expect(data.redirectTo).toBeNull();
    expect(data).toMatchObject({ addressLine: "Calle Mayor 12", phone: "+34600123456", whatsappPhone: "+34611222333" });
    expect(data.openingHours[2]).toEqual([{ open: "13:00", close: "16:00" }]);
  });

  test("WEB-16: local LIVE con dominio → redirige a su dominio", async () => {
    const created = await tenant();
    expect(await save(created.id, "LIVE", "https://www.CasaBrezo-test.es/")).toEqual({
      ok: true,
      website: { status: "LIVE", primaryDomain: "www.casabrezo-test.es" },
    });
    const data = await getVenueSiteData((await resolveVenueSiteTenant(created.slug))!);
    expect(data.redirectTo).toBe("https://www.casabrezo-test.es/");
    expect((await getWebsiteAdmin(created.id)).liveAt).toEqual(now);
  });

  test("WEB-16: web en pausa o local sin SITE → vuelve la página mínima", async () => {
    const paused = await tenant();
    await save(paused.id, "LIVE", `${paused.slug}.es`);
    await save(paused.id, "PAUSED", `${paused.slug}.es`);
    expect((await getVenueSiteData((await resolveVenueSiteTenant(paused.slug))!)).redirectTo).toBeNull();

    const noSite = await tenant(["MENU"]);
    await save(noSite.id, "LIVE", `${noSite.slug}.es`);
    expect((await getVenueSiteData((await resolveVenueSiteTenant(noSite.slug))!)).redirectTo).toBeNull();
  });

  test("WEB-16: slug inexistente, local suspendido o borrado → 404", async () => {
    expect(await resolveVenueSiteTenant(`no-existe-${uniqueSuffix()}`)).toBeNull();
    const suspended = await tenant();
    await getSystemDb().tenant.update({ where: { id: suspended.id }, data: { status: "SUSPENDED" } });
    expect(await resolveVenueSiteTenant(suspended.slug)).toBeNull();
    const deleted = await tenant();
    await getSystemDb().tenant.update({ where: { id: deleted.id }, data: { deletedAt: now } });
    expect(await resolveVenueSiteTenant(deleted.slug)).toBeNull();
  });

  test("WEB-16: publicar sin dominio no se guarda y un dominio no puede ser de dos locales", async () => {
    const a = await tenant();
    const b = await tenant();
    expect(await save(a.id, "LIVE", "")).toEqual({ ok: false, code: "DOMAIN_REQUIRED" });
    expect(await save(a.id, "LIVE", `${a.slug}.es`)).toMatchObject({ ok: true });
    expect(await save(b.id, "LIVE", `${a.slug}.es`)).toEqual({ ok: false, code: "DOMAIN_TAKEN" });
    // Volver a guardar el suyo no choca consigo mismo.
    expect(await save(a.id, "PAUSED", `${a.slug}.es`)).toMatchObject({ ok: true });
  });

  test("aislamiento: la ficha de la web del local A no la ve ni la usa el local B", async () => {
    const a = await tenant();
    const b = await tenant();
    await save(a.id, "LIVE", `${a.slug}.es`);
    expect(await getTenantDb(b.id).website.findFirst()).toBeNull();
    expect(await getWebsiteAdmin(b.id)).toEqual({ status: "IN_PROGRESS", primaryDomain: null, liveAt: null });
    expect((await getVenueSiteData((await resolveVenueSiteTenant(b.slug))!)).redirectTo).toBeNull();
  });
});
