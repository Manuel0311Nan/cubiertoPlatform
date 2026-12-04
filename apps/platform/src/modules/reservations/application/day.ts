import type { TenantTransaction } from "@cubierto/db";
import { CAPACITY_STATUSES, type Booking, type Closure } from "../domain/availability";
import { addDaysToDate, localToUtc } from "../domain/time";

type Reader = Pick<TenantTransaction, "reservation" | "closedDate">;

/** Margen hacia atrás: una reserva de la víspera que acaba de madrugada sigue ocupando plazas. */
const LOOKBEHIND_MS = 12 * 3_600_000;

/** Instantes UTC del principio del día del local y del siguiente. */
export function dayBounds(date: string, timeZone: string): { start: Date; end: Date } {
  return { start: localToUtc(date, "00:00", timeZone), end: localToUtc(addDaysToDate(date, 1), "00:00", timeZone) };
}

/** Reservas que ocupan capacidad y cierres de un día del local (RES-01, RES-12). */
export async function readDay(
  db: Reader,
  venueId: string,
  date: string,
  timeZone: string,
): Promise<{ bookings: Booking[]; closures: Closure[] }> {
  const { start, end } = dayBounds(date, timeZone);
  const [bookings, closures] = await Promise.all([
    db.reservation.findMany({
      where: {
        venueId,
        status: { in: [...CAPACITY_STATUSES] },
        startsAt: { gte: new Date(start.getTime() - LOOKBEHIND_MS), lt: end },
      },
      select: { startsAt: true, durationMinutes: true, partySize: true },
    }),
    db.closedDate.findMany({ where: { venueId, date, deletedAt: null }, select: { shiftId: true } }),
  ]);
  return { bookings, closures };
}
