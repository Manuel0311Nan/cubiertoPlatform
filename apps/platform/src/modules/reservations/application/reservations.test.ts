import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { localToUtc } from "../domain/time";
import { getAvailability } from "./availability";
import { createReservation, RESERVATION_CREATED_EVENT, type NewReservation } from "./create-reservation";
import { hitRateLimit } from "./rate-limit";
import { addShiftClosure, createShift, findOverCapacity, listShiftClosures, removeShift, saveRules, updateShift } from "./settings";
import { DEFAULT_RULES } from "../domain/settings";
import type { ShiftInput } from "../domain/shifts";

const tenantIds: string[] = [];
// 17 de diciembre de 2026 a mediodía en Madrid; las reservas son para el viernes 18.
const now = new Date("2026-12-17T11:00:00Z");
const DATE = "2026-12-18";

const shiftInput: ShiftInput = {
  name: "Comidas",
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  firstSeating: "13:00",
  lastSeating: "15:30",
  slotIntervalMinutes: 15,
  maxCoversPerSlot: 8,
  maxConcurrentCovers: 40,
  validFrom: null,
  validTo: null,
};

async function tenant(shift: Partial<ShiftInput> = {}) {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `r-${suffix}`, name: `Local ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().venue.create({ data: { tenantId: created.id, name: `Local ${suffix}` } });
  const result = await createShift(created.id, { ...shiftInput, ...shift });
  if (!result.ok) throw new Error("turno");
  return { tenantId: created.id, shiftId: result.shiftId };
}

let phoneCounter = 0;
function booking(overrides: Partial<NewReservation> = {}): NewReservation {
  phoneCounter += 1;
  return {
    date: DATE,
    time: "14:00",
    partySize: 4,
    name: "Carmen Sanz",
    phone: `+3461${String(phoneCounter).padStart(7, "0")}`,
    email: "carmen@correo.test",
    comment: null,
    marketingConsent: false,
    source: "WEB",
    ...overrides,
  };
}

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.rateLimitHit.deleteMany({ where });
  await db.outboxEvent.deleteMany({ where });
  await db.reservationEvent.deleteMany({ where });
  await db.reservationTable.deleteMany({ where });
  await db.reservation.deleteMany({ where });
  await db.customer.deleteMany({ where });
  await db.closedDate.deleteMany({ where });
  await db.shift.deleteMany({ where });
  await db.reservationSettings.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("RES-12 · sin overbooking", () => {
  test("RES-12: 20 peticiones simultáneas por el último hueco con capacidad para 2 grupos → 2 creadas y 18 SLOT_FULL", async () => {
    // El hueco de las 14:00 admite 8 cubiertos: dos grupos de 4.
    const { tenantId } = await tenant();
    const results = await Promise.all(Array.from({ length: 20 }, () => createReservation(tenantId, booking(), now)));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => !r.ok && r.code === "SLOT_FULL")).toHaveLength(18);
    expect(await getTenantDb(tenantId).reservation.count()).toBe(2);
  }, 60_000);

  test("RES-02/12: hueco lleno entre la consulta y la reserva → SLOT_FULL con huecos cercanos", async () => {
    const { tenantId } = await tenant();
    const before = await getAvailability(tenantId, { date: DATE, partySize: 4 }, now);
    expect(before.result.status === "ok" && before.result.shifts[0]!.slots.find((s) => s.time === "14:00")?.available).toBe(true);

    expect((await createReservation(tenantId, booking({ partySize: 8 }), now)).ok).toBe(true);
    const result = await createReservation(tenantId, booking(), now);
    expect(result).toMatchObject({ ok: false, code: "SLOT_FULL" });
    if (!result.ok && result.code === "SLOT_FULL") {
      expect(result.alternatives.map((s) => s.time)).toEqual(["13:30", "13:45", "14:15", "14:30"]);
    }
  });
});

describe("RES-02 · reservar", () => {
  test("RES-02: crea la reserva confirmada, la ficha del cliente, el historial y el aviso por el outbox", async () => {
    const { tenantId, shiftId } = await tenant();
    const result = await createReservation(tenantId, booking({ phone: "+34612345678", marketingConsent: true, comment: "Una trona" }), now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reservation).toMatchObject({ status: "CONFIRMED", partySize: 4, durationMinutes: 120 });
    expect(result.reservation.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(result.reservation.startsAt.toISOString()).toBe(localToUtc(DATE, "14:00", "Europe/Madrid").toISOString());

    const db = getTenantDb(tenantId);
    const saved = await db.reservation.findUniqueOrThrow({ where: { id: result.reservation.id }, include: { customer: true } });
    expect(saved).toMatchObject({ shiftId, source: "WEB", customerComment: "Una trona" });
    expect(saved.customer).toMatchObject({ phone: "+34612345678", email: "carmen@correo.test" });
    expect(saved.customer.marketingConsentAt).not.toBeNull();
    expect(await db.reservationEvent.count({ where: { reservationId: saved.id, type: "created" } })).toBe(1);
    const event = await db.outboxEvent.findFirstOrThrow({ where: { type: RESERVATION_CREATED_EVENT } });
    expect(event.payload).toMatchObject({ reservationId: saved.id });
  });

  test("RES-02: el mismo teléfono reutiliza la ficha del cliente", async () => {
    const { tenantId } = await tenant();
    await createReservation(tenantId, booking({ phone: "+34699000001", date: "2026-12-18" }), now);
    await createReservation(tenantId, booking({ phone: "+34699000001", date: "2026-12-19", name: "Otro nombre" }), now);
    const customers = await getTenantDb(tenantId).customer.findMany();
    expect(customers).toHaveLength(1);
    expect(customers[0]!.name).toBe("Carmen Sanz");
  });

  test("RES-02: con confirmación manual entra como PENDING", async () => {
    const { tenantId } = await tenant();
    await saveRules(tenantId, { ...DEFAULT_RULES, autoConfirm: false });
    const result = await createReservation(tenantId, booking(), now);
    expect(result.ok && result.reservation.status).toBe("PENDING");
  });

  test("RES-01/02: hora fuera de turno, día cerrado o grupo grande no se reservan", async () => {
    const { tenantId, shiftId } = await tenant();
    expect(await createReservation(tenantId, booking({ time: "17:00" }), now)).toEqual({ ok: false, code: "SLOT_UNAVAILABLE" });
    expect(await createReservation(tenantId, booking({ partySize: 9 }), now)).toEqual({ ok: false, code: "LARGE_GROUP", maxOnlinePartySize: 8 });
    expect(await addShiftClosure(tenantId, { date: DATE, shiftId, reason: "Evento privado" }, now)).toEqual({ ok: true });
    expect(await createReservation(tenantId, booking(), now)).toEqual({ ok: false, code: "SLOT_UNAVAILABLE" });
    expect((await getAvailability(tenantId, { date: DATE, partySize: 2 }, now)).result.status).toBe("closed");
    expect((await listShiftClosures(tenantId, now)).map((c) => c.reason)).toEqual(["Evento privado"]);
  });
});

describe("RES-14 · protección del formulario", () => {
  test("RES-14: un mismo teléfono no puede tener más de 2 reservas activas el mismo día", async () => {
    const { tenantId } = await tenant({ maxCoversPerSlot: 40 });
    const phone = "+34655000111";
    expect((await createReservation(tenantId, booking({ phone, time: "13:00", partySize: 2 }), now)).ok).toBe(true);
    expect((await createReservation(tenantId, booking({ phone, time: "14:00", partySize: 2 }), now)).ok).toBe(true);
    expect(await createReservation(tenantId, booking({ phone, time: "15:00", partySize: 2 }), now)).toEqual({ ok: false, code: "PHONE_LIMIT" });
    // Otro día sí.
    expect((await createReservation(tenantId, booking({ phone, date: "2026-12-19", partySize: 2 }), now)).ok).toBe(true);
  });

  test("RES-14: 10 consultas por minuto y 5 reservas por hora por IP y local", async () => {
    const { tenantId } = await tenant();
    const other = await tenant();
    const ip = "203.0.113.7";
    const checks = [];
    for (let i = 0; i < 11; i++) checks.push((await hitRateLimit(tenantId, "availability", ip, now)).allowed);
    expect(checks.filter(Boolean)).toHaveLength(10);
    expect(checks.at(-1)).toBe(false);
    // Otra IP, otro local o el minuto siguiente empiezan de cero.
    expect((await hitRateLimit(tenantId, "availability", "203.0.113.8", now)).allowed).toBe(true);
    expect((await hitRateLimit(other.tenantId, "availability", ip, now)).allowed).toBe(true);
    expect((await hitRateLimit(tenantId, "availability", ip, new Date(now.getTime() + 60_000))).allowed).toBe(true);

    const reservations = [];
    for (let i = 0; i < 6; i++) reservations.push((await hitRateLimit(tenantId, "reservation", ip, now)).allowed);
    expect(reservations).toEqual([true, true, true, true, true, false]);
    // La IP no se guarda en claro.
    const rows = await getTenantDb(tenantId).rateLimitHit.findMany();
    expect(rows.every((r) => !r.keyHash.includes(ip))).toBe(true);
  });
});

describe("RES-11 · configurar turnos", () => {
  test("RES-11: bajar la capacidad no cancela reservas y avisa de las que quedan por encima", async () => {
    const { tenantId, shiftId } = await tenant();
    const first = await createReservation(tenantId, booking({ partySize: 4 }), now);
    const second = await createReservation(tenantId, booking({ partySize: 4 }), now);
    const result = await updateShift(tenantId, shiftId, { ...shiftInput, maxCoversPerSlot: 6 }, now);
    expect(result.ok).toBe(true);
    if (!result.ok || !second.ok || !first.ok) return;
    expect(result.overCapacity).toEqual([{ date: DATE, time: "14:00", partySize: 4, code: second.reservation.code }]);
    expect(await getTenantDb(tenantId).reservation.count({ where: { status: "CONFIRMED" } })).toBe(2);
  });

  test("RES-11: quitar un turno deja de ofrecer sus huecos y conserva sus reservas", async () => {
    const { tenantId, shiftId } = await tenant();
    await createReservation(tenantId, booking(), now);
    expect(await removeShift(tenantId, shiftId, now)).toBe(true);
    expect((await getAvailability(tenantId, { date: DATE, partySize: 2 }, now)).result.status).toBe("closed");
    expect(await getTenantDb(tenantId).reservation.count()).toBe(1);
  });
});

describe("aislamiento entre locales", () => {
  test("aislamiento: el local A no ve ni cambia reservas, clientes ni turnos del B", async () => {
    const a = await tenant();
    const b = await tenant();
    const made = await createReservation(b.tenantId, booking(), now);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const dbA = getTenantDb(a.tenantId);
    expect(await dbA.reservation.findUnique({ where: { id: made.reservation.id } })).toBeNull();
    expect(await dbA.customer.count()).toBe(0);
    expect((await dbA.reservation.updateMany({ where: { id: made.reservation.id }, data: { status: "CANCELLED_BY_VENUE" } })).count).toBe(0);
    expect(await updateShift(a.tenantId, b.shiftId, shiftInput, now)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await findOverCapacity(a.tenantId, b.shiftId, now)).toEqual([]);
    // La capacidad de A no cuenta las reservas de B.
    const availability = await getAvailability(a.tenantId, { date: DATE, partySize: 8 }, now);
    expect(availability.result.status === "ok" && availability.result.shifts[0]!.slots.find((s) => s.time === "14:00")?.available).toBe(true);
  });
});
