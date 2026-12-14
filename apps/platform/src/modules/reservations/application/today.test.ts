import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { createReservation } from "./create-reservation";
import { createShift } from "./settings";
import { getTodayReservations } from "./today";

const tenantIds: string[] = [];
// Viernes 18 de diciembre de 2026, 20:30 en Madrid. Las reservas se crean la víspera.
const NOW = new Date("2026-12-18T19:30:00Z");
const BEFORE = new Date("2026-12-17T11:00:00Z");
const DATE = "2026-12-18";

async function tenant() {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `hoy-${suffix}`, name: `Hoy ${suffix}` } });
  tenantIds.push(created.id);
  const venue = await getSystemDb().venue.create({ data: { tenantId: created.id, name: created.name } });
  for (const [name, firstSeating, lastSeating] of [
    ["Comidas", "13:00", "15:30"],
    ["Cenas", "20:30", "23:00"],
  ] as const) {
    const shift = await createShift(created.id, {
      name,
      daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
      firstSeating,
      lastSeating,
      slotIntervalMinutes: 30,
      maxCoversPerSlot: 20,
      maxConcurrentCovers: 60,
      validFrom: null,
      validTo: null,
    });
    if (!shift.ok) throw new Error("turno");
  }
  return { tenantId: created.id, venueId: venue.id };
}

async function book(tenantId: string, date: string, time: string, name: string, partySize = 2) {
  const result = await createReservation(
    tenantId,
    { date, time, partySize, name, phone: `+3462${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`, email: null, comment: null, marketingConsent: false, source: "PHONE" },
    BEFORE,
  );
  if (!result.ok) throw new Error(result.code);
  return result.reservation.id;
}

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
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

describe("PLT-13 · Hoy, reservas", () => {
  test("PLT-13: turnos con sus cubiertos, quién llega en la próxima hora y lo que espera confirmación", async () => {
    const { tenantId } = await tenant();
    await book(tenantId, DATE, "14:00", "Comida Uno", 4);
    await book(tenantId, DATE, "21:00", "Marta G.", 3);
    await book(tenantId, DATE, "22:30", "Más tarde", 2);
    const pending = await book(tenantId, "2026-12-20", "13:30", "Grupo grande", 6);
    await getSystemDb().reservation.update({ where: { id: pending }, data: { status: "PENDING" } });

    const today = await getTodayReservations(tenantId, NOW);
    expect(today).toMatchObject({ date: DATE, today: DATE, hasShifts: true });
    expect(today.shifts.map((s) => [s.name, s.reservations, s.covers])).toEqual([
      ["Comidas", 1, 4],
      ["Cenas", 2, 5],
    ]);
    expect(today.arriving).toEqual([expect.objectContaining({ name: "Marta G.", time: "21:00", partySize: 3, late: false, tables: [] })]);
    expect(today.pending).toEqual({ total: 1, first: [expect.objectContaining({ date: "2026-12-20", time: "13:30", name: "Grupo grande", partySize: 6 })] });
  });

  test("PLT-13: de madrugada sigue el servicio de la víspera; un cierre del día deja los turnos cerrados", async () => {
    const { tenantId, venueId } = await tenant();
    await book(tenantId, DATE, "22:30", "Cena tardía");
    // 01:00 del sábado 19 en Madrid.
    const lateNight = await getTodayReservations(tenantId, new Date("2026-12-19T00:00:00Z"));
    expect(lateNight).toMatchObject({ date: DATE, today: "2026-12-19" });
    expect(lateNight.shifts.find((s) => s.name === "Cenas")).toMatchObject({ reservations: 1 });

    await getSystemDb().closedDate.create({ data: { tenantId, venueId, date: "2026-12-24", shiftId: null } });
    const closed = await getTodayReservations(tenantId, new Date("2026-12-24T10:00:00Z"));
    expect(closed.schedule.closedAllDay).toBe(true);
    expect(closed.shifts.every((s) => s.closed)).toBe(true);
  });

  test("PLT-13: aislamiento, el local B no ve las reservas ni las solicitudes del local A", async () => {
    const a = await tenant();
    const b = await tenant();
    await book(a.tenantId, DATE, "21:00", "Solo de A", 6);
    const pending = await book(a.tenantId, "2026-12-21", "21:00", "Pendiente de A");
    await getSystemDb().reservation.update({ where: { id: pending }, data: { status: "PENDING" } });

    const seenByB = await getTodayReservations(b.tenantId, NOW);
    expect(seenByB.arriving).toEqual([]);
    expect(seenByB.pending).toEqual({ total: 0, first: [] });
    expect(seenByB.shifts.map((s) => s.covers)).toEqual([0, 0]);
  });
});
