import { getTenantDb } from "@cubierto/db";
import { verifyReviewOptOut } from "../domain/notices";
import { whatsAppChannelReady } from "@/modules/notifications/application/whatsapp";
import { getReservationConfig } from "./config";
import { reservationLinkSecret } from "./notices";

/** RES-19: baja del email de reseña y ajustes de los avisos del local. */

/**
 * Baja con el enlace del email, sin pedir login. El token vale solo en el local que lo firmó (el
 * del slug). Repetirla no cambia la fecha de la primera baja.
 */
export async function optOutOfReviewEmails(tenantId: string, token: string, now = new Date()): Promise<boolean> {
  const customerId = verifyReviewOptOut(reservationLinkSecret(), tenantId, token);
  if (!customerId) return false;
  const db = getTenantDb(tenantId);
  const customer = await db.customer.findFirst({ where: { id: customerId }, select: { id: true } });
  if (!customer) return false;
  await db.customer.updateMany({ where: { id: customerId, reviewEmailOptOutAt: null }, data: { reviewEmailOptOutAt: now } });
  return true;
}

/** Comprueba la firma sin cambiar nada (para pintar la página antes de confirmar la baja). */
export function isValidReviewOptOutToken(tenantId: string, token: string): boolean {
  return verifyReviewOptOut(reservationLinkSecret(), tenantId, token) !== null;
}

export interface NoticeSettingsInput {
  reminderEnabled: boolean;
  reviewRequestEnabled: boolean;
  /** RES-20: recordatorio también por WhatsApp. */
  whatsappEnabled: boolean;
}

export type SaveNoticeSettingsResult = { ok: true } | { ok: false; code: "NO_REVIEW_URL" | "WHATSAPP_UNAVAILABLE" };

/**
 * RES-05, RES-19 y RES-20: interruptores de Ajustes → Reservas. Sin enlace de Google no se activa la
 * reseña; sin el número de avisos de Cubierto (n8n) no se activa WhatsApp.
 */
export async function saveNoticeSettings(tenantId: string, input: NoticeSettingsInput): Promise<SaveNoticeSettingsResult> {
  const { venue } = await getReservationConfig(tenantId);
  if (input.reviewRequestEnabled && !venue.googleReviewUrl) return { ok: false, code: "NO_REVIEW_URL" };
  if (input.whatsappEnabled && !whatsAppChannelReady()) return { ok: false, code: "WHATSAPP_UNAVAILABLE" };
  await getTenantDb(tenantId).reservationSettings.upsert({
    where: { tenantId },
    create: { tenantId, venueId: venue.id, ...input },
    update: input,
  });
  return { ok: true };
}
