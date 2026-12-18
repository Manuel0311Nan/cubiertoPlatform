import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import {
  endImpersonation,
  getActiveImpersonation,
  listImpersonationLog,
  recordImpersonatedAction,
  setImpersonationWrite,
  startImpersonation,
} from "./impersonation";

const tenantIds: string[] = [];
const userIds: string[] = [];

async function tenant(name: string) {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `imp-${suffix}`, name: `${name} ${suffix}` } });
  tenantIds.push(created.id);
  return created;
}

async function userWithSession(isSuperadmin: boolean) {
  const suffix = uniqueSuffix();
  const user = await getSystemDb().user.create({ data: { email: `imp-${suffix}@cubierto.test`, isSuperadmin } });
  userIds.push(user.id);
  const session = await getSystemDb().session.create({
    data: { id: `s-imp-${suffix}`, token: `tok-imp-${suffix}`, userId: user.id, expiresAt: new Date(Date.now() + 86_400_000) },
  });
  return { userId: user.id, sessionId: session.id };
}

const actions = async (tenantId: string) =>
  (await getTenantDb(tenantId).auditLog.findMany({ orderBy: { createdAt: "asc" }, select: { action: true, data: true } })).filter((a) =>
    a.action.startsWith("impersonation."),
  );

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  await db.auditLog.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await db.session.deleteMany({ where: { userId: { in: userIds } } });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await disconnectDb();
});

describe("PLT-09 · Entrar como", () => {
  test("PLT-09: el superadmin entra en solo lectura con motivo, y queda en la auditoría del local", async () => {
    const t = await tenant("Casa");
    const admin = await userWithSession(true);
    const now = new Date();
    expect(await startImpersonation({ ...admin, tenantId: t.id, reason: "No sabe cerrar el 24", now })).toEqual({ ok: true });

    const active = await getActiveImpersonation(admin.userId, admin.sessionId, now);
    expect(active).toMatchObject({ tenantId: t.id, tenantName: t.name, canWrite: false });
    expect(await actions(t.id)).toEqual([{ action: "impersonation.start", data: expect.objectContaining({ reason: "No sabe cerrar el 24", mode: "read" }) }]);
  });

  test("PLT-09: sin motivo, o sin ser superadmin, no entra", async () => {
    const t = await tenant("Brezo");
    const admin = await userWithSession(true);
    const owner = await userWithSession(false);
    expect(await startImpersonation({ ...admin, tenantId: t.id, reason: " a " })).toEqual({ ok: false, code: "REASON_REQUIRED" });
    expect(await startImpersonation({ ...owner, tenantId: t.id, reason: "Quiero mirar" })).toEqual({ ok: false, code: "NOT_SUPERADMIN" });
    expect(await getActiveImpersonation(owner.userId, owner.sessionId)).toBeNull();
    expect(await actions(t.id)).toEqual([]);
  });

  test("PLT-09: permitir cambios y volver a solo lectura quedan registrados; cada envío también", async () => {
    const t = await tenant("Arco");
    const admin = await userWithSession(true);
    await startImpersonation({ ...admin, tenantId: t.id, reason: "Cambiar el horario" });
    expect(await setImpersonationWrite({ ...admin, canWrite: true })).toBe(true);
    expect(await getActiveImpersonation(admin.userId, admin.sessionId)).toMatchObject({ canWrite: true });
    await recordImpersonatedAction({ userId: admin.userId, tenantId: t.id, path: "/panel/ajustes/local" });
    await setImpersonationWrite({ ...admin, canWrite: false });
    expect(await endImpersonation(admin)).toBe(t.id);
    expect(await getActiveImpersonation(admin.userId, admin.sessionId)).toBeNull();

    expect((await actions(t.id)).map((a) => a.action)).toEqual([
      "impersonation.start",
      "impersonation.write_enabled",
      "impersonation.action",
      "impersonation.write_disabled",
      "impersonation.end",
    ]);
    // La ficha del superadmin enseña las entradas, sin cada envío.
    expect((await listImpersonationLog(t.id)).map((e) => e.action)).not.toContain("impersonation.action");
  });

  test("PLT-09: pasada la hora, la entrada se cierra sola y se registra como caducada", async () => {
    const t = await tenant("Hora");
    const admin = await userWithSession(true);
    const start = new Date(Date.now() - 2 * 3_600_000);
    await startImpersonation({ ...admin, tenantId: t.id, reason: "Revisar la carta", now: start });
    expect(await getActiveImpersonation(admin.userId, admin.sessionId)).toBeNull();
    const last = (await actions(t.id)).at(-1);
    expect(last).toMatchObject({ action: "impersonation.end", data: { cause: "expired" } });
    // Ya cerrada: no se registra otra vez.
    expect(await getActiveImpersonation(admin.userId, admin.sessionId)).toBeNull();
    expect((await actions(t.id)).filter((a) => a.action === "impersonation.end")).toHaveLength(1);
  });

  test("PLT-09: si le quitan el superadmin, la entrada deja de valer", async () => {
    const t = await tenant("Quitado");
    const admin = await userWithSession(true);
    await startImpersonation({ ...admin, tenantId: t.id, reason: "Ayudar con el plano" });
    await getSystemDb().user.update({ where: { id: admin.userId }, data: { isSuperadmin: false } });
    expect(await getActiveImpersonation(admin.userId, admin.sessionId)).toBeNull();
    expect((await actions(t.id)).at(-1)).toMatchObject({ action: "impersonation.end", data: { cause: "not_superadmin" } });
  });

  test("PLT-09: entrar en otro local cierra la entrada anterior, y la auditoría de un local no se ve desde otro", async () => {
    const a = await tenant("Uno");
    const b = await tenant("Dos");
    const admin = await userWithSession(true);
    await startImpersonation({ ...admin, tenantId: a.id, reason: "Primero" });
    await startImpersonation({ ...admin, tenantId: b.id, reason: "Segundo" });
    expect(await getActiveImpersonation(admin.userId, admin.sessionId)).toMatchObject({ tenantId: b.id });
    expect((await actions(a.id)).map((x) => x.action)).toEqual(["impersonation.start", "impersonation.end"]);
    expect((await actions(a.id)).at(-1)).toMatchObject({ data: { cause: "switched" } });
    // Aislamiento: el tenant B no ve las entradas del A.
    expect((await actions(b.id)).map((x) => x.action)).toEqual(["impersonation.start"]);
  });

  test("PLT-09: una sesión solo cambia la suya: otro superadmin no cierra ni lee la entrada ajena", async () => {
    const t = await tenant("Ajena");
    const admin = await userWithSession(true);
    const other = await userWithSession(true);
    await startImpersonation({ ...admin, tenantId: t.id, reason: "Soporte" });
    expect(await endImpersonation({ userId: other.userId, sessionId: admin.sessionId })).toBeNull();
    expect(await getActiveImpersonation(other.userId, admin.sessionId)).toBeNull();
    expect(await getActiveImpersonation(admin.userId, admin.sessionId)).toMatchObject({ tenantId: t.id });
  });
});
