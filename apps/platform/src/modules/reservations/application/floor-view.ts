import { getTenantDb, type ReservationStatus } from "@cubierto/db";
import { getFloorPlan, type FloorPlan } from "@/modules/venue/application/floor";
import { floorTotals, pickShiftAndTime, shiftsOfDay, tableStatus, type TableBooking, type TableStatus } from "../domain/floor-status";
import type { ShiftRules } from "../domain/shifts";
import { localToUtc, localToday, toLocal } from "../domain/time";
import { getReservationConfig } from "./config";
import { dayBounds } from "./day";

/**
 * RES-21 · la sala sobre la foto: estado de cada mesa en un día, turno y hora. Lee siempre al momento
 * (como RES-08). El local sale de la sesión; los ids de la dirección solo eligen dentro de él.
 */

export interface FloorBooking extends TableBooking {
  code: string;
  time: string;
  name: string;
  staffNotes: string | null;
  tables: { id: string; label: string }[];
}

export interface FloorViewTable {
  id: string;
  label: string;
  floorLabel: string | null;
  maxSeats: number;
  floorZoneId: string | null;
  status: TableStatus<FloorBooking>;
}

export interface FloorView {
  date: string;
  today: string;
  timezone: string;
  plan: FloorPlan;
  shifts: ShiftRules[];
  selection: { shift: ShiftRules; time: string; times: string[] } | null;
  tables: FloorViewTable[];
  /** Reservas del turno elegido (todas las mesas), para la ficha y "Sin mesa". */
  shiftBookings: FloorBooking[];
  totals: ReturnType<typeof floorTotals> | null;
}

const SHOWN: ReservationStatus[] = ["PENDING", "CONFIRMED", "SEATED", "COMPLETED", "NO_SHOW"];

export async function getFloorView(tenantId: string, request: { date: string | null; shiftId?: string; time?: string }, now = new Date()): Promise<FloorView> {
  const config = await getReservationConfig(tenantId);
  const timezone = config.venue.timezone;
  const today = localToday(timezone, now);
  const date = request.date ?? today;
  const { start, end } = dayBounds(date, timezone);

  const [plan, rows] = await Promise.all([
    getFloorPlan(tenantId),
    getTenantDb(tenantId).reservation.findMany({
      where: { venueId: config.venue.id, startsAt: { gte: start, lt: end }, status: { in: SHOWN } },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        code: true,
        startsAt: true,
        durationMinutes: true,
        status: true,
        partySize: true,
        shiftId: true,
        staffNotes: true,
        customer: { select: { name: true } },
        tables: { select: { table: { select: { id: true, label: true } } } },
      },
    }),
  ]);

  const bookings: FloorBooking[] = rows.map((r) => ({
    id: r.id,
    code: r.code,
    startsAt: r.startsAt,
    durationMinutes: r.durationMinutes,
    status: r.status,
    partySize: r.partySize,
    shiftId: r.shiftId,
    staffNotes: r.staffNotes,
    time: toLocal(r.startsAt, timezone).time,
    name: r.customer.name,
    tables: r.tables.map((t) => t.table),
    tableIds: r.tables.map((t) => t.table.id),
  }));

  const shifts = shiftsOfDay(config.shifts, date);
  const selection = pickShiftAndTime(shifts, { shiftId: request.shiftId, time: request.time }, date === today ? toLocal(now, timezone).time : null);
  if (!selection) return { date, today, timezone, plan, shifts, selection: null, tables: [], shiftBookings: [], totals: null };

  const at = localToUtc(date, selection.time, timezone);
  const tables = plan.tables.map((table) => ({
    id: table.id,
    label: table.label,
    floorLabel: table.floorLabel,
    maxSeats: table.maxSeats,
    floorZoneId: table.floorZoneId,
    status: tableStatus(table.id, bookings, at, selection.shift.id, now),
  }));
  return {
    date,
    today,
    timezone,
    plan,
    shifts,
    selection,
    tables,
    shiftBookings: bookings.filter((b) => b.shiftId === selection.shift.id),
    totals: floorTotals(
      tables.map((t) => t.status),
      bookings.filter((b) => b.shiftId === selection.shift.id),
      at,
    ),
  };
}
