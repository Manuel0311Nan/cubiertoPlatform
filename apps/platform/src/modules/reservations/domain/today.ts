import type { ReservationStatus } from "@cubierto/db";
import type { Booking, Closure } from "./availability";
import { shiftRunsOn, type ShiftRules } from "./shifts";
import { addDaysToDate, isoWeekday, timeToMinutes, toLocal } from "./time";

/**
 * PLT-13 · Hoy, la parte de reservas: turnos del día, quién llega pronto y lo que espera
 * confirmación. Funciones puras; la aplicación les pasa las reservas del día de servicio.
 */

/** Hasta esta hora de la madrugada, Hoy sigue enseñando el servicio de la víspera (cenas que no han cerrado). */
export const SERVICE_DAY_ROLLOVER = "06:00";
/** "Llegan pronto": las reservas de la próxima hora… */
export const ARRIVING_WINDOW_MINUTES = 60;
/** …y las que se retrasan hasta media hora y aún no se han sentado. */
export const LATE_WINDOW_MINUTES = 30;

const LIVE: readonly ReservationStatus[] = ["PENDING", "CONFIRMED", "SEATED", "COMPLETED"];
const ARRIVED: readonly ReservationStatus[] = ["SEATED", "COMPLETED"];
const UPCOMING: readonly ReservationStatus[] = ["PENDING", "CONFIRMED"];

/** Día de servicio del local: el de hoy, o el de ayer si aún es de madrugada. */
export function serviceDate(timeZone: string, now: Date): string {
  const local = toLocal(now, timeZone);
  return local.time < SERVICE_DAY_ROLLOVER ? addDaysToDate(local.date, -1) : local.date;
}

export interface TodayShift {
  id: string;
  name: string;
  firstSeating: string;
  lastSeating: string;
  /** Cerrado ese día desde Ajustes → Reservas (cierre del turno). */
  closed: boolean;
}

export interface TodaySchedule {
  /** Cierre del local entero ese día. */
  closedAllDay: boolean;
  /** Turnos que abren ese día por sus reglas, en orden de hora; los cerrados, marcados. */
  shifts: TodayShift[];
}

/** Horario del día: turnos que abren por día de la semana y vigencia, menos los cierres. */
export function scheduleOf(shifts: readonly ShiftRules[], closures: readonly Closure[], date: string): TodaySchedule {
  const weekday = isoWeekday(date);
  const closedAllDay = closures.some((c) => c.shiftId === null);
  const closedShifts = new Set(closures.map((c) => c.shiftId).filter(Boolean));
  return {
    closedAllDay,
    shifts: shifts
      .filter((s) => shiftRunsOn(s, date, weekday))
      .sort((a, b) => timeToMinutes(a.firstSeating) - timeToMinutes(b.firstSeating))
      .map((s) => ({ id: s.id, name: s.name, firstSeating: s.firstSeating, lastSeating: s.lastSeating, closed: closedAllDay || closedShifts.has(s.id) })),
  };
}

export interface TodayBooking extends Booking {
  id: string;
  status: ReservationStatus;
  shiftId: string;
  hasTable: boolean;
}

export interface ShiftSummary {
  shiftId: string;
  name: string;
  firstSeating: string;
  lastSeating: string;
  closed: boolean;
  /** Reservas que siguen en pie y sus personas (como los totales de RES-08). */
  reservations: number;
  covers: number;
  seatedCovers: number;
  /** Reservas por llegar sin mesa asignada. */
  withoutTable: number;
  waitlist: number;
  /** Personas sentadas a la vez en el momento más lleno, frente al aforo del turno (RES-11). */
  peakCovers: number;
  peakAt: Date | null;
  maxConcurrentCovers: number;
}

const endOf = (b: Booking) => b.startsAt.getTime() + b.durationMinutes * 60_000;

/**
 * Momento más lleno de un turno: el máximo de personas a la vez solo cambia cuando empieza una
 * reserva, así que basta mirar esos instantes (como `capacityProblem`).
 */
export function peakOccupancy(bookings: readonly Booking[]): { covers: number; at: Date | null } {
  let best = { covers: 0, at: null as Date | null };
  for (const point of bookings.map((b) => b.startsAt.getTime())) {
    const covers = bookings.filter((b) => b.startsAt.getTime() <= point && point < endOf(b)).reduce((sum, b) => sum + b.partySize, 0);
    if (covers > best.covers) best = { covers, at: new Date(point) };
  }
  return best;
}

/** Una tarjeta por turno del día, aunque no tenga reservas (la pantalla no cambia de forma). */
export function summarizeShifts(schedule: TodaySchedule, shifts: readonly ShiftRules[], bookings: readonly TodayBooking[]): ShiftSummary[] {
  const rules = new Map(shifts.map((s) => [s.id, s]));
  // Los turnos del día y, por si acaso, los de reservas que quedaron fuera (un turno que cambió de días).
  const ids = [...new Set([...schedule.shifts.map((s) => s.id), ...bookings.map((b) => b.shiftId)])];
  return ids.flatMap((id) => {
    const shift = schedule.shifts.find((s) => s.id === id) ?? (rules.get(id) ? { ...rules.get(id)!, closed: false } : null);
    if (!shift) return [];
    const own = bookings.filter((b) => b.shiftId === id);
    const live = own.filter((b) => LIVE.includes(b.status));
    const peak = peakOccupancy(live);
    return [
      {
        shiftId: id,
        name: shift.name,
        firstSeating: shift.firstSeating,
        lastSeating: shift.lastSeating,
        closed: shift.closed,
        reservations: live.length,
        covers: live.reduce((sum, b) => sum + b.partySize, 0),
        seatedCovers: live.filter((b) => ARRIVED.includes(b.status)).reduce((sum, b) => sum + b.partySize, 0),
        withoutTable: live.filter((b) => UPCOMING.includes(b.status) && !b.hasTable).length,
        waitlist: own.filter((b) => b.status === "WAITLIST").length,
        peakCovers: peak.covers,
        peakAt: peak.at,
        maxConcurrentCovers: rules.get(id)?.maxConcurrentCovers ?? 0,
      },
    ];
  });
}

/** Porcentaje de la barra de ocupación (0–100). Sin aforo, 0. */
export function occupancyPercent(peakCovers: number, maxConcurrentCovers: number): number {
  if (maxConcurrentCovers <= 0) return 0;
  return Math.min(100, Math.round((peakCovers / maxConcurrentCovers) * 100));
}

/**
 * "Llegan pronto": reservas por llegar que empiezan en la próxima hora, y las que llevan hasta
 * media hora de retraso sin sentarse. Por hora; las que se retrasan, primero.
 */
export function arrivingSoon<B extends { startsAt: Date; status: ReservationStatus }>(bookings: readonly B[], now: Date): (B & { late: boolean })[] {
  const from = now.getTime() - LATE_WINDOW_MINUTES * 60_000;
  const to = now.getTime() + ARRIVING_WINDOW_MINUTES * 60_000;
  return bookings
    .filter((b) => UPCOMING.includes(b.status) && b.startsAt.getTime() >= from && b.startsAt.getTime() <= to)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((b) => ({ ...b, late: b.startsAt.getTime() < now.getTime() }));
}
