import { describe, expect, test } from "vitest";
import { customerQuery } from "./customers";
import { groupByShift, shiftTotals, type DayReservation } from "./day-view";
import { manualBookingSchema, shiftForWalkIn } from "./staff";
import { canTransition, counterChange, noticeFor, staffActionsFor } from "./status";
import type { ShiftRules } from "./shifts";

function reservation(overrides: Partial<DayReservation>): DayReservation {
  return {
    id: "r",
    code: "AAAAAA",
    time: "14:00",
    startsAt: new Date("2026-12-18T13:00:00Z"),
    partySize: 2,
    status: "CONFIRMED",
    source: "WEB",
    shiftId: "lunch",
    shiftName: "Comidas",
    shiftPosition: 0,
    customerId: "c",
    name: "Carmen",
    phone: "+34612345678",
    email: null,
    visitCount: 0,
    noShowCount: 0,
    dietaryNotes: null,
    customerComment: null,
    staffNotes: null,
    tables: [],
    ...overrides,
  };
}

const shift = (overrides: Partial<ShiftRules>): ShiftRules => ({
  id: "lunch",
  name: "Comidas",
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  firstSeating: "13:00",
  lastSeating: "15:30",
  slotIntervalMinutes: 15,
  maxCoversPerSlot: 8,
  maxConcurrentCovers: 40,
  validFrom: null,
  validTo: null,
  active: true,
  ...overrides,
});

describe("RES-08 · estados y acciones de la sala", () => {
  test("RES-08: las transiciones de 03-reservas §5 y nada más", () => {
    expect(canTransition("PENDING", "CONFIRMED")).toBe(true);
    expect(canTransition("CONFIRMED", "SEATED")).toBe(true);
    expect(canTransition("SEATED", "COMPLETED")).toBe(true);
    expect(canTransition("WAITLIST", "CONFIRMED")).toBe(true);
    expect(canTransition("PENDING", "SEATED")).toBe(false);
    expect(canTransition("COMPLETED", "SEATED")).toBe(false);
    expect(canTransition("SEATED", "NO_SHOW")).toBe(false);
    expect(canTransition("NO_SHOW", "CONFIRMED")).toBe(false);
  });

  test("RES-08: acciones de un toque según el estado", () => {
    expect(staffActionsFor("PENDING")).toEqual(["confirm", "cancel"]);
    expect(staffActionsFor("CONFIRMED")).toEqual(["seat", "noShow", "cancel"]);
    expect(staffActionsFor("SEATED")).toEqual(["complete"]);
    expect(staffActionsFor("COMPLETED")).toEqual([]);
    expect(staffActionsFor("WAITLIST")).toEqual([]);
  });

  test("RES-03: aviso al comensal solo al confirmar, rechazar o cancelar", () => {
    expect(noticeFor("PENDING", "CONFIRMED")).toBe("confirmed");
    expect(noticeFor("WAITLIST", "CONFIRMED")).toBe("confirmed");
    expect(noticeFor("PENDING", "CANCELLED_BY_VENUE")).toBe("rejected");
    expect(noticeFor("CONFIRMED", "CANCELLED_BY_VENUE")).toBe("cancelled");
    expect(noticeFor("WAITLIST", "CANCELLED_BY_VENUE")).toBeNull();
    expect(noticeFor("CONFIRMED", "SEATED")).toBeNull();
  });

  test("RES-13: sentar suma una visita y no presentado suma un no-show", () => {
    expect(counterChange("SEATED")).toEqual({ visitCount: { increment: 1 } });
    expect(counterChange("NO_SHOW")).toEqual({ noShowCount: { increment: 1 } });
    expect(counterChange("COMPLETED")).toEqual({});
  });

  test("RES-08: totales por turno: reservas, cubiertos y cubiertos sentados", () => {
    const totals = shiftTotals([
      reservation({ status: "CONFIRMED", partySize: 4 }),
      reservation({ status: "SEATED", partySize: 2 }),
      reservation({ status: "COMPLETED", partySize: 3 }),
      reservation({ status: "PENDING", partySize: 2 }),
      reservation({ status: "NO_SHOW", partySize: 6 }),
      reservation({ status: "CANCELLED_BY_CUSTOMER", partySize: 5 }),
    ]);
    expect(totals).toEqual({ reservations: 4, covers: 11, seatedCovers: 5 });
  });

  test("RES-08: agrupa por turno en su orden, por hora, y deja fuera la lista de espera", () => {
    const groups = groupByShift([
      reservation({ id: "c1", shiftId: "dinner", shiftName: "Cenas", shiftPosition: 1, startsAt: new Date("2026-12-18T20:00:00Z") }),
      reservation({ id: "l2", startsAt: new Date("2026-12-18T13:30:00Z") }),
      reservation({ id: "l1", startsAt: new Date("2026-12-18T13:00:00Z") }),
      reservation({ id: "w", status: "WAITLIST" }),
    ]);
    expect(groups.map((g) => g.name)).toEqual(["Comidas", "Cenas"]);
    expect(groups[0]!.reservations.map((r) => r.id)).toEqual(["l1", "l2"]);
  });
});

describe("RES-09 · reserva manual y walk-in", () => {
  const base = { date: "2026-12-18", time: "14:00", partySize: "4", name: "Carmen", phone: "612 345 678", email: "", source: "PHONE", notes: "" };

  test("RES-09: email opcional, origen teléfono o WhatsApp", () => {
    const parsed = manualBookingSchema.parse(base);
    expect(parsed.email).toBeNull();
    expect(parsed.phone).toBe("+34612345678");
    expect(parsed.force).toBe(false);
    expect(manualBookingSchema.safeParse({ ...base, source: "WEB" }).success).toBe(false);
    expect(manualBookingSchema.parse({ ...base, source: "WHATSAPP", force: "1" }).force).toBe(true);
  });

  test("RES-09: el walk-in va al turno que está abierto a esa hora o al más cercano", () => {
    const lunch = shift({});
    const dinner = shift({ id: "dinner", name: "Cenas", firstSeating: "20:00", lastSeating: "22:30" });
    expect(shiftForWalkIn([lunch, dinner], "2026-12-18", "16:30", 90)?.id).toBe("lunch");
    expect(shiftForWalkIn([lunch, dinner], "2026-12-18", "19:30", 90)?.id).toBe("dinner");
    // El viernes 18 no abre ninguno: el primero activo.
    const closed = shift({ daysOfWeek: [1] });
    expect(shiftForWalkIn([closed], "2026-12-18", "14:00", 90)?.id).toBe("lunch");
    expect(shiftForWalkIn([], "2026-12-18", "14:00", 90)).toBeNull();
  });
});

describe("RES-13 · búsqueda de clientes", () => {
  test("RES-13: busca por texto y, si hay cifras, por teléfono", () => {
    expect(customerQuery("a")).toBeNull();
    expect(customerQuery("Carmen")).toEqual({ text: "Carmen", digits: null });
    expect(customerQuery("612 34")).toEqual({ text: "612 34", digits: "61234" });
  });
});
