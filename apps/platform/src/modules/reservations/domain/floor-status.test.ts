import { describe, expect, test } from "vitest";
import { floorTotals, pickShiftAndTime, tableStatus, type TableBooking } from "./floor-status";
import type { ShiftRules } from "./shifts";

// Madrid en diciembre: UTC+1. 21:00 local = 20:00 UTC.
const at = (time: string) => new Date(`2026-12-18T${time}:00+01:00`);
const now = at("12:00");

const dinner = (overrides: Partial<TableBooking> = {}): TableBooking => ({
  id: "r1",
  startsAt: at("21:00"),
  durationMinutes: 120,
  status: "CONFIRMED",
  partySize: 4,
  shiftId: "cenas",
  tableIds: ["m4"],
  ...overrides,
});

const shift = (id: string, firstSeating: string, lastSeating: string): ShiftRules => ({
  id,
  name: id,
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  firstSeating,
  lastSeating,
  slotIntervalMinutes: 30,
  maxCoversPerSlot: 20,
  maxConcurrentCovers: 60,
  validFrom: null,
  validTo: null,
  active: true,
});

describe("RES-21 · estado de las mesas en la foto", () => {
  test("RES-21: reserva de 21:00 (120 min) en la mesa 4: reservada, llega pronto, ocupada y libre", () => {
    const bookings = [dinner()];
    expect(tableStatus("m4", bookings, at("19:30"), "cenas", now).state).toBe("later");
    expect(tableStatus("m4", bookings, at("20:30"), "cenas", now).state).toBe("arriving");
    expect(tableStatus("m4", bookings, at("21:30"), "cenas", now).state).toBe("occupied");
    expect(tableStatus("m4", bookings, at("23:00"), "cenas", now).state).toBe("free");
    expect(tableStatus("m5", bookings, at("21:30"), "cenas", now).state).toBe("free");
    expect(tableStatus("m4", bookings, at("14:00"), "comidas", now).state).toBe("free");
  });

  test("RES-21: una sentada ocupa la mesa mientras no se completa; completadas y no presentadas no cuentan", () => {
    const seated = dinner({ status: "SEATED", startsAt: at("13:00"), shiftId: "comidas" });
    expect(tableStatus("m4", [seated], at("15:30"), "comidas", at("15:30")).state).toBe("occupied");
    // Mirando la cena desde las 15:30, la comida ya habrá acabado.
    expect(tableStatus("m4", [seated], at("21:00"), "cenas", at("15:30")).state).toBe("free");
    expect(tableStatus("m4", [dinner({ status: "COMPLETED" })], at("21:30"), "cenas", now).state).toBe("free");
    expect(tableStatus("m4", [dinner({ status: "NO_SHOW" })], at("21:30"), "cenas", now).state).toBe("free");
  });

  test("RES-21: totales del turno a una hora", () => {
    const bookings = [dinner(), dinner({ id: "r2", status: "SEATED", startsAt: at("20:30"), tableIds: ["m1"], partySize: 2 })];
    const statuses = ["m1", "m4", "m9"].map((id) => tableStatus(id, bookings, at("20:30"), "cenas", at("20:30")));
    expect(floorTotals(statuses, bookings, at("20:30"))).toEqual({ tablesInUse: 1, seatedCovers: 2, arrivingSoon: 1 });
  });

  test("RES-21: por defecto, el turno en marcha y la hora de ahora redondeada a su hueco", () => {
    const shifts = [shift("comidas", "13:00", "15:30"), shift("cenas", "20:30", "23:00")];
    expect(pickShiftAndTime(shifts, {}, "14:10")).toMatchObject({ shift: { id: "comidas" }, time: "14:00" });
    expect(pickShiftAndTime(shifts, {}, "18:00")).toMatchObject({ shift: { id: "cenas" }, time: "20:30" });
    expect(pickShiftAndTime(shifts, {}, "23:59")).toMatchObject({ shift: { id: "cenas" }, time: "23:00" });
    expect(pickShiftAndTime(shifts, {}, null)).toMatchObject({ shift: { id: "comidas" }, time: "13:00" });
    expect(pickShiftAndTime(shifts, { shiftId: "cenas", time: "21:30" }, "14:00")).toMatchObject({ shift: { id: "cenas" }, time: "21:30" });
    expect(pickShiftAndTime(shifts, { shiftId: "cenas", time: "21:10" }, null)).toMatchObject({ time: "20:30" });
    expect(pickShiftAndTime([], {}, "14:00")).toBeNull();
  });
});
