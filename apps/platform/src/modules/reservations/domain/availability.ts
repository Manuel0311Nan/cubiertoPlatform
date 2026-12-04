import { durationFor, type ReservationRules } from "./settings";
import { shiftRunsOn, slotTimes, type ShiftRules } from "./shifts";
import { addDaysToDate, isoWeekday, localToUtc, localToday } from "./time";

/**
 * RES-01 y RES-12: disponibilidad por plazas (03-reservas §3). Funciones puras: la aplicación les
 * pasa las reservas que cuentan (PENDING, CONFIRMED, SEATED) y las vuelve a llamar dentro de la
 * transacción con el cerrojo del día antes de guardar.
 */

/** Estados que ocupan capacidad (03-reservas §5). */
export const CAPACITY_STATUSES = ["PENDING", "CONFIRMED", "SEATED"] as const;

export interface Booking {
  startsAt: Date;
  durationMinutes: number;
  partySize: number;
}

export interface Closure {
  /** null = el local entero ese día */
  shiftId: string | null;
}

export interface Slot {
  /** "13:30", hora del local */
  time: string;
  startsAt: Date;
  available: boolean;
}

export interface ShiftAvailability {
  shiftId: string;
  name: string;
  slots: Slot[];
}

export type AvailabilityResult =
  | { status: "ok"; durationMinutes: number; shifts: ShiftAvailability[] }
  /** Grupo mayor que `maxOnlinePartySize`: "llámanos" */
  | { status: "large_group"; maxOnlinePartySize: number }
  | { status: "past" | "too_far" | "closed" };

export interface AvailabilityInput {
  date: string;
  partySize: number;
  now: Date;
  timeZone: string;
  rules: ReservationRules;
  shifts: readonly ShiftRules[];
  closures: readonly Closure[];
  bookings: readonly Booking[];
  /** Para el personal (RES-09): sin el tope de grupo online ni la antelación mínima. */
  ignoreOnlineLimits?: boolean;
}

export type CapacityProblem = "SLOT_LIMIT" | "CONCURRENT_LIMIT";

const end = (b: Booking) => b.startsAt.getTime() + b.durationMinutes * 60_000;

/**
 * ¿Caben `partySize` personas que empiezan en `startsAt` y se quedan `durationMinutes`?
 * 1. Los cubiertos que empiezan en ese hueco no superan `maxCoversPerSlot`.
 * 2. En todo el intervalo, los sentados no superan `maxConcurrentCovers`. El máximo de sentados
 *    solo puede cambiar cuando empieza una reserva, así que basta mirar esos instantes.
 */
export function capacityProblem(
  shift: Pick<ShiftRules, "maxCoversPerSlot" | "maxConcurrentCovers">,
  bookings: readonly Booking[],
  startsAt: Date,
  durationMinutes: number,
  partySize: number,
): CapacityProblem | null {
  const start = startsAt.getTime();
  const finish = start + durationMinutes * 60_000;

  const startingTogether = bookings.filter((b) => b.startsAt.getTime() === start).reduce((sum, b) => sum + b.partySize, 0);
  if (startingTogether + partySize > shift.maxCoversPerSlot) return "SLOT_LIMIT";

  const points = [start, ...bookings.map((b) => b.startsAt.getTime()).filter((t) => t > start && t < finish)];
  for (const point of points) {
    const seated = bookings.filter((b) => b.startsAt.getTime() <= point && point < end(b)).reduce((sum, b) => sum + b.partySize, 0);
    if (seated + partySize > shift.maxConcurrentCovers) return "CONCURRENT_LIMIT";
  }
  return null;
}

/** RES-01: huecos de un día para un grupo, por turno. Las horas que ya no cumplen la antelación no salen. */
export function computeAvailability(input: AvailabilityInput): AvailabilityResult {
  const { date, partySize, now, timeZone, rules } = input;
  if (!input.ignoreOnlineLimits && partySize > rules.maxOnlinePartySize) {
    return { status: "large_group", maxOnlinePartySize: rules.maxOnlinePartySize };
  }
  const today = localToday(timeZone, now);
  if (date < today) return { status: "past" };
  if (!input.ignoreOnlineLimits && date > addDaysToDate(today, rules.maxAdvanceDays)) return { status: "too_far" };
  if (input.closures.some((c) => c.shiftId === null)) return { status: "closed" };

  const closedShifts = new Set(input.closures.map((c) => c.shiftId));
  const weekday = isoWeekday(date);
  const earliest = now.getTime() + (input.ignoreOnlineLimits ? 0 : rules.minAdvanceMinutes) * 60_000;
  const durationMinutes = durationFor(partySize, rules.durationByPartySize);

  const shifts: ShiftAvailability[] = [];
  for (const shift of input.shifts) {
    if (closedShifts.has(shift.id) || !shiftRunsOn(shift, date, weekday)) continue;
    const slots: Slot[] = [];
    for (const time of slotTimes(shift)) {
      const startsAt = localToUtc(date, time, timeZone);
      if (startsAt.getTime() < earliest) continue;
      const available = capacityProblem(shift, input.bookings, startsAt, durationMinutes, partySize) === null;
      slots.push({ time, startsAt, available });
    }
    if (slots.length) shifts.push({ shiftId: shift.id, name: shift.name, slots });
  }
  if (shifts.length === 0) return { status: "closed" };
  return { status: "ok", durationMinutes, shifts };
}

/** El hueco de un turno a una hora concreta, si existe ese día. */
export function findSlot(result: AvailabilityResult, time: string): (Slot & { shiftId: string }) | null {
  if (result.status !== "ok") return null;
  for (const shift of result.shifts) {
    const slot = shift.slots.find((s) => s.time === time);
    if (slot) return { ...slot, shiftId: shift.shiftId };
  }
  return null;
}

/** RES-02: huecos libres más cercanos a una hora ("Esa hora acaba de completarse"). */
export function nearestAvailable(result: AvailabilityResult, around: Date, limit = 4): Slot[] {
  if (result.status !== "ok") return [];
  return result.shifts
    .flatMap((s) => s.slots)
    .filter((s) => s.available)
    .sort((a, b) => Math.abs(a.startsAt.getTime() - around.getTime()) - Math.abs(b.startsAt.getTime() - around.getTime()))
    .slice(0, limit)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/**
 * RES-11: reservas que quedan por encima de los límites de un turno tras cambiarlos. Se recorre cada
 * reserva en orden de llegada y se señala la que ya no habría cabido.
 */
export function overCapacity<T extends Booking & { createdAt: Date }>(
  shift: Pick<ShiftRules, "maxCoversPerSlot" | "maxConcurrentCovers">,
  bookings: readonly T[],
): T[] {
  const accepted: T[] = [];
  const over: T[] = [];
  for (const booking of [...bookings].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (capacityProblem(shift, accepted, booking.startsAt, booking.durationMinutes, booking.partySize)) over.push(booking);
    accepted.push(booking);
  }
  return over.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}
