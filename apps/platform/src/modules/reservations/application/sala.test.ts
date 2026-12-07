import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { createReservation, type NewReservation } from "./create-reservation";
import { anonymizeCustomer, getCustomer, saveCustomerNotes, searchCustomers } from "./customers";
import { getDayView } from "./day-view";
import { assignTable, changeReservationStatus, setStaffNotes } from "./status";
import { createShift } from "./settings";
import { createWalkIn } from "./walk-in";
import { confirmFromWaitlist, joinWaitlist, type WaitlistRequest } from "./waitlist";

const tenantIds: string[] = [];
// 17 de diciembre de 2026 a mediodía en Madrid; las reservas son para el viernes 18.
const now = new Date("2026-12-17T11:00:00Z");
const DATE = "2026-12-18";
const ACTOR = "user-sala-test";

async function tenant() {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `s-${suffix}`, name: `Local ${suffix}` } });
  tenantIds.push(created.id);
  const venue = await getSystemDb().venue.create({ data: { tenantId: created.id, name: `Local ${suffix}` } });
  // El hueco de las 14:00 admite 8 cubiertos: dos grupos de 4.
  const shift = await createShift(created.id, {
    name: "Comidas",
    daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    firstSeating: "13:00",
    lastSeating: "15:30",
    slotIntervalMinutes: 15,
    maxCoversPerSlot: 8,
    maxConcurrentCovers: 40,
    validFrom: null,
    validTo: null,
  });
  if (!shift.ok) throw new Error("turno");
  return { tenantId: created.id, venueId: venue.id, shiftId: shift.shiftId };
}

let phoneCounter = 0;
function phone() {
  phoneCounter += 1;
  return `+3462${String(phoneCounter).padStart(7, "0")}`;
}

function booking(overrides: Partial<NewReservation> = {}): NewReservation {
  return { date: DATE, time: "14:00", partySize: 4, name: "Carmen Sanz", phone: phone(), email: "carmen@correo.test", comment: null, marketingConsent: false, source: "WEB", ...overrides };
}

async function book(tenantId: string, overrides: Partial<NewReservation> = {}) {
  const result = await createReservation(tenantId, booking(overrides), now);
  if (!result.ok) throw new Error(result.code);
  return result.reservation;
}

beforeAll(async () => {
  requireTestDatabase();
  // PLT-10: anonimizar deja una fila en AuditLog con el usuario que lo hizo (clave foránea a User).
  await getSystemDb().user.upsert({ where: { id: ACTOR }, create: { id: ACTOR, email: `${ACTOR}@example.test` }, update: {} });
});
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.auditLog.deleteMany({ where });
  await db.outboxEvent.deleteMany({ where });
  await db.reservationEvent.deleteMany({ where });
  await db.reservationTable.deleteMany({ where });
  await db.reservation.deleteMany({ where });
  await db.customer.deleteMany({ where });
  await db.table.deleteMany({ where });
  await db.shift.deleteMany({ where });
  await db.reservationSettings.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await db.user.deleteMany({ where: { id: ACTOR } });
  await disconnectDb();
});

describe("RES-08 · vista del día", () => {
  test("RES-08: sentar, completar y no presentado cambian el estado, dejan historial y cuentan en la ficha", async () => {
    const { tenantId } = await tenant();
    const a = await book(tenantId);
    const b = await book(tenantId, { time: "13:00" });

    expect(await changeReservationStatus(tenantId, ACTOR, a.id, "SEATED", now)).toEqual({ ok: true, notice: null, noticeEventId: null });
    expect(await changeReservationStatus(tenantId, ACTOR, a.id, "COMPLETED", now)).toEqual({ ok: true, notice: null, noticeEventId: null });
    expect(await changeReservationStatus(tenantId, ACTOR, b.id, "NO_SHOW", now)).toEqual({ ok: true, notice: null, noticeEventId: null });

    const db = getTenantDb(tenantId);
    const events = await db.reservationEvent.findMany({ where: { reservationId: a.id, type: "status_changed" }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.data)).toEqual([
      { from: "CONFIRMED", to: "SEATED" },
      { from: "SEATED", to: "COMPLETED" },
    ]);
    expect(events.every((e) => e.actorUserId === ACTOR)).toBe(true);
    const customers = await db.customer.findMany({ select: { visitCount: true, noShowCount: true }, orderBy: { visitCount: "desc" } });
    expect(customers).toEqual([
      { visitCount: 1, noShowCount: 0 },
      { visitCount: 0, noShowCount: 1 },
    ]);
  });

  test("RES-08: una transición no permitida se rechaza con INVALID_TRANSITION", async () => {
    const { tenantId } = await tenant();
    const r = await book(tenantId);
    expect(await changeReservationStatus(tenantId, ACTOR, r.id, "COMPLETED", now)).toEqual({ ok: false, code: "INVALID_TRANSITION" });
    await changeReservationStatus(tenantId, ACTOR, r.id, "CANCELLED_BY_VENUE", now);
    expect(await changeReservationStatus(tenantId, ACTOR, r.id, "SEATED", now)).toEqual({ ok: false, code: "INVALID_TRANSITION" });
  });

  test("RES-03: confirmar una pendiente y cancelar una confirmada piden aviso al comensal", async () => {
    const { tenantId } = await tenant();
    const r = await book(tenantId);
    await getTenantDb(tenantId).reservation.update({ where: { id: r.id }, data: { status: "PENDING", confirmedAt: null } });
    const confirmed = await changeReservationStatus(tenantId, ACTOR, r.id, "CONFIRMED", now);
    expect(confirmed).toMatchObject({ ok: true, notice: "confirmed", noticeEventId: expect.any(String) });
    expect(await changeReservationStatus(tenantId, ACTOR, r.id, "CANCELLED_BY_VENUE", now)).toMatchObject({ ok: true, notice: "cancelled" });
    // El aviso queda en el outbox en la misma transacción que el cambio, con solo el id de la reserva.
    const events = await getTenantDb(tenantId).outboxEvent.findMany({ where: { type: { in: ["reservation.confirmed", "reservation.cancelled"] } }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => [e.type, e.payload])).toEqual([
      ["reservation.confirmed", { reservationId: r.id }],
      ["reservation.cancelled", { reservationId: r.id }],
    ]);
    const saved = await getTenantDb(tenantId).reservation.findUniqueOrThrow({ where: { id: r.id } });
    expect(saved.confirmedAt).not.toBeNull();
    expect(saved.cancelledAt).not.toBeNull();
  });

  test("RES-08: dos toques a la vez sobre la misma reserva cambian el estado una sola vez", async () => {
    const { tenantId } = await tenant();
    const r = await book(tenantId);
    const results = await Promise.all([1, 2, 3].map(() => changeReservationStatus(tenantId, ACTOR, r.id, "SEATED", now)));
    expect(results.filter((x) => x.ok)).toHaveLength(1);
    const customer = await getTenantDb(tenantId).customer.findFirstOrThrow({ select: { visitCount: true } });
    expect(customer.visitCount).toBe(1);
  });

  test("RES-08: el día agrupa por turno con totales, mesa y notas; la lista de espera va aparte", async () => {
    const { tenantId, venueId } = await tenant();
    const a = await book(tenantId, { partySize: 4 });
    const b = await book(tenantId, { partySize: 2, time: "13:30" });
    await changeReservationStatus(tenantId, ACTOR, b.id, "SEATED", now);
    const table = await getSystemDb().table.create({ data: { tenantId, venueId, label: "5", maxSeats: 4, qrToken: `qr-${uniqueSuffix()}` } });
    expect(await assignTable(tenantId, ACTOR, a.id, table.id)).toBe(true);
    expect(await setStaffNotes(tenantId, ACTOR, a.id, "Cumpleaños")).toBe(true);
    await joinWaitlist(tenantId, waitRequest(await shiftIdOf(tenantId)), now);

    const view = await getDayView(tenantId, DATE);
    expect(view.groups).toHaveLength(1);
    expect(view.groups[0]!.totals).toEqual({ reservations: 2, covers: 6, seatedCovers: 2 });
    expect(view.groups[0]!.reservations.map((r) => r.time)).toEqual(["13:30", "14:00"]);
    const row = view.groups[0]!.reservations[1]!;
    expect(row.tables).toEqual([{ id: table.id, label: "5" }]);
    expect(row.staffNotes).toBe("Cumpleaños");
    expect(view.waitlist).toHaveLength(1);
  });
});

async function shiftIdOf(tenantId: string) {
  return (await getTenantDb(tenantId).shift.findFirstOrThrow({ select: { id: true } })).id;
}

function waitRequest(shiftId: string, overrides: Partial<WaitlistRequest> = {}): WaitlistRequest {
  return { date: DATE, shiftId, time: "14:00", partySize: 4, name: "Luis Gil", phone: phone(), email: "luis@correo.test", comment: null, marketingConsent: false, source: "WEB", ...overrides };
}

describe("RES-09 · reserva manual y walk-in", () => {
  test("RES-09: el personal reserva por teléfono sin email y entra confirmada aunque el local confirme a mano", async () => {
    const { tenantId } = await tenant();
    await getSystemDb().reservationSettings.create({ data: { tenantId, venueId: (await getTenantDb(tenantId).venue.findFirstOrThrow()).id, autoConfirm: false } });
    const result = await createReservation(tenantId, booking({ source: "PHONE", email: null, staffNotes: "Mesa junto a la ventana" }), now, { actorUserId: ACTOR, force: false });
    expect(result.ok && result.reservation.status).toBe("CONFIRMED");
    const event = await getTenantDb(tenantId).reservationEvent.findFirstOrThrow({ where: { type: "created" } });
    expect(event.actorUserId).toBe(ACTOR);
  });

  test("RES-09: con el hueco lleno da SLOT_FULL; forzando se guarda y queda registrado", async () => {
    const { tenantId } = await tenant();
    await book(tenantId);
    await book(tenantId);
    const full = await createReservation(tenantId, booking({ source: "PHONE" }), now, { actorUserId: ACTOR, force: false });
    expect(full.ok ? "ok" : full.code).toBe("SLOT_FULL");
    const forced = await createReservation(tenantId, booking({ source: "WHATSAPP" }), now, { actorUserId: ACTOR, force: true });
    expect(forced.ok).toBe(true);
    const event = await getTenantDb(tenantId).reservationEvent.findFirstOrThrow({ where: { type: "created", actorUserId: ACTOR } });
    expect(event.data).toEqual({ source: "WHATSAPP", status: "CONFIRMED", forced: true });
  });

  test("RES-09: el personal puede apuntar un grupo mayor que el máximo online", async () => {
    const { tenantId } = await tenant();
    const online = await createReservation(tenantId, booking({ partySize: 10, time: "13:00" }), now);
    expect(online.ok ? "ok" : online.code).toBe("LARGE_GROUP");
    const staff = await createReservation(tenantId, booking({ partySize: 8, time: "13:00", source: "PHONE" }), now, { actorUserId: ACTOR, force: false });
    expect(staff.ok).toBe(true);
  });

  test("RES-09: walk-in sin nombre queda sentado ahora, con su visita, y no sale en la lista de clientes", async () => {
    const { tenantId } = await tenant();
    const at = new Date("2026-12-18T13:07:30Z"); // 14:07 en Madrid
    const result = await createWalkIn(tenantId, ACTOR, { partySize: 3, name: null }, at);
    expect(result.ok).toBe(true);
    const r = await getTenantDb(tenantId).reservation.findFirstOrThrow({ include: { customer: true } });
    expect(r.status).toBe("SEATED");
    expect(r.source).toBe("WALK_IN");
    expect(r.startsAt.toISOString()).toBe("2026-12-18T13:07:00.000Z");
    expect(r.customer.visitCount).toBe(1);
    expect((await searchCustomers(tenantId, "")).items).toHaveLength(0);
  });
});

describe("RES-10 · lista de espera", () => {
  test("RES-10: apuntarse no ocupa plazas y se puede convertir en reserva si se libera un hueco", async () => {
    const { tenantId, shiftId } = await tenant();
    const a = await book(tenantId);
    await book(tenantId);
    const joined = await joinWaitlist(tenantId, waitRequest(shiftId), now);
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(await joinWaitlist(tenantId, waitRequest(shiftId, { phone: (await getTenantDb(tenantId).customer.findFirstOrThrow({ where: { name: "Luis Gil" } })).phone! }), now)).toEqual({
      ok: false,
      code: "ALREADY_WAITING",
    });

    // Lleno a las 14:00: no se puede confirmar sin forzar.
    const full = await confirmFromWaitlist(tenantId, ACTOR, joined.id, "14:00", false, now);
    expect(full.ok ? "ok" : full.code).toBe("SLOT_FULL");

    await changeReservationStatus(tenantId, ACTOR, a.id, "CANCELLED_BY_VENUE", now);
    expect(await confirmFromWaitlist(tenantId, ACTOR, joined.id, "14:00", false, now)).toMatchObject({ ok: true, notice: "confirmed", noticeEventId: expect.any(String) });
    const r = await getTenantDb(tenantId).reservation.findUniqueOrThrow({ where: { id: joined.id } });
    expect(r.status).toBe("CONFIRMED");
  });

  test("RES-10: a otra hora del mismo día y descartar", async () => {
    const { tenantId, shiftId } = await tenant();
    const one = await joinWaitlist(tenantId, waitRequest(shiftId), now);
    const two = await joinWaitlist(tenantId, waitRequest(shiftId), now);
    if (!one.ok || !two.ok) throw new Error("lista");
    expect(await confirmFromWaitlist(tenantId, ACTOR, one.id, "15:00", false, now)).toMatchObject({ ok: true, notice: "confirmed", noticeEventId: expect.any(String) });
    const moved = await getTenantDb(tenantId).reservation.findUniqueOrThrow({ where: { id: one.id } });
    expect(moved.startsAt.toISOString()).toBe("2026-12-18T14:00:00.000Z");
    expect(await changeReservationStatus(tenantId, ACTOR, two.id, "CANCELLED_BY_VENUE", now)).toEqual({ ok: true, notice: null, noticeEventId: null });
    expect(await confirmFromWaitlist(tenantId, ACTOR, two.id, "15:00", false, now)).toEqual({ ok: false, code: "INVALID_TRANSITION" });
  });

  test("RES-12: 10 confirmaciones a la vez desde la lista de espera por el último hueco → solo cabe una", async () => {
    const { tenantId, shiftId } = await tenant();
    await book(tenantId); // queda sitio para un grupo de 4 a las 14:00
    const entries = await Promise.all(Array.from({ length: 10 }, () => joinWaitlist(tenantId, waitRequest(shiftId), now)));
    const ids = entries.map((e) => (e.ok ? e.id : ""));
    const results = await Promise.all(ids.map((id) => confirmFromWaitlist(tenantId, ACTOR, id, "14:00", false, now)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === "SLOT_FULL")).toHaveLength(9);
  });
});

describe("RES-13 · fichas de cliente", () => {
  test("RES-13: busca por nombre, teléfono o email; la ficha trae historial y notas", async () => {
    const { tenantId } = await tenant();
    await book(tenantId, { name: "Marta Gómez", phone: "+34600111222", email: "marta@correo.test" });
    await book(tenantId, { name: "Pedro Ruiz", email: "pedro@correo.test" });

    expect((await searchCustomers(tenantId, "marta")).items.map((c) => c.name)).toEqual(["Marta Gómez"]);
    expect((await searchCustomers(tenantId, "600 111")).items.map((c) => c.name)).toEqual(["Marta Gómez"]);
    expect((await searchCustomers(tenantId, "pedro@")).items.map((c) => c.name)).toEqual(["Pedro Ruiz"]);
    expect((await searchCustomers(tenantId, "")).items).toHaveLength(2);

    const marta = (await searchCustomers(tenantId, "marta")).items[0]!;
    expect(await saveCustomerNotes(tenantId, marta.id, "Prefiere terraza")).toBe(true);
    const profile = await getCustomer(tenantId, marta.id);
    expect(profile?.notes).toBe("Prefiere terraza");
    expect(profile?.history).toHaveLength(1);
    expect(profile?.history[0]).toMatchObject({ date: DATE, time: "14:00", partySize: 4 });
  });

  test("RES-13: las alergias solo salen con consentimiento", async () => {
    const { tenantId } = await tenant();
    await book(tenantId, { name: "Ana" });
    const db = getTenantDb(tenantId);
    const customer = await db.customer.findFirstOrThrow();
    await db.customer.update({ where: { id: customer.id }, data: { dietaryNotes: "Celíaca" } });
    expect((await getCustomer(tenantId, customer.id))?.dietaryNotes).toBeNull();
    expect((await getDayView(tenantId, DATE)).groups[0]!.reservations[0]!.dietaryNotes).toBeNull();
    await db.customer.update({ where: { id: customer.id }, data: { dietaryConsentAt: now } });
    expect((await getCustomer(tenantId, customer.id))?.dietaryNotes).toBe("Celíaca");
    expect((await getDayView(tenantId, DATE)).groups[0]!.reservations[0]!.dietaryNotes).toBe("Celíaca");
  });

  test("RES-13: anonimizar vacía los datos y conserva las reservas", async () => {
    const { tenantId } = await tenant();
    await book(tenantId, { name: "Rosa", comment: "Llevo carrito", marketingConsent: true });
    const db = getTenantDb(tenantId);
    const customer = await db.customer.findFirstOrThrow();
    await db.customer.update({ where: { id: customer.id }, data: { notes: "Habitual", dietaryNotes: "Sin lactosa", dietaryConsentAt: now } });

    expect(await anonymizeCustomer(tenantId, ACTOR, customer.id, now)).toBe(true);
    const after = await db.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(after).toMatchObject({ name: "", phone: null, email: null, notes: null, dietaryNotes: null, dietaryConsentAt: null, marketingConsentAt: null });
    expect(after.anonymizedAt).not.toBeNull();
    const reservations = await db.reservation.findMany({ where: { customerId: customer.id } });
    expect(reservations).toHaveLength(1);
    expect(reservations[0]!.customerComment).toBeNull();
    expect((await searchCustomers(tenantId, "")).items).toHaveLength(0);
    expect(await anonymizeCustomer(tenantId, ACTOR, customer.id, now)).toBe(false);
    // PLT-10: queda en la auditoría una sola vez, sin datos personales.
    const audit = await db.auditLog.findMany({ where: { action: "customer.anonymized" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: ACTOR, data: { customerId: customer.id, by: "venue" } });
  });
});

describe("Aislamiento por tenant", () => {
  test("RES-08/RES-13: el tenant B no ve ni cambia reservas ni clientes del tenant A", async () => {
    const a = await tenant();
    const b = await tenant();
    const reservation = await book(a.tenantId, { name: "Elena" });
    const customer = await getTenantDb(a.tenantId).customer.findFirstOrThrow();

    expect((await getDayView(b.tenantId, DATE)).groups).toHaveLength(0);
    expect((await searchCustomers(b.tenantId, "Elena")).items).toHaveLength(0);
    expect(await getCustomer(b.tenantId, customer.id)).toBeNull();
    expect(await changeReservationStatus(b.tenantId, ACTOR, reservation.id, "SEATED", now)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await setStaffNotes(b.tenantId, ACTOR, reservation.id, "x")).toBe(false);
    expect(await assignTable(b.tenantId, ACTOR, reservation.id, null)).toBe(false);
    expect(await saveCustomerNotes(b.tenantId, customer.id, "x")).toBe(false);
    expect(await anonymizeCustomer(b.tenantId, ACTOR, customer.id, now)).toBe(false);
    expect(await confirmFromWaitlist(b.tenantId, ACTOR, reservation.id, "14:00", false, now)).toEqual({ ok: false, code: "NOT_FOUND" });

    const untouched = await getTenantDb(a.tenantId).reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: { customer: true } });
    expect(untouched.status).toBe("CONFIRMED");
    expect(untouched.customer.name).toBe("Elena");
  });
});
