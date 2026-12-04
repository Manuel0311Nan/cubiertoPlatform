import { createHmac, timingSafeEqual } from "node:crypto";
import { addDaysToDate } from "./time";

/**
 * Avisos de una reserva (RES-03 a RES-06 y RES-19): qué se manda, a quién y cuándo. Reglas puras;
 * el envío va siempre por el outbox (CLAUDE.md §6.5).
 */

/** Los mismos valores que los enums de Prisma; aquí sin importarlo (dominio puro). */
export type ReservationStatus = "PENDING" | "CONFIRMED" | "SEATED" | "COMPLETED" | "NO_SHOW" | "CANCELLED_BY_CUSTOMER" | "CANCELLED_BY_VENUE" | "WAITLIST";
export type ReservationSource = "WEB" | "WIDGET" | "PHONE" | "WHATSAPP" | "WALK_IN" | "STAFF";

/** Tipos de evento del outbox de reservas. */
export const RESERVATION_EVENTS = {
  /** RES-03 y RES-04: email al comensal (confirmada o "hemos recibido tu solicitud") y aviso al local. */
  created: "reservation.created",
  /** RES-03: una PENDING que el local confirma. */
  confirmed: "reservation.confirmed",
  /** RES-03: una PENDING que el local rechaza. */
  rejected: "reservation.rejected",
  /** El local cancela una reserva desde el panel: se avisa al comensal. */
  cancelled: "reservation.cancelled",
  /** RES-06: el comensal cancela con su enlace: email de confirmación y aviso al local. */
  cancelledByCustomer: "reservation.cancelled_by_customer",
  /** RES-05: recordatorio del día anterior, lo crea el cron diario. */
  reminder: "reservation.reminder",
  /** RES-19: email para pedir la reseña en Google, lo crea el cron diario. */
  reviewRequest: "reservation.review_request",
} as const;

export type ReservationEventType = (typeof RESERVATION_EVENTS)[keyof typeof RESERVATION_EVENTS];

/** Cambios de estado desde el panel que avisan al comensal (los llama la sala, RES-08 y RES-10). */
export type ReservationNotice = "confirmed" | "rejected" | "cancelled";

/** RES-04: el aviso al local es para las reservas que entran online, no para las que apunta el personal. */
export const ONLINE_SOURCES: readonly ReservationSource[] = ["WEB", "WIDGET"];

/** Estados en los que una reserva todavía se puede cancelar con el enlace (RES-06). */
export const CANCELLABLE_STATUSES: readonly ReservationStatus[] = ["PENDING", "CONFIRMED"];

/** RES-19: estados de quien sí vino. Nunca `NO_SHOW` ni canceladas. */
export const VISITED_STATUSES: readonly ReservationStatus[] = ["SEATED", "COMPLETED"];

/** RES-19: como mucho un email de reseña cada 90 días por cliente. */
export const REVIEW_REQUEST_COOLDOWN_DAYS = 90;

/** RES-05: no hay recordatorio si se reservó con menos de 24 h de antelación. */
export const REMINDER_MIN_ADVANCE_MS = 24 * 3_600_000;

/**
 * Id fijo del evento del outbox: si el cron diario se ejecuta dos veces, el segundo intento choca
 * con la clave primaria y no se crea otro (RES-05: nunca dos recordatorios para la misma reserva).
 */
export function reminderEventId(reservationId: string): string {
  return `reminder_${reservationId}`;
}

export function reviewRequestEventId(reservationId: string): string {
  return `review_${reservationId}`;
}

/** RES-05: ¿lleva recordatorio esta reserva? El cron ya filtra por el día siguiente. */
export function needsReminder(reservation: { status: ReservationStatus; startsAt: Date; createdAt: Date }): boolean {
  return reservation.status === "CONFIRMED" && reservation.startsAt.getTime() - reservation.createdAt.getTime() >= REMINDER_MIN_ADVANCE_MS;
}

export interface ReviewCandidate {
  status: ReservationStatus;
  reviewRequestedAt: Date | null;
  customer: { email: string | null; reviewEmailOptOutAt: Date | null; lastReviewRequestAt: Date | null; anonymizedAt: Date | null };
}

/** RES-19: ¿se le pide la reseña? Vino, tiene email, no se ha dado de baja y no se le pidió hace poco. */
export function needsReviewRequest(candidate: ReviewCandidate, now: Date): boolean {
  const { customer } = candidate;
  if (!VISITED_STATUSES.includes(candidate.status)) return false;
  if (candidate.reviewRequestedAt) return false;
  if (!customer.email || customer.reviewEmailOptOutAt || customer.anonymizedAt) return false;
  if (!customer.lastReviewRequestAt) return true;
  return now.getTime() - customer.lastReviewRequestAt.getTime() >= REVIEW_REQUEST_COOLDOWN_DAYS * 86_400_000;
}

/** RES-06: ¿se puede cancelar aún online? Hasta `cancellationCutoffMinutes` antes de la hora. */
export function canCancelOnline(reservation: { status: ReservationStatus; startsAt: Date }, cutoffMinutes: number, now: Date): boolean {
  return CANCELLABLE_STATUSES.includes(reservation.status) && now.getTime() <= reservation.startsAt.getTime() - cutoffMinutes * 60_000;
}

/** Fechas del local que toca hoy al cron diario: mañana para recordatorios, ayer para reseñas. */
export function dailyTargets(today: string): { reminderDate: string; reviewDate: string } {
  return { reminderDate: addDaysToDate(today, 1), reviewDate: addDaysToDate(today, -1) };
}

// ─── Enlaces firmados ──────────────────────────────────────────────────────

/**
 * RES-06: token del enlace para cancelar. Se deriva con HMAC (secreto del servidor) del local y del
 * código de la reserva y se guarda solo su hash. Así el recordatorio del día anterior (RES-05) puede
 * volver a poner el enlace sin guardar el token en ninguna parte.
 */
export function deriveCancelToken(secret: string, tenantId: string, code: string): string {
  return createHmac("sha256", secret).update(`cancel:${tenantId}:${code}`).digest("base64url");
}

/**
 * RES-19: token del enlace "No quiero recibir más emails como este", sin pedir login. Lleva el
 * cliente y su firma; no caduca (la baja tiene que funcionar siempre).
 */
export function signReviewOptOut(secret: string, tenantId: string, customerId: string): string {
  const signature = createHmac("sha256", secret).update(`review-optout:${tenantId}:${customerId}`).digest("base64url").slice(0, 32);
  return `${Buffer.from(customerId).toString("base64url")}.${signature}`;
}

/** El cliente del token si la firma es buena para ese local; si no, null. */
export function verifyReviewOptOut(secret: string, tenantId: string, token: string): string | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const customerId = Buffer.from(encoded, "base64url").toString("utf8");
  if (!/^[\w-]{1,64}$/.test(customerId)) return null;
  const expected = signReviewOptOut(secret, tenantId, customerId).split(".")[1]!;
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? customerId : null;
}
