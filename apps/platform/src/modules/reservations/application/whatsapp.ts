import { claimWebhookEvent, getSystemDb, getTenantDb, type TenantTransaction } from "@cubierto/db";
import { WHATSAPP_TEMPLATE_EVENT, whatsAppChannelReady } from "@/modules/notifications/application/whatsapp";
import type { WhatsAppTemplateMessage } from "@/modules/notifications/domain/whatsapp";
import { localToday, toLocal } from "../domain/time";
import {
  monthRange,
  needsWhatsAppReminder,
  WHATSAPP_MONTHLY_QUOTA,
  WHATSAPP_REMINDER_TEMPLATE,
  whatsAppOfferOpen,
  whatsAppQuotaLeft,
  whatsAppReminderEventId,
  whatsAppReminderParams,
  type WhatsAppStatus,
} from "../domain/whatsapp";
import type { ReservationConfig } from "./config";
import { dayBounds } from "./day";
import { cancelUrl, localDayLabel } from "./notices";

/**
 * RES-20: recordatorio por WhatsApp del día anterior. El cron diario crea los eventos
 * `whatsapp.template` junto a los recordatorios por email (RES-05); el outbox los pasa a n8n y n8n
 * devuelve el estado por `/api/webhooks/n8n`. El cupo se cuenta con esos mismos eventos.
 */

type OutboxReader = Pick<TenantTransaction, "outboxEvent">;

/** Recordatorios por WhatsApp del mes del local (los pendientes y los enviados; los que no salieron, no). */
export async function countWhatsAppThisMonth(db: OutboxReader, timeZone: string, now: Date): Promise<number> {
  const { first, next } = monthRange(localToday(timeZone, now));
  return db.outboxEvent.count({
    where: {
      type: WHATSAPP_TEMPLATE_EVENT,
      status: { in: ["PENDING", "SENT"] },
      createdAt: { gte: dayBounds(first, timeZone).start, lt: dayBounds(next, timeZone).start },
    },
  });
}

export interface WhatsAppOffer {
  /** Se enseña la casilla en el formulario público. */
  open: boolean;
  /** n8n configurado: sin él, el interruptor del panel sale desactivado. */
  channelReady: boolean;
  used: number;
  quota: number;
}

/** RES-20: estado del recordatorio por WhatsApp de un local, para el formulario público y el panel. */
export async function getWhatsAppOffer(tenantId: string, config: Pick<ReservationConfig, "venue" | "notices">, now = new Date()): Promise<WhatsAppOffer> {
  const channelReady = whatsAppChannelReady();
  const used = await countWhatsAppThisMonth(getTenantDb(tenantId), config.venue.timezone, now);
  const open = whatsAppOfferOpen({
    whatsappEnabled: config.notices.whatsappEnabled,
    reminderEnabled: config.notices.reminderEnabled,
    channelReady,
    used,
  });
  return { open, channelReady, used, quota: WHATSAPP_MONTHLY_QUOTA };
}

/**
 * Cron diario (RES-20): eventos de WhatsApp para las reservas de mañana con la casilla marcada,
 * hasta el cupo del mes. Primero las que se hicieron antes. Repetirlo no duplica: id fijo por reserva.
 */
export async function createWhatsAppReminders(
  tenantId: string,
  venue: { id: string; timezone: string },
  reminderDate: string,
  now: Date,
): Promise<number> {
  if (!whatsAppChannelReady()) return 0;
  const db = getTenantDb(tenantId);
  const { start, end } = dayBounds(reminderDate, venue.timezone);
  const tomorrow = await db.reservation.findMany({
    where: {
      venueId: venue.id,
      status: "CONFIRMED",
      whatsappOptInAt: { not: null },
      startsAt: { gte: start, lt: end },
      customer: { phone: { not: null }, anonymizedAt: null },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, status: true, startsAt: true, createdAt: true, whatsappOptInAt: true },
  });
  const candidates = tomorrow.filter(needsWhatsAppReminder).map((r) => whatsAppReminderEventId(r.id));
  if (candidates.length === 0) return 0;

  const existing = new Set(
    (await db.outboxEvent.findMany({ where: { id: { in: candidates } }, select: { id: true } })).map((e) => e.id),
  );
  const left = whatsAppQuotaLeft(await countWhatsAppThisMonth(db, venue.timezone, now));
  const fresh = tomorrow
    .filter((r) => needsWhatsAppReminder(r) && !existing.has(whatsAppReminderEventId(r.id)))
    .slice(0, left);
  if (fresh.length === 0) return 0;
  const created = await db.outboxEvent.createMany({
    data: fresh.map((r) => ({
      id: whatsAppReminderEventId(r.id),
      tenantId,
      type: WHATSAPP_TEMPLATE_EVENT,
      payload: { kind: "reservation.reminder", reservationId: r.id },
    })),
    skipDuplicates: true,
  });
  return created.count;
}

export type PreparedWhatsApp = { ok: true; message: WhatsAppTemplateMessage } | { ok: false; reason: string };

/** Prepara el mensaje al enviarlo y vuelve a comprobar que sigue teniendo sentido. */
export async function prepareWhatsAppReminder(tenantId: string, reservationId: string, now: Date): Promise<PreparedWhatsApp> {
  const db = getTenantDb(tenantId);
  const reservation = await db.reservation.findFirst({
    where: { id: reservationId },
    select: {
      code: true,
      status: true,
      startsAt: true,
      partySize: true,
      whatsappOptInAt: true,
      customer: { select: { phone: true, anonymizedAt: true } },
      venue: { select: { name: true, timezone: true } },
    },
  });
  if (!reservation) return { ok: false, reason: "La reserva ya no existe" };
  if (reservation.status !== "CONFIRMED") return { ok: false, reason: `La reserva está ${reservation.status}` };
  if (reservation.startsAt.getTime() <= now.getTime()) return { ok: false, reason: "La reserva ya ha empezado" };
  if (!reservation.whatsappOptInAt) return { ok: false, reason: "Sin permiso para WhatsApp" };
  const phone = reservation.customer.anonymizedAt ? null : reservation.customer.phone;
  if (!phone) return { ok: false, reason: "Sin teléfono" };
  const [settings, tenant] = await Promise.all([
    db.reservationSettings.findUnique({ where: { tenantId }, select: { whatsappEnabled: true, reminderEnabled: true } }),
    getSystemDb().tenant.findUnique({ where: { id: tenantId }, select: { slug: true } }),
  ]);
  if (!settings?.whatsappEnabled || !settings.reminderEnabled) return { ok: false, reason: "Recordatorio por WhatsApp desactivado" };
  if (!tenant) return { ok: false, reason: "El local ya no existe" };

  const { venue } = reservation;
  return {
    ok: true,
    message: {
      to: phone,
      template: WHATSAPP_REMINDER_TEMPLATE,
      language: "es",
      params: whatsAppReminderParams({
        venueName: venue.name,
        dayLabel: localDayLabel(reservation.startsAt, venue.timezone),
        time: toLocal(reservation.startsAt, venue.timezone).time,
        partySize: reservation.partySize,
        cancelUrl: cancelUrl(tenant.slug, tenantId, reservation.code),
      }),
    },
  };
}

export interface WhatsAppStatusUpdate {
  /** Id único del aviso de estado (n8n: `<wamid>:<estado>`). Es el que se apunta en ProcessedWebhook. */
  id: string;
  /** Id del evento del outbox que pidió el mensaje (la clave de idempotencia que recibió n8n). */
  eventId: string;
  status: WhatsAppStatus;
  /** Código de error de Meta si falló (sin datos personales). */
  errorCode?: string | undefined;
}

export type WhatsAppStatusResult = "recorded" | "duplicate" | "unknown_event";

/**
 * Estado que devuelve n8n (RES-20): queda en el historial de la reserva (`ReservationEvent`
 * `whatsapp_<estado>`). El local sale del evento del outbox que guardó la plataforma, nunca del
 * cuerpo. Un estado repetido se procesa una sola vez (ProcessedWebhook, CLAUDE.md §6.6).
 */
export async function recordWhatsAppStatus(update: WhatsAppStatusUpdate): Promise<WhatsAppStatusResult> {
  // systemDb: el evento todavía no dice de qué local es (CLAUDE.md §6.1, webhooks).
  const event = await getSystemDb().outboxEvent.findUnique({ where: { id: update.eventId }, select: { tenantId: true, type: true, payload: true } });
  const payload = event?.payload as { reservationId?: unknown } | null | undefined;
  const reservationId = typeof payload?.reservationId === "string" ? payload.reservationId : null;
  if (!event || event.type !== WHATSAPP_TEMPLATE_EVENT || !event.tenantId || !reservationId) return "unknown_event";
  const tenantId = event.tenantId;

  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    if (!(await claimWebhookEvent(tx, `n8n:${update.id}`, "n8n"))) return "duplicate";
    const reservation = await tx.reservation.findFirst({ where: { id: reservationId }, select: { id: true } });
    if (!reservation) return "unknown_event";
    await tx.reservationEvent.create({
      data: {
        tenantId,
        reservationId,
        type: `whatsapp_${update.status}`,
        data: update.errorCode ? { errorCode: update.errorCode } : {},
      },
    });
    return "recorded";
  });
}
