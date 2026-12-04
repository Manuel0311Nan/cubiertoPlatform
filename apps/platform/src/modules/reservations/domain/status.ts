import type { ReservationStatus } from "@cubierto/db";

/**
 * Estados de una reserva y transiciones permitidas (03-reservas §5). Cualquier otra transición se
 * rechaza con `INVALID_TRANSITION`.
 */

export const TRANSITIONS: Readonly<Record<ReservationStatus, readonly ReservationStatus[]>> = {
  PENDING: ["CONFIRMED", "CANCELLED_BY_VENUE"],
  CONFIRMED: ["SEATED", "NO_SHOW", "CANCELLED_BY_CUSTOMER", "CANCELLED_BY_VENUE"],
  SEATED: ["COMPLETED"],
  COMPLETED: [],
  NO_SHOW: [],
  CANCELLED_BY_CUSTOMER: [],
  CANCELLED_BY_VENUE: [],
  WAITLIST: ["CONFIRMED", "CANCELLED_BY_CUSTOMER", "CANCELLED_BY_VENUE"],
};

export function canTransition(from: ReservationStatus, to: ReservationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Acciones de un toque de la sala (RES-08) y el estado al que llevan. */
export const STAFF_ACTIONS = {
  confirm: "CONFIRMED",
  seat: "SEATED",
  complete: "COMPLETED",
  noShow: "NO_SHOW",
  cancel: "CANCELLED_BY_VENUE",
} as const satisfies Record<string, ReservationStatus>;

export type StaffAction = keyof typeof STAFF_ACTIONS;

export function isStaffAction(value: string): value is StaffAction {
  return Object.hasOwn(STAFF_ACTIONS, value);
}

/** Acciones que la sala ofrece para una reserva en ese estado, en el orden en que se pintan. */
export function staffActionsFor(status: ReservationStatus): StaffAction[] {
  if (status === "WAITLIST") return []; // la lista de espera tiene sus propias acciones (RES-10)
  return (Object.keys(STAFF_ACTIONS) as StaffAction[]).filter((action) => canTransition(status, STAFF_ACTIONS[action]));
}

/**
 * Aviso al comensal que corresponde a un cambio de estado hecho por el local (RES-03): lo envía el
 * canal de avisos por el outbox. null = sin aviso.
 */
export type StatusNotice = "confirmed" | "rejected" | "cancelled";

export function noticeFor(from: ReservationStatus, to: ReservationStatus): StatusNotice | null {
  if (to === "CONFIRMED" && (from === "PENDING" || from === "WAITLIST")) return "confirmed";
  if (to === "CANCELLED_BY_VENUE") return from === "PENDING" ? "rejected" : from === "CONFIRMED" ? "cancelled" : null;
  return null;
}

/** Cambios en los contadores de la ficha del cliente (RES-13). */
export function counterChange(to: ReservationStatus): { visitCount?: { increment: 1 }; noShowCount?: { increment: 1 } } {
  if (to === "SEATED") return { visitCount: { increment: 1 } };
  if (to === "NO_SHOW") return { noShowCount: { increment: 1 } };
  return {};
}
