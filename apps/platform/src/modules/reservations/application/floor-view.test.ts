import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createZone, saveZoneLayout } from "@/modules/venue/application/floor";
import { createTable } from "@/modules/venue/application/tables";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { createReservation } from "./create-reservation";
import { getFloorView } from "./floor-view";
import { createShift } from "./settings";
import { assignTable } from "./status";

const tenantIds: string[] = [];
// Jueves 17 de diciembre de 2026 a mediodía en Madrid; las reservas son para el viernes 18.
const now = new Date("2026-12-17T11:00:00Z");
const DATE = "2026-12-18";

async function tenant() {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `fv-${suffix}`, name: `Sala ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().venue.create({ data: { tenantId: created.id, name: created.name } });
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
  const table = await createTable(created.id, { label: "4", zone: null, minSeats: 2, maxSeats: 4 });
  const zone = await createZone(created.id, "Sala");
  if (!table.ok || !zone.ok) throw new Error("mesa");
  await saveZoneLayout(created.id, zone.id, [{ id: table.id, x: 300, y: 200, width: 60, height: 60, rotation: 0, shape: "ROUND" }]);
  return { tenantId: created.id, tableId: table.id, zoneId: zone.id };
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
  await db.table.deleteMany({ where });
  await db.floorZone.deleteMany({ where });
  await db.shift.deleteMany({ where });
  await db.reservationSettings.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("RES-21 · la sala sobre la foto", () => {
  test("RES-21: la mesa con una reserva de 21:00 sale reservada, ocupada y libre según la hora; el turno se elige", async () => {
    const { tenantId, tableId, zoneId } = await tenant();
    const booked = await createReservation(
      tenantId,
      { date: DATE, time: "21:00", partySize: 4, name: "Marta G.", phone: "+34620000001", email: null, comment: null, marketingConsent: false, source: "PHONE" },
      now,
    );
    if (!booked.ok) throw new Error(booked.code);
    await assignTable(tenantId, "user-test", booked.reservation.id, tableId);

    const lunch = await getFloorView(tenantId, { date: DATE }, now);
    expect(lunch.selection).toMatchObject({ shift: { name: "Comidas" }, time: "13:00" });
    expect(lunch.tables).toEqual([expect.objectContaining({ id: tableId, floorZoneId: zoneId, status: { state: "free", booking: null } })]);

    const dinnerShift = lunch.shifts.find((s) => s.name === "Cenas")!.id;
    const early = await getFloorView(tenantId, { date: DATE, shiftId: dinnerShift, time: "20:30" }, now);
    expect(early.tables[0]!.status).toMatchObject({ state: "arriving", booking: { name: "Marta G.", time: "21:00", partySize: 4 } });
    expect(early.shiftBookings.map((b) => b.name)).toEqual(["Marta G."]);

    const late = await getFloorView(tenantId, { date: DATE, shiftId: dinnerShift, time: "22:00" }, now);
    expect(late.tables[0]!.status.state).toBe("occupied");
    expect(late.totals).toMatchObject({ tablesInUse: 1 });
  });

  test("RES-21: aislamiento: el local B no ve las zonas, las mesas ni las reservas del local A", async () => {
    await tenant();
    const b = await tenant();
    const view = await getFloorView(b.tenantId, { date: DATE }, now);
    expect(view.plan.zones.map((z) => z.id)).toEqual([b.zoneId]);
    expect(view.tables.map((t) => t.id)).toEqual([b.tableId]);
    expect(view.shiftBookings).toEqual([]);
  });
});
