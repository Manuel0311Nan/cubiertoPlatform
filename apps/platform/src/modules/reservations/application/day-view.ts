import { getTenantDb } from "@cubierto/db";
import { groupByShift, type DayReservation, type ShiftGroup } from "../domain/day-view";
import { toLocal } from "../domain/time";
import { getReservationConfig, type ReservationConfig } from "./config";
import { dayBounds } from "./day";

/**
 * RES-08 y RES-10: las reservas de un día del local, para la sala. Todas las que empiezan ese día
 * (también canceladas y no presentadas, que salen al final y atenuadas) y la lista de espera.
 */

export interface DayView {
  config: ReservationConfig;
  groups: ShiftGroup[];
  waitlist: DayReservation[];
  pending: number;
  tables: { id: string; label: string; maxSeats: number }[];
}

export async function getDayView(tenantId: string, date: string): Promise<DayView> {
  const db = getTenantDb(tenantId);
  const config = await getReservationConfig(tenantId);
  const { start, end } = dayBounds(date, config.venue.timezone);
  const [rows, tables] = await Promise.all([
    db.reservation.findMany({
      where: { venueId: config.venue.id, startsAt: { gte: start, lt: end } },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        code: true,
        startsAt: true,
        partySize: true,
        status: true,
        source: true,
        shiftId: true,
        customerComment: true,
        staffNotes: true,
        shift: { select: { name: true, position: true } },
        customer: {
          select: { id: true, name: true, phone: true, email: true, visitCount: true, noShowCount: true, dietaryNotes: true, dietaryConsentAt: true },
        },
        tables: { select: { table: { select: { id: true, label: true } } } },
      },
    }),
    db.table.findMany({ where: { venueId: config.venue.id, active: true }, select: { id: true, label: true, maxSeats: true } }),
  ]);

  const reservations: DayReservation[] = rows.map((r) => ({
    id: r.id,
    code: r.code,
    time: toLocal(r.startsAt, config.venue.timezone).time,
    startsAt: r.startsAt,
    partySize: r.partySize,
    status: r.status,
    source: r.source,
    shiftId: r.shiftId,
    shiftName: r.shift.name,
    shiftPosition: r.shift.position,
    customerId: r.customer.id,
    name: r.customer.name,
    phone: r.customer.phone,
    email: r.customer.email,
    visitCount: r.customer.visitCount,
    noShowCount: r.customer.noShowCount,
    dietaryNotes: r.customer.dietaryConsentAt ? r.customer.dietaryNotes : null,
    customerComment: r.customerComment,
    staffNotes: r.staffNotes,
    tables: r.tables.map((t) => t.table),
  }));

  return {
    config,
    groups: groupByShift(reservations),
    waitlist: reservations.filter((r) => r.status === "WAITLIST"),
    pending: reservations.filter((r) => r.status === "PENDING").length,
    tables: tables.sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true })),
  };
}
