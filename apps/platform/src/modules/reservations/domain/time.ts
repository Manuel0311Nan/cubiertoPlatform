/**
 * Fechas y horas del local (CLAUDE.md §6.7): en la base de datos todo va en UTC; la zona del local
 * (`Venue.timezone`) solo para calcular huecos y mostrar. Con Intl, sin dependencias: el cambio de
 * hora de marzo y octubre lo resuelve la base de datos de zonas del propio entorno.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isLocalDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isLocalTime(value: string): boolean {
  return TIME.test(value);
}

/** "13:30" → 810 */
export function timeToMinutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** 810 → "13:30" */
export function minutesToTime(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Fecha de calendario + días ("2026-12-31" + 1 → "2027-01-01"). */
export function addDaysToDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Día ISO de una fecha de calendario: 1 = lunes … 7 = domingo. */
export function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsIn(instant: Date, timeZone: string) {
  let formatter = partsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    partsFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    seconds: Number(parts.second),
  };
}

/** Fecha y hora del local de un instante. */
export function toLocal(instant: Date, timeZone: string): { date: string; time: string } {
  const { date, time } = partsIn(instant, timeZone);
  return { date, time };
}

/** Diferencia en minutos entre la hora del local y UTC en ese instante (Madrid: 60 en invierno, 120 en verano). */
function offsetMinutes(instant: Date, timeZone: string): number {
  const { date, time, seconds } = partsIn(instant, timeZone);
  const asUtc = Date.parse(`${date}T${time}:00Z`) + seconds * 1000;
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/**
 * Instante UTC de una fecha y hora del local. Una hora que no existe (el salto de las 2:00 a las
 * 3:00 en marzo) se mueve hacia delante; una que se repite (octubre) toma la primera.
 */
export function localToUtc(date: string, time: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  // Desfase de la víspera y del día siguiente: si no hay cambio de hora, coinciden.
  const before = offsetMinutes(new Date(wall - 86_400_000), timeZone);
  const after = offsetMinutes(new Date(wall + 86_400_000), timeZone);
  const candidates = [wall - before * 60_000, wall - after * 60_000]
    .filter((instant) => toLocal(new Date(instant), timeZone).time === time)
    .sort((a, b) => a - b);
  // Hora que no existe: con el desfase de antes queda movida hacia delante (02:30 → 03:30).
  return new Date(candidates[0] ?? wall - before * 60_000);
}

/** Hoy en la zona del local. */
export function localToday(timeZone: string, now: Date): string {
  return toLocal(now, timeZone).date;
}
