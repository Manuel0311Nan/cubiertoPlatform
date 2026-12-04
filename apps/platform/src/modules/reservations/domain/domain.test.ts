import { describe, expect, test } from "vitest";
import { capacityProblem, computeAvailability, findSlot, nearestAvailable, overCapacity, type AvailabilityInput } from "./availability";
import { bookingFormSchema, windowStart } from "./booking";
import { generateReservationCode, hashCancelToken } from "./codes";
import { reservationIcs } from "./ics";
import { DEFAULT_RULES, durationFor, rulesFormSchema, rulesFromForm } from "./settings";
import { shiftFormSchema, slotTimes, type ShiftRules } from "./shifts";
import { isoWeekday, localToUtc, toLocal } from "./time";

const TZ = "Europe/Madrid";

const lunch: ShiftRules = {
  id: "lunch",
  name: "Comidas",
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  firstSeating: "13:00",
  lastSeating: "15:30",
  slotIntervalMinutes: 15,
  maxCoversPerSlot: 10,
  maxConcurrentCovers: 30,
  validFrom: null,
  validTo: null,
  active: true,
};

const dinner: ShiftRules = { ...lunch, id: "dinner", name: "Cenas", firstSeating: "20:30", lastSeating: "22:30", slotIntervalMinutes: 30 };

function input(overrides: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return {
    date: "2026-12-18",
    partySize: 2,
    // 17 de diciembre a mediodía en Madrid
    now: new Date("2026-12-17T11:00:00Z"),
    timeZone: TZ,
    rules: DEFAULT_RULES,
    shifts: [lunch, dinner],
    closures: [],
    bookings: [],
    ...overrides,
  };
}

describe("hora del local", () => {
  test("invierno y verano en Madrid", () => {
    expect(localToUtc("2026-12-18", "13:00", TZ).toISOString()).toBe("2026-12-18T12:00:00.000Z");
    expect(localToUtc("2026-07-18", "13:00", TZ).toISOString()).toBe("2026-07-18T11:00:00.000Z");
    expect(toLocal(new Date("2026-07-18T11:00:00Z"), TZ)).toEqual({ date: "2026-07-18", time: "13:00" });
  });

  test("cambio de hora de octubre: 02:30 existe dos veces y se toma la primera", () => {
    expect(localToUtc("2026-10-25", "02:30", TZ).toISOString()).toBe("2026-10-25T00:30:00.000Z");
    expect(localToUtc("2026-10-25", "13:00", TZ).toISOString()).toBe("2026-10-25T12:00:00.000Z");
  });

  test("cambio de hora de marzo: 02:30 no existe y pasa a las 03:30", () => {
    expect(localToUtc("2027-03-28", "02:30", TZ).toISOString()).toBe("2027-03-28T01:30:00.000Z");
    expect(localToUtc("2027-03-28", "13:00", TZ).toISOString()).toBe("2027-03-28T11:00:00.000Z");
  });

  test("día de la semana ISO", () => {
    expect(isoWeekday("2026-10-25")).toBe(7);
    expect(isoWeekday("2026-12-14")).toBe(1);
  });
});

describe("RES-11 · turnos y reglas", () => {
  test("RES-11: huecos de un turno de 13:00 a 15:30 cada 15 minutos", () => {
    expect(slotTimes(lunch)).toHaveLength(11);
    expect(slotTimes({ ...lunch, slotIntervalMinutes: 30 })).toEqual(["13:00", "13:30", "14:00", "14:30", "15:00", "15:30"]);
  });

  test("RES-11: la duración depende del tamaño del grupo", () => {
    expect(durationFor(2, DEFAULT_RULES.durationByPartySize)).toBe(90);
    expect(durationFor(5, DEFAULT_RULES.durationByPartySize)).toBe(120);
    expect(durationFor(12, DEFAULT_RULES.durationByPartySize)).toBe(150);
  });

  test("RES-11: un turno no puede acabar antes de empezar ni con aforo menor que el hueco", () => {
    const base = { name: "Cenas", daysOfWeek: ["5", "6"], firstSeating: "20:30", lastSeating: "22:30", slotIntervalMinutes: "30", maxCoversPerSlot: "12", maxConcurrentCovers: "40", validFrom: "", validTo: "" };
    expect(shiftFormSchema.safeParse(base).success).toBe(true);
    expect(shiftFormSchema.safeParse({ ...base, lastSeating: "19:00" }).success).toBe(false);
    expect(shiftFormSchema.safeParse({ ...base, maxConcurrentCovers: "8" }).success).toBe(false);
    expect(shiftFormSchema.safeParse({ ...base, slotIntervalMinutes: "20" }).success).toBe(false);
    expect(shiftFormSchema.safeParse({ ...base, daysOfWeek: [] }).success).toBe(false);
  });

  test("RES-11: las reglas del formulario se guardan en minutos y en tres tramos", () => {
    const parsed = rulesFormSchema.parse({
      autoConfirm: "off",
      minAdvanceHours: "1,5".replace(",", "."),
      maxAdvanceDays: "30",
      maxOnlinePartySize: "8",
      smallUpTo: "2",
      smallMinutes: "90",
      mediumUpTo: "6",
      mediumMinutes: "120",
      largeMinutes: "150",
      cancellationCutoffHours: "2",
      policyText: "",
    });
    const rules = rulesFromForm(parsed);
    expect(rules).toMatchObject({ autoConfirm: false, minAdvanceMinutes: 90, cancellationCutoffMinutes: 120, policyText: null });
    expect(rules.durationByPartySize.at(-1)).toEqual({ upTo: 99, minutes: 150 });
  });

  test("RES-11: reservas que quedan por encima tras bajar la capacidad", () => {
    const at = new Date("2026-12-18T12:00:00Z");
    const bookings = [
      { startsAt: at, durationMinutes: 90, partySize: 4, createdAt: new Date(1), code: "A" },
      { startsAt: at, durationMinutes: 90, partySize: 4, createdAt: new Date(2), code: "B" },
    ];
    expect(overCapacity({ maxCoversPerSlot: 6, maxConcurrentCovers: 30 }, bookings).map((b) => b.code)).toEqual(["B"]);
    expect(overCapacity({ maxCoversPerSlot: 10, maxConcurrentCovers: 30 }, bookings)).toEqual([]);
  });
});

describe("RES-01 · disponibilidad", () => {
  test("RES-01: un turno de 13:00 a 15:30 con huecos de 15 min ofrece 11 horas", () => {
    const result = computeAvailability(input({ shifts: [lunch] }));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.shifts[0]!.slots.map((s) => s.time)).toEqual(slotTimes(lunch));
    expect(result.shifts[0]!.slots.every((s) => s.available)).toBe(true);
  });

  test("RES-01: un cierre del local elimina el día; un cierre de turno, solo ese turno", () => {
    expect(computeAvailability(input({ closures: [{ shiftId: null }] })).status).toBe("closed");
    const result = computeAvailability(input({ closures: [{ shiftId: "lunch" }] }));
    expect(result.status === "ok" && result.shifts.map((s) => s.shiftId)).toEqual(["dinner"]);
  });

  test("RES-01: el domingo 25 de octubre de 2026 (cambio de hora) calcula bien los huecos", () => {
    const result = computeAvailability(input({ date: "2026-10-25", now: new Date("2026-10-20T10:00:00Z"), shifts: [lunch] }));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const slots = result.shifts[0]!.slots;
    expect(slots).toHaveLength(11);
    // Ya en horario de invierno: 13:00 en Madrid son las 12:00 UTC.
    expect(slots[0]!.startsAt.toISOString()).toBe("2026-10-25T12:00:00.000Z");
    expect(slots.at(-1)!.startsAt.toISOString()).toBe("2026-10-25T14:30:00.000Z");
  });

  test("RES-01: respeta la antelación mínima y la máxima", () => {
    // Hoy a las 13:20 en Madrid, con 60 minutos de antelación: la primera hora es las 14:30.
    const today = computeAvailability(input({ date: "2026-12-17", now: new Date("2026-12-17T12:20:00Z"), shifts: [lunch] }));
    expect(today.status === "ok" && today.shifts[0]!.slots[0]!.time).toBe("14:30");
    expect(computeAvailability(input({ date: "2027-03-01" })).status).toBe("too_far");
    expect(computeAvailability(input({ date: "2026-12-16" })).status).toBe("past");
  });

  test("RES-01: turno fuera de sus fechas o pausado no sale", () => {
    expect(computeAvailability(input({ shifts: [{ ...lunch, validFrom: "2027-01-01" }] })).status).toBe("closed");
    expect(computeAvailability(input({ shifts: [{ ...lunch, active: false }] })).status).toBe("closed");
    expect(computeAvailability(input({ shifts: [{ ...lunch, daysOfWeek: [1] }] })).status).toBe("closed");
  });

  test("RES-01: grupo mayor que el máximo online → llámanos", () => {
    expect(computeAvailability(input({ partySize: 9 }))).toEqual({ status: "large_group", maxOnlinePartySize: 8 });
    expect(computeAvailability(input({ partySize: 9, ignoreOnlineLimits: true })).status).toBe("ok");
  });

  test("RES-01: las horas completas salen como no disponibles y se proponen las cercanas", () => {
    const at = localToUtc("2026-12-18", "14:00", TZ);
    const result = computeAvailability(input({ shifts: [lunch], bookings: [{ startsAt: at, durationMinutes: 90, partySize: 10 }] }));
    expect(findSlot(result, "14:00")?.available).toBe(false);
    expect(findSlot(result, "14:15")?.available).toBe(true);
    expect(nearestAvailable(result, at, 2).map((s) => s.time)).toEqual(["13:45", "14:15"]);
  });
});

describe("RES-12 · capacidad", () => {
  const shift = { maxCoversPerSlot: 6, maxConcurrentCovers: 10 };
  const at = (time: string) => localToUtc("2026-12-18", time, TZ);

  test("RES-12: no más cubiertos de los que pueden empezar en un hueco", () => {
    const bookings = [{ startsAt: at("13:00"), durationMinutes: 90, partySize: 4 }];
    expect(capacityProblem(shift, bookings, at("13:00"), 90, 2)).toBeNull();
    expect(capacityProblem(shift, bookings, at("13:00"), 90, 3)).toBe("SLOT_LIMIT");
  });

  test("RES-12: el aforo se mira en todo el intervalo, también con reservas que empiezan después", () => {
    const bookings = [
      { startsAt: at("13:00"), durationMinutes: 90, partySize: 4 },
      { startsAt: at("14:00"), durationMinutes: 90, partySize: 4 },
    ];
    // 13:30 + 90 min se cruza con las dos: 4 + 4 + 3 > 10
    expect(capacityProblem(shift, bookings, at("13:30"), 90, 3)).toBe("CONCURRENT_LIMIT");
    expect(capacityProblem(shift, bookings, at("13:30"), 90, 2)).toBeNull();
    // A las 14:30 la de las 13:00 ya se ha ido
    expect(capacityProblem(shift, bookings, at("14:30"), 90, 6)).toBeNull();
  });
});

describe("RES-02 · formulario y extras", () => {
  const valid = { date: "2026-12-18", time: "14:00", partySize: "4", name: "Carmen Sanz", phone: "612 345 678", email: "C.Sanz@correo.es", comment: "", privacy: "on", marketing: undefined, website: "" };

  test("RES-02: teléfono a E.164 con +34 por defecto y privacidad obligatoria", () => {
    const parsed = bookingFormSchema.parse(valid);
    expect(parsed).toMatchObject({ phone: "+34612345678", email: "c.sanz@correo.es", partySize: 4, comment: null, marketing: false });
    expect(bookingFormSchema.safeParse({ ...valid, privacy: undefined }).success).toBe(false);
    expect(bookingFormSchema.safeParse({ ...valid, phone: "123" }).success).toBe(false);
    expect(bookingFormSchema.safeParse({ ...valid, comment: "x".repeat(501) }).success).toBe(false);
  });

  test("RES-02: código de 6 caracteres sin letras que se confunden", () => {
    for (let i = 0; i < 50; i++) expect(generateReservationCode()).toMatch(/^[A-HJKMNP-RT-Z2-46-9]{6}$/);
    expect(hashCancelToken("abc")).toHaveLength(64);
  });

  test("RES-02: archivo de calendario con hora UTC y texto escapado", () => {
    const ics = reservationIcs({
      uid: "K7M2QX@cubierto",
      title: "Reserva en Casa Brezo, 4 personas",
      description: "Código K7M2QX",
      location: "Calle Mayor 12; Alcalá",
      startsAt: new Date("2026-12-18T13:00:00Z"),
      durationMinutes: 120,
      now: new Date("2026-12-17T10:00:00Z"),
    });
    expect(ics).toContain("DTSTART:20261218T130000Z\r\n");
    expect(ics).toContain("DTEND:20261218T150000Z\r\n");
    expect(ics).toContain("SUMMARY:Reserva en Casa Brezo\\, 4 personas");
    expect(ics).toContain("LOCATION:Calle Mayor 12\; Alcalá");
  });

  test("RES-14: ventanas fijas del límite de peticiones", () => {
    expect(windowStart(new Date("2026-12-18T13:00:42Z"), 60).toISOString()).toBe("2026-12-18T13:00:00.000Z");
    expect(windowStart(new Date("2026-12-18T13:59:59Z"), 3600).toISOString()).toBe("2026-12-18T13:00:00.000Z");
  });
});
