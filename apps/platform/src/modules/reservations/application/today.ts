import { getTenantDb, type ReservationStatus } from "@cubierto/db";
import { arrivingSoon, scheduleOf, serviceDate, summarizeShifts, type ShiftSummary, type TodaySchedule } from "../domain/today";
import { localToday, toLocal } from "../domain/time";
import { getReservationConfig } from "./config";
import { dayBounds } from "./day";

/**
 * PLT-13 · Hoy, la parte de reservas. Lee siempre al momento, del local de la sesión (getTenantDb).
 * Reúne lo que ya calculan Reservas (RES-08) y Ajustes → Reservas (RES-11) en una sola lectura.
 */

export interface TodayArrival {
  id: string;
  time: string;
  name: string;
  partySize: number;
  status: ReservationStatus;
  late: boolean;
  tables: string[];
  /** Lo que la sala debe ver antes de sentar: alergias (solo con consentimiento, RES-13), comentario y notas. */
  dietaryNotes: string | null;
  customerComment: string | null;
  staffNotes: string | null;
}

export interface TodayPending {
  id: string;
  date: string;
  time: string;
  name: string;
  partySize: number;
}

export interface TodayReservations {
  /** Día de servicio ("2026-12-14"): el de hoy, o el de ayer de madrugada. */
  date: string;
  /** Hoy en el calendario del local; distinto de `date` de madrugada. */
  today: string;
  hasShifts: boolean;
  schedule: TodaySchedule;
  shifts: ShiftSummary[];
  arriving: TodayArrival[];
  /** Reservas por confirmar de hoy en adelante: las primeras y cuántas hay en total. */
  pending: { total: number; first: TodayPending[] };
}

const PENDING_SHOWN = 3;

export async function getTodayReservations(tenantId: string, now = new Date()): Promise<TodayReservations> {
  const db = getTenantDb(tenantId);
  const config = await getReservationConfig(tenantId);
  const timezone = config.venue.timezone;
  const date = serviceDate(timezone, now);
  const { start, end } = dayBounds(date, timezone);
  const venueId = config.venue.id;

  const [rows, closures, pendingRows, pendingTotal] = await Promise.all([
    db.reservation.findMany({
      where: { venueId, startsAt: { gte: start, lt: end } },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        startsAt: true,
        durationMinutes: true,
        partySize: true,
        status: true,
        shiftId: true,
        customerComment: true,
        staffNotes: true,
        customer: { select: { name: true, dietaryNotes: true, dietaryConsentAt: true } },
        tables: { select: { table: { select: { label: true } } } },
      },
    }),
    db.closedDate.findMany({ where: { venueId, date, deletedAt: null }, select: { shiftId: true } }),
    db.reservation.findMany({
      where: { venueId, status: "PENDING", startsAt: { gte: start } },
      orderBy: { startsAt: "asc" },
      take: PENDING_SHOWN,
      select: { id: true, startsAt: true, partySize: true, customer: { select: { name: true } } },
    }),
    db.reservation.count({ where: { venueId, status: "PENDING", startsAt: { gte: start } } }),
  ]);

  const schedule = scheduleOf(config.shifts, closures, date);
  const bookings = rows.map((r) => ({
    id: r.id,
    startsAt: r.startsAt,
    durationMinutes: r.durationMinutes,
    partySize: r.partySize,
    status: r.status,
    shiftId: r.shiftId,
    hasTable: r.tables.length > 0,
  }));

  const byId = new Map(rows.map((r) => [r.id, r]));
  const arriving = arrivingSoon(bookings, now).map((b): TodayArrival => {
    const r = byId.get(b.id)!;
    return {
      id: r.id,
      time: toLocal(r.startsAt, timezone).time,
      name: r.customer.name,
      partySize: r.partySize,
      status: r.status,
      late: b.late,
      tables: r.tables.map((t) => t.table.label),
      dietaryNotes: r.customer.dietaryConsentAt ? r.customer.dietaryNotes : null,
      customerComment: r.customerComment,
      staffNotes: r.staffNotes,
    };
  });

  return {
    date,
    today: localToday(timezone, now),
    hasShifts: config.shifts.some((s) => s.active),
    schedule,
    shifts: summarizeShifts(schedule, config.shifts, bookings),
    arriving,
    pending: {
      total: pendingTotal,
      first: pendingRows.map((r) => {
        const local = toLocal(r.startsAt, timezone);
        return { id: r.id, date: local.date, time: local.time, name: r.customer.name, partySize: r.partySize };
      }),
    },
  };
}
