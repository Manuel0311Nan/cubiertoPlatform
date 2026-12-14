import { describe, expect, test } from "vitest";
import type { ShiftRules } from "./shifts";
import { arrivingSoon, occupancyPercent, peakOccupancy, scheduleOf, serviceDate, summarizeShifts, type TodayBooking } from "./today";

const shift = (over: Partial<ShiftRules>): ShiftRules => ({
  id: "lunch",
  name: "Comidas",
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  firstSeating: "13:00",
  lastSeating: "15:30",
  slotIntervalMinutes: 30,
  maxCoversPerSlot: 20,
  maxConcurrentCovers: 40,
  validFrom: null,
  validTo: null,
  active: true,
  ...over,
});

const lunch = shift({});
const dinner = shift({ id: "dinner", name: "Cenas", daysOfWeek: [4, 5, 6], firstSeating: "20:30", lastSeating: "22:30" });

const booking = (over: Partial<TodayBooking>): TodayBooking => ({
  id: "r",
  startsAt: new Date("2026-12-18T12:00:00Z"),
  durationMinutes: 90,
  partySize: 2,
  status: "CONFIRMED",
  shiftId: "lunch",
  hasTable: true,
  ...over,
});

describe("PLT-13 · Hoy, reservas (dominio)", () => {
  test("PLT-13: de madrugada el día de servicio sigue siendo el de ayer; desde las 6:00, el de hoy", () => {
    // 01:30 del sábado 19 en Madrid (00:30 UTC): siguen las cenas del viernes 18.
    expect(serviceDate("Europe/Madrid", new Date("2026-12-19T00:30:00Z"))).toBe("2026-12-18");
    expect(serviceDate("Europe/Madrid", new Date("2026-12-19T05:00:00Z"))).toBe("2026-12-19");
  });

  test("PLT-13: el horario del día solo trae los turnos que abren ese día y marca los cerrados", () => {
    // Miércoles 16: sin cenas (jueves a sábado).
    expect(scheduleOf([dinner, lunch], [], "2026-12-16").shifts.map((s) => s.name)).toEqual(["Comidas"]);
    // Viernes 18 con las cenas cerradas: salen las dos, en orden de hora, y las cenas cerradas.
    const friday = scheduleOf([dinner, lunch], [{ shiftId: "dinner" }], "2026-12-18");
    expect(friday.closedAllDay).toBe(false);
    expect(friday.shifts.map((s) => [s.name, s.closed])).toEqual([
      ["Comidas", false],
      ["Cenas", true],
    ]);
    expect(scheduleOf([lunch], [{ shiftId: null }], "2026-12-18")).toMatchObject({ closedAllDay: true, shifts: [{ closed: true }] });
  });

  test("PLT-13: la hora punta suma solo a quien coincide sentado a la vez", () => {
    const at = (h: string) => new Date(`2026-12-18T${h}:00Z`);
    const peak = peakOccupancy([
      { startsAt: at("12:00"), durationMinutes: 60, partySize: 4 },
      { startsAt: at("12:30"), durationMinutes: 60, partySize: 2 },
      // Empieza cuando acaba la primera: no coincide con ella.
      { startsAt: at("13:00"), durationMinutes: 60, partySize: 3 },
    ]);
    expect(peak).toEqual({ covers: 6, at: at("12:30") });
    expect(peakOccupancy([])).toEqual({ covers: 0, at: null });
    expect(occupancyPercent(30, 40)).toBe(75);
    expect(occupancyPercent(50, 40)).toBe(100);
    expect(occupancyPercent(5, 0)).toBe(0);
  });

  test("PLT-13: cada turno cuenta reservas en pie, cubiertos, llegados, sin mesa y lista de espera", () => {
    const schedule = scheduleOf([lunch, dinner], [], "2026-12-18");
    const summary = summarizeShifts(
      schedule,
      [lunch, dinner],
      [
        booking({ id: "a", partySize: 4, status: "SEATED" }),
        booking({ id: "b", partySize: 2, hasTable: false }),
        booking({ id: "c", partySize: 3, status: "PENDING", hasTable: false }),
        booking({ id: "d", partySize: 6, status: "CANCELLED_BY_CUSTOMER" }),
        booking({ id: "e", partySize: 2, status: "WAITLIST", hasTable: false }),
        booking({ id: "f", partySize: 5, status: "NO_SHOW" }),
      ],
    );
    expect(summary).toEqual([
      expect.objectContaining({ name: "Comidas", reservations: 3, covers: 9, seatedCovers: 4, withoutTable: 2, waitlist: 1, peakCovers: 9, maxConcurrentCovers: 40 }),
      // El turno sin reservas sale igual, a cero: la pantalla no cambia de forma.
      expect.objectContaining({ name: "Cenas", reservations: 0, covers: 0, peakCovers: 0, peakAt: null }),
    ]);
  });

  test("PLT-13: llegan pronto las de la próxima hora y las que llevan hasta media hora de retraso, sin las sentadas", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const at = (iso: string) => new Date(`2026-12-18T${iso}:00Z`);
    const list = arrivingSoon(
      [
        booking({ id: "late", startsAt: at("11:45") }),
        booking({ id: "tooLate", startsAt: at("11:20") }),
        booking({ id: "soon", startsAt: at("12:30"), status: "PENDING" }),
        booking({ id: "edge", startsAt: at("13:00") }),
        booking({ id: "later", startsAt: at("13:15") }),
        booking({ id: "seated", startsAt: at("12:00"), status: "SEATED" }),
        booking({ id: "cancelled", startsAt: at("12:15"), status: "CANCELLED_BY_VENUE" }),
      ],
      now,
    );
    expect(list.map((b) => [b.id, b.late])).toEqual([
      ["late", true],
      ["soon", false],
      ["edge", false],
    ]);
  });
});
