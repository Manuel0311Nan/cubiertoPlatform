import { needsReminder, type ReservationStatus } from "./notices";

/**
 * RES-20: recordatorio por WhatsApp. Reglas puras; el envío va por el outbox y n8n
 * (notifications, `whatsapp.template`).
 */

/** Cupo decidido el 4/12/2026: 300 recordatorios por WhatsApp al mes incluidos por local. */
export const WHATSAPP_MONTHLY_QUOTA = 300;

/** Plantilla *utility* aprobada en Meta (`specs/anexos/n8n-whatsapp.md`). */
export const WHATSAPP_REMINDER_TEMPLATE = "reserva_recordatorio";

/** Id fijo del evento: si el cron diario se repite, no hay un segundo WhatsApp para la misma reserva. */
export function whatsAppReminderEventId(reservationId: string): string {
  return `wa_reminder_${reservationId}`;
}

/** Primer día del mes de una fecha del local y primer día del mes siguiente ("2026-12-07" → "2026-12-01", "2027-01-01"). */
export function monthRange(date: string): { first: string; next: string } {
  const [year, month] = date.split("-").map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return { first: `${year}-${pad(month)}-01`, next: `${nextYear}-${pad(nextMonth)}-01` };
}

/** Lo que queda del cupo del mes. */
export function whatsAppQuotaLeft(used: number, quota = WHATSAPP_MONTHLY_QUOTA): number {
  return Math.max(0, quota - used);
}

export interface WhatsAppOfferInput {
  /** Interruptor del local en Ajustes → Reservas → Avisos. */
  whatsappEnabled: boolean;
  /** El recordatorio por email (RES-05): el WhatsApp va con él, no en su lugar. */
  reminderEnabled: boolean;
  /** n8n configurado (en producción). */
  channelReady: boolean;
  /** Recordatorios por WhatsApp de este mes. */
  used: number;
}

/** ¿Se enseña la casilla "Recordármelo también por WhatsApp"? Con el cupo agotado, no. */
export function whatsAppOfferOpen(input: WhatsAppOfferInput): boolean {
  return input.whatsappEnabled && input.reminderEnabled && input.channelReady && whatsAppQuotaLeft(input.used) > 0;
}

/** RES-20: ¿lleva WhatsApp esta reserva de mañana? Las reglas del recordatorio (RES-05) más la casilla marcada. */
export function needsWhatsAppReminder(reservation: { status: ReservationStatus; startsAt: Date; createdAt: Date; whatsappOptInAt: Date | null }): boolean {
  return reservation.whatsappOptInAt !== null && needsReminder(reservation);
}

/**
 * Variables de la plantilla `reserva_recordatorio`, en orden: local, día, hora, personas y enlace
 * para cancelar (RES-06). Meta no admite saltos de línea ni más de 4 espacios seguidos en una variable.
 */
export function whatsAppReminderParams(data: { venueName: string; dayLabel: string; time: string; partySize: number; cancelUrl: string }): string[] {
  const clean = (value: string) => value.replace(/\s+/g, " ").trim();
  return [clean(data.venueName), clean(data.dayLabel), data.time, String(data.partySize), data.cancelUrl];
}

/** Estados que devuelve n8n desde Meta. */
export const WHATSAPP_STATUSES = ["sent", "delivered", "read", "failed"] as const;
export type WhatsAppStatus = (typeof WHATSAPP_STATUSES)[number];
