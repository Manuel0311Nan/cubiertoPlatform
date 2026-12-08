import type { ReservationStatus } from "@cubierto/db";
import { shiftRunsOn, slotTimes, type ShiftRules } from "./shifts";
import { isoWeekday, isLocalTime, timeToMinutes } from "./time";

/**
 * RES-21 (y RES-15) · estado de cada mesa a una hora, con las reservas que la tienen asignada.
 * Funciones puras: la página elige día, turno y hora y pinta el resultado sobre la foto.
 */

export type TableState = "occupied" | "arriving" | "later" | "free";

export interface TableBooking {
  id: string;
  startsAt: Date;
  durationMinutes: number;
  status: ReservationStatus;
  partySize: number;
  shiftId: string;
  tableIds: readonly string[];
}

/** "Llega pronto": empieza dentro de esta ventana. */
export const ARRIVING_MS = 60 * 60_000;

const UPCOMING: readonly ReservationStatus[] = ["PENDING", "CONFIRMED"];

const endOf = (b: Pick<TableBooking, "startsAt" | "durationMinutes">) => b.startsAt.getTime() + b.durationMinutes * 60_000;

export interface TableStatus<B extends TableBooking = TableBooking> {
  state: TableState;
  /** La que la ocupa a esa hora (ocupada) o la próxima del turno (llega pronto, reservada). */
  booking: B | null;
}

/**
 * - Ocupada: una reserva SEATED desde su hora y mientras no se complete (si se mira el futuro, hasta su
 *   hora de fin), o PENDING/CONFIRMED cuyo intervalo [inicio, inicio + duración) contiene la hora.
 * - Llega pronto: la próxima PENDING/CONFIRMED empieza en los 60 minutos siguientes.
 * - Reservada: tiene otra más tarde en el mismo turno.
 * - Libre: nada de lo anterior. Completadas, canceladas y no presentadas no cuentan.
 */
export function tableStatus<B extends TableBooking>(tableId: string, bookings: readonly B[], at: Date, shiftId: string | null, now: Date): TableStatus<B> {
  const mine = bookings.filter((b) => b.tableIds.includes(tableId)).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const time = at.getTime();

  const occupying = mine.find((b) => {
    const start = b.startsAt.getTime();
    if (b.status === "SEATED") return start <= time + ARRIVING_MS && time < Math.max(endOf(b), now.getTime() + 60_000);
    return UPCOMING.includes(b.status) && start <= time && time < endOf(b);
  });
  if (occupying) return { state: "occupied", booking: occupying };

  const next = mine.find((b) => UPCOMING.includes(b.status) && b.startsAt.getTime() > time);
  if (next && next.startsAt.getTime() - time <= ARRIVING_MS) return { state: "arriving", booking: next };

  const later = mine.find((b) => UPCOMING.includes(b.status) && b.startsAt.getTime() > time && b.shiftId === shiftId);
  if (later) return { state: "later", booking: later };
  return { state: "free", booking: null };
}

/** Totales a esa hora: mesas en uso, personas sentadas y reservas que llegan en la próxima hora. */
export function floorTotals(statuses: readonly TableStatus[], bookings: readonly TableBooking[], at: Date) {
  const time = at.getTime();
  const seated = bookings.filter((b) => b.status === "SEATED");
  return {
    tablesInUse: statuses.filter((s) => s.state === "occupied").length,
    seatedCovers: seated.reduce((sum, b) => sum + b.partySize, 0),
    arrivingSoon: bookings.filter((b) => UPCOMING.includes(b.status) && b.startsAt.getTime() >= time && b.startsAt.getTime() - time <= ARRIVING_MS).length,
  };
}

/** Turnos que abren ese día, en orden de hora. */
export function shiftsOfDay(shifts: readonly ShiftRules[], date: string): ShiftRules[] {
  const weekday = isoWeekday(date);
  return shifts.filter((s) => shiftRunsOn(s, date, weekday)).sort((a, b) => timeToMinutes(a.firstSeating) - timeToMinutes(b.firstSeating));
}

/** Hasta cuándo se mira un turno: su última reserva más dos horas (un turno no cruza la medianoche). */
const SHIFT_TAIL_MINUTES = 120;

/**
 * Turno y hora por defecto: el turno en marcha (o el siguiente del día; si ya pasaron todos, el último)
 * y, dentro de él, la hora actual redondeada a su hueco si cae dentro; si no, su primera hora.
 * `nowTime` solo cuenta si se mira el día de hoy.
 */
export function pickShiftAndTime(
  shifts: readonly ShiftRules[],
  requested: { shiftId?: string; time?: string },
  nowTime: string | null,
): { shift: ShiftRules; time: string; times: string[] } | null {
  if (shifts.length === 0) return null;
  const nowMinutes = nowTime ? timeToMinutes(nowTime) : null;
  const shift =
    shifts.find((s) => s.id === requested.shiftId) ??
    (nowMinutes === null
      ? shifts[0]!
      : (shifts.find((s) => nowMinutes <= timeToMinutes(s.lastSeating) + SHIFT_TAIL_MINUTES) ?? shifts.at(-1)!));
  const times = slotTimes(shift);
  if (times.length === 0) return null;
  if (requested.time && isLocalTime(requested.time) && times.includes(requested.time)) return { shift, time: requested.time, times };
  if (nowMinutes !== null) {
    const current = [...times].reverse().find((t) => timeToMinutes(t) <= nowMinutes);
    if (current && nowMinutes <= timeToMinutes(shift.lastSeating) + SHIFT_TAIL_MINUTES) return { shift, time: current, times };
  }
  return { shift, time: times[0]!, times };
}
