import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { createReservation, type NewReservation } from "@/modules/reservations/application/create-reservation";
import { createShift } from "@/modules/reservations/application/settings";
import { anonymizeTenant, listCanceledTenants, runPrivacyDailyTasks } from "./canceled-tenants";
import { anonymizeCustomerOnRequest, exportCustomer, exportUser, searchDataSubjects } from "./subjects";

const tenantIds: string[] = [];
const userIds: string[] = [];
const now = new Date("2026-12-17T11:00:00Z");
const DATE = "2026-12-18";
const DAY = 86_400_000;
let ACTOR = "";

async function tenant() {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `p-${suffix}`, name: `Local ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().venue.create({ data: { tenantId: created.id, name: `Local ${suffix}`, email: `hola-${suffix}@local.test` } });
  const shift = await createShift(created.id, {
    name: "Comidas",
    daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    firstSeating: "13:00",
    lastSeating: "15:30",
    slotIntervalMinutes: 15,
    maxCoversPerSlot: 40,
    maxConcurrentCovers: 80,
    validFrom: null,
    validTo: null,
  });
  if (!shift.ok) throw new Error("turno");
  return created.id;
}

let phoneCounter = 0;
async function book(tenantId: string, overrides: Partial<NewReservation> = {}) {
  phoneCounter += 1;
  const input: NewReservation = {
    date: DATE,
    time: "14:00",
    partySize: 2,
    name: "Lucía Gómez",
    phone: `+3469${String(phoneCounter).padStart(7, "0")}`,
    email: `lucia-${uniqueSuffix()}@correo.test`,
    comment: "Celebramos un cumpleaños",
    marketingConsent: true,
    source: "WEB",
    ...overrides,
  };
  const result = await createReservation(tenantId, input, now);
  if (!result.ok) throw new Error(result.code);
  return { reservation: result.reservation, input };
}

/** Deja todos los módulos del local en `status`, cambiados en `at`. */
async function setModules(tenantId: string, status: "ACTIVE" | "CANCELED", at: Date, modules: ("MENU" | "RESERVATIONS")[] = ["MENU", "RESERVATIONS"]) {
  for (const key of modules) {
    await getSystemDb().tenantModule.upsert({
      where: { tenantId_module: { tenantId, module: key } },
      create: { tenantId, module: key, status, updatedAt: at },
      update: { status, updatedAt: at },
    });
  }
}

beforeAll(async () => {
  requireTestDatabase();
  const user = await getSystemDb().user.create({ data: { email: `admin-${uniqueSuffix()}@cubierto.test`, isSuperadmin: true } });
  ACTOR = user.id;
  userIds.push(user.id);
});

afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.auditLog.deleteMany({ where: { OR: [where, { actorUserId: { in: userIds } }] } });
  await db.outboxEvent.deleteMany({ where });
  await db.reservationEvent.deleteMany({ where });
  await db.reservationTable.deleteMany({ where });
  await db.reservation.deleteMany({ where });
  await db.customer.deleteMany({ where });
  await db.shift.deleteMany({ where });
  await db.reservationSettings.deleteMany({ where });
  await db.invitation.deleteMany({ where });
  await db.membership.deleteMany({ where });
  await db.tenantModule.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await disconnectDb();
});

describe("PLT-10 · peticiones de comensales desde el superadmin", () => {
  test("PLT-10: buscar por email o teléfono encuentra al comensal en cada local", async () => {
    const a = await tenant();
    const b = await tenant();
    const { input } = await book(a);
    await book(b, { email: String(input.email).toUpperCase(), phone: input.phone });

    const byEmail = await searchDataSubjects({ kind: "email", email: String(input.email) });
    expect(byEmail.customers.map((c) => c.tenantId).sort()).toEqual([a, b].sort());
    expect(byEmail.customers[0]).toMatchObject({ name: "Lucía Gómez", reservations: 1, anonymized: false });

    const byPhone = await searchDataSubjects({ kind: "phone", digits: input.phone.slice(-9) });
    expect(byPhone.customers).toHaveLength(2);
    expect(byPhone.users).toHaveLength(0);
  });

  test("PLT-10: exportar devuelve sus datos y sus reservas, sin el token de cancelar, y queda en la auditoría", async () => {
    const a = await tenant();
    const { reservation, input } = await book(a);
    const customer = await getTenantDb(a).customer.findFirstOrThrow();

    const data = (await exportCustomer(a, customer.id, ACTOR, now)) as Record<string, unknown> & { customer: Record<string, unknown>; reservations: Record<string, unknown>[] };
    expect(data.customer).toMatchObject({ name: "Lucía Gómez", email: input.email, phone: input.phone });
    expect(data.reservations).toHaveLength(1);
    expect(data.reservations[0]).toMatchObject({ code: reservation.code, customerComment: "Celebramos un cumpleaños", shift: "Comidas" });
    expect(JSON.stringify(data)).not.toContain("cancelTokenHash");

    const audit = await getTenantDb(a).auditLog.findMany({ where: { action: "gdpr.customer_exported" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: ACTOR, data: { customerId: customer.id } });
    expect(JSON.stringify(audit[0]!.data)).not.toContain(input.email);
  });

  test("PLT-10: anonimizar a petición vacía sus datos, guarda la referencia y no se repite", async () => {
    const a = await tenant();
    await book(a);
    const customer = await getTenantDb(a).customer.findFirstOrThrow();

    expect(await anonymizeCustomerOnRequest(a, customer.id, ACTOR, "Email al local del 3/1/2027", now)).toBe(true);
    const after = await getTenantDb(a).customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(after).toMatchObject({ name: "", email: null, phone: null, marketingConsentAt: null });
    expect((await getTenantDb(a).reservation.findFirstOrThrow()).customerComment).toBeNull();
    const audit = await getTenantDb(a).auditLog.findFirstOrThrow({ where: { action: "customer.anonymized" } });
    expect(audit).toMatchObject({ actorUserId: ACTOR, data: { customerId: customer.id, by: "superadmin", reference: "Email al local del 3/1/2027" } });

    expect(await anonymizeCustomerOnRequest(a, customer.id, ACTOR, "Otra vez", now)).toBe(false);
  });

  test("PLT-10: aislamiento: con el local equivocado no se exporta ni se anonimiza nada", async () => {
    const a = await tenant();
    const b = await tenant();
    await book(a);
    const customer = await getTenantDb(a).customer.findFirstOrThrow();

    expect(await exportCustomer(b, customer.id, ACTOR, now)).toBeNull();
    expect(await anonymizeCustomerOnRequest(b, customer.id, ACTOR, "Petición", now)).toBe(false);
    expect((await getTenantDb(a).customer.findUniqueOrThrow({ where: { id: customer.id } })).name).toBe("Lucía Gómez");
  });

  test("PLT-10: exportar un usuario del panel trae sus locales y sesiones, sin tokens", async () => {
    const a = await tenant();
    const user = await getSystemDb().user.create({ data: { email: `duena-${uniqueSuffix()}@local.test`, name: "Marta" } });
    userIds.push(user.id);
    await getSystemDb().membership.create({ data: { userId: user.id, tenantId: a, role: "OWNER" } });
    await getSystemDb().session.create({ data: { id: `s-${uniqueSuffix()}`, token: `secret-${uniqueSuffix()}`, userId: user.id, expiresAt: new Date(now.getTime() + DAY) } });

    expect((await searchDataSubjects({ kind: "email", email: user.email })).users).toEqual([{ id: user.id, email: user.email, name: "Marta", tenants: [expect.any(String)] }]);
    const data = (await exportUser(user.id, ACTOR, now)) as { memberships: unknown[]; user: { sessions: unknown[] } };
    expect(data.memberships).toHaveLength(1);
    expect(data.user.sessions).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain("secret-");
    expect(await getSystemDb().auditLog.count({ where: { action: "gdpr.user_exported", actorUserId: ACTOR } })).toBeGreaterThan(0);
  });
});

describe("PLT-10 · locales dados de baja", () => {
  test("PLT-10: a los 90 días de la baja de todos los módulos se anonimizan sus comensales, una sola vez", async () => {
    const a = await tenant();
    const { reservation } = await book(a);
    await getTenantDb(a).reservation.update({ where: { id: reservation.id }, data: { staffNotes: "Pide la mesa de la ventana" } });
    await getSystemDb().invitation.create({ data: { tenantId: a, email: "camarero@local.test", role: "STAFF", tokenHash: `h-${uniqueSuffix()}`, expiresAt: now } });
    const canceledAt = new Date(now.getTime() - 91 * DAY);
    await setModules(a, "CANCELED", canceledAt);

    const listed = (await listCanceledTenants()).find((t) => t.tenantId === a);
    expect(listed?.dueAt).toEqual(new Date(canceledAt.getTime() + 90 * DAY));
    expect(listed?.anonymizedAt).toBeNull();

    const first = await runPrivacyDailyTasks(now);
    expect(first.anonymized).toBeGreaterThanOrEqual(1);
    const db = getTenantDb(a);
    expect(await db.customer.findFirstOrThrow()).toMatchObject({ name: "", email: null, phone: null });
    expect(await db.reservation.findFirstOrThrow()).toMatchObject({ customerComment: null, staffNotes: null, partySize: 2 });
    expect((await db.invitation.findFirstOrThrow()).email).toBe("");
    const audit = await db.auditLog.findMany({ where: { action: "gdpr.tenant_anonymized" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.data).toEqual({ customers: 1, reservations: 1, invitations: 1 });

    await runPrivacyDailyTasks(now);
    expect(await db.auditLog.count({ where: { action: "gdpr.tenant_anonymized" } })).toBe(1);
    expect((await listCanceledTenants()).find((t) => t.tenantId === a)?.anonymizedAt).not.toBeNull();
  });

  test("PLT-10: antes de los 90 días, o con algún módulo vivo, no se toca nada", async () => {
    const recent = await tenant();
    await book(recent);
    await setModules(recent, "CANCELED", new Date(now.getTime() - 30 * DAY));

    const mixed = await tenant();
    await book(mixed);
    await setModules(mixed, "CANCELED", new Date(now.getTime() - 200 * DAY), ["MENU"]);
    await setModules(mixed, "ACTIVE", new Date(now.getTime() - 200 * DAY), ["RESERVATIONS"]);

    await runPrivacyDailyTasks(now);
    expect((await getTenantDb(recent).customer.findFirstOrThrow()).name).toBe("Lucía Gómez");
    expect((await getTenantDb(mixed).customer.findFirstOrThrow()).name).toBe("Lucía Gómez");
    expect((await listCanceledTenants()).some((t) => t.tenantId === mixed)).toBe(false);
  });

  test("PLT-10: aislamiento: anonimizar un local no toca los comensales de otro", async () => {
    const a = await tenant();
    const b = await tenant();
    await book(a);
    await book(b);
    await anonymizeTenant(a, now);
    expect((await getTenantDb(a).customer.findFirstOrThrow()).name).toBe("");
    expect((await getTenantDb(b).customer.findFirstOrThrow()).name).toBe("Lucía Gómez");
  });
});
