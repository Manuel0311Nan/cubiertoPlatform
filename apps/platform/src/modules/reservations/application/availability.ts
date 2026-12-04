import { getTenantDb } from "@cubierto/db";
import { computeAvailability, type AvailabilityResult } from "../domain/availability";
import { getReservationConfig, type ReservationConfig } from "./config";
import { readDay } from "./day";

/**
 * RES-01: huecos de un día para un grupo. Lectura sin caché: la disponibilidad nunca se sirve de
 * una página estática.
 */
export async function getAvailability(
  tenantId: string,
  query: { date: string; partySize: number },
  now = new Date(),
  config?: ReservationConfig,
): Promise<{ config: ReservationConfig; result: AvailabilityResult }> {
  const cfg = config ?? (await getReservationConfig(tenantId));
  const day = await readDay(getTenantDb(tenantId), cfg.venue.id, query.date, cfg.venue.timezone);
  const result = computeAvailability({
    date: query.date,
    partySize: query.partySize,
    now,
    timeZone: cfg.venue.timezone,
    rules: cfg.rules,
    shifts: cfg.shifts,
    closures: day.closures,
    bookings: day.bookings,
  });
  return { config: cfg, result };
}
