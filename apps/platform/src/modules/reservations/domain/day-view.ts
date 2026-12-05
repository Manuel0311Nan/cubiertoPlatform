import type { ReservationSource, ReservationStatus } from "@cubierto/db";

/** RES-08: cómo se agrupa y se cuenta la vista del día. Funciones puras. */

export interface DayReservation {
  id: string;
  code: string;
  /** "13:30", hora del local */
  time: string;
  startsAt: Date;
  partySize: number;
  status: ReservationStatus;
  source: ReservationSource;
  shiftId: string;
  shiftName: string;
  shiftPosition: number;
  customerId: string;
  name: string;
  phone: string | null;
  email: string | null;
  visitCount: number;
  noShowCount: number;
  /** Dato de salud (RES-13): solo si el comensal dio su consentimiento. */
  dietaryNotes: string | null;
  customerComment: string | null;
  staffNotes: string | null;
  tables: { id: string; label: string }[];
}

export interface ShiftTotals {
  /** Reservas que siguen en pie: pendientes, confirmadas, sentadas y completadas. */
  reservations: number;
  /** Personas de esas reservas. */
  covers: number;
  /** Personas que ya han llegado: sentadas ahora o ya completadas. */
  seatedCovers: number;
}

export interface ShiftGroup {
  shiftId: string;
  name: string;
  totals: ShiftTotals;
  reservations: DayReservation[];
}

const LIVE: readonly ReservationStatus[] = ["PENDING", "CONFIRMED", "SEATED", "COMPLETED"];
const ARRIVED: readonly ReservationStatus[] = ["SEATED", "COMPLETED"];
/** Orden dentro de una misma hora: lo que pide atención primero, lo cerrado al final. */
const STATUS_ORDER: readonly ReservationStatus[] = ["PENDING", "CONFIRMED", "SEATED", "COMPLETED", "NO_SHOW", "CANCELLED_BY_CUSTOMER", "CANCELLED_BY_VENUE", "WAITLIST"];

export function shiftTotals(reservations: readonly Pick<DayReservation, "status" | "partySize">[]): ShiftTotals {
  const live = reservations.filter((r) => LIVE.includes(r.status));
  return {
    reservations: live.length,
    covers: live.reduce((sum, r) => sum + r.partySize, 0),
    seatedCovers: live.filter((r) => ARRIVED.includes(r.status)).reduce((sum, r) => sum + r.partySize, 0),
  };
}

/** Reservas del día (sin la lista de espera) agrupadas por turno y ordenadas por hora. */
export function groupByShift(reservations: readonly DayReservation[]): ShiftGroup[] {
  const groups = new Map<string, DayReservation[]>();
  for (const r of reservations) {
    if (r.status === "WAITLIST") continue;
    const list = groups.get(r.shiftId) ?? [];
    list.push(r);
    groups.set(r.shiftId, list);
  }
  return [...groups.values()]
    .map((list) => {
      const sorted = [...list].sort(
        (a, b) => a.startsAt.getTime() - b.startsAt.getTime() || STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.code.localeCompare(b.code),
      );
      return { shiftId: sorted[0]!.shiftId, name: sorted[0]!.shiftName, position: sorted[0]!.shiftPosition, first: sorted[0]!.startsAt.getTime(), totals: shiftTotals(sorted), reservations: sorted };
    })
    .sort((a, b) => a.position - b.position || a.first - b.first)
    .map(({ shiftId, name, totals, reservations: list }) => ({ shiftId, name, totals, reservations: list }));
}
