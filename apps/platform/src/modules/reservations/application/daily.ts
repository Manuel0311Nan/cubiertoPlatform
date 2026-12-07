import { getSystemDb, getTenantDb } from "@cubierto/db";
import { usableModules } from "@/modules/tenancy/domain/modules";
import {
  dailyTargets,
  needsReminder,
  needsReviewRequest,
  RESERVATION_EVENTS,
  reminderEventId,
  REVIEW_REQUEST_COOLDOWN_DAYS,
  reviewRequestEventId,
  VISITED_STATUSES,
} from "../domain/notices";
import { localToday } from "../domain/time";
import { dayBounds } from "./day";
import { createWhatsAppReminders } from "./whatsapp";

/**
 * Tareas diarias de reservas, desde `/api/cron/daily` (PLT-08, punto 3):
 * - RES-05: recordatorio de las reservas CONFIRMED de mañana (fecha del local).
 * - RES-20: además, por WhatsApp a quien marcó la casilla, hasta el cupo del mes.
 * - RES-19: email de reseña de las reservas SEATED o COMPLETED de ayer.
 * Solo crean eventos del outbox; los envía el barrido que hace la misma ruta justo después.
 * Ejecutarlo dos veces el mismo día no duplica nada: los recordatorios tienen un id fijo y las
 * reseñas quedan marcadas en la reserva (`reviewRequestedAt`) en la misma transacción.
 */

export interface ReservationDailyResult {
  tenants: number;
  reminders: number;
  whatsappReminders: number;
  reviewRequests: number;
  /** Locales en los que algo falló; los demás siguen. */
  failedTenants: string[];
}

/** Locales con reservas contratadas y activos. Recorre todos: systemDb (CLAUDE.md §6.1). */
async function reservationTenants(): Promise<string[]> {
  const tenants = await getSystemDb().tenant.findMany({
    where: { deletedAt: null, status: "ACTIVE" },
    select: { id: true, modules: { select: { module: true, status: true } } },
  });
  return tenants.filter((t) => usableModules(t.modules).includes("RESERVATIONS")).map((t) => t.id);
}

/** Error interno para deshacer la transacción de una reseña que otro proceso ya se llevó. */
class AlreadyTaken extends Error {}

export async function runReservationDailyTasksForTenant(
  tenantId: string,
  now: Date,
): Promise<{ reminders: number; whatsappReminders: number; reviewRequests: number }> {
  const db = getTenantDb(tenantId);
  const venue = await db.venue.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true, timezone: true, googleReviewUrl: true } });
  if (!venue) return { reminders: 0, whatsappReminders: 0, reviewRequests: 0 };
  const settings = await db.reservationSettings.findUnique({
    where: { tenantId },
    select: { reminderEnabled: true, reviewRequestEnabled: true, whatsappEnabled: true },
  });
  const { reminderDate, reviewDate } = dailyTargets(localToday(venue.timezone, now));

  // RES-05
  let reminders = 0;
  if (settings?.reminderEnabled ?? true) {
    const { start, end } = dayBounds(reminderDate, venue.timezone);
    const tomorrow = await db.reservation.findMany({
      where: { venueId: venue.id, status: "CONFIRMED", startsAt: { gte: start, lt: end }, customer: { email: { not: null }, anonymizedAt: null } },
      select: { id: true, status: true, startsAt: true, createdAt: true },
    });
    const ids = tomorrow.filter(needsReminder).map((r) => r.id);
    if (ids.length) {
      const created = await db.outboxEvent.createMany({
        data: ids.map((reservationId) => ({ id: reminderEventId(reservationId), tenantId, type: RESERVATION_EVENTS.reminder, payload: { reservationId } })),
        skipDuplicates: true,
      });
      reminders = created.count;
    }
  }

  // RES-20: el WhatsApp va con el recordatorio por email, no en su lugar.
  let whatsappReminders = 0;
  if ((settings?.reminderEnabled ?? true) && settings?.whatsappEnabled) {
    whatsappReminders = await createWhatsAppReminders(tenantId, venue, reminderDate, now);
  }

  // RES-19
  let reviewRequests = 0;
  if (settings?.reviewRequestEnabled && venue.googleReviewUrl) {
    const { start, end } = dayBounds(reviewDate, venue.timezone);
    const yesterday = await db.reservation.findMany({
      where: { venueId: venue.id, status: { in: [...VISITED_STATUSES] }, reviewRequestedAt: null, startsAt: { gte: start, lt: end } },
      orderBy: { startsAt: "asc" },
      select: {
        id: true,
        status: true,
        reviewRequestedAt: true,
        customerId: true,
        customer: { select: { email: true, reviewEmailOptOutAt: true, lastReviewRequestAt: true, anonymizedAt: true } },
      },
    });
    const cooldownStart = new Date(now.getTime() - REVIEW_REQUEST_COOLDOWN_DAYS * 86_400_000);
    const seen = new Set<string>();
    for (const reservation of yesterday) {
      // Un cliente con dos reservas ayer recibe un solo email.
      if (seen.has(reservation.customerId) || !needsReviewRequest(reservation, now)) continue;
      seen.add(reservation.customerId);
      try {
        await db.$tenantTransaction(async (tx) => {
          // Condicionales: si otro proceso se adelantó (con esta reserva o con otra del mismo cliente), no hay segundo email.
          const customer = await tx.customer.updateMany({
            where: { id: reservation.customerId, reviewEmailOptOutAt: null, OR: [{ lastReviewRequestAt: null }, { lastReviewRequestAt: { lte: cooldownStart } }] },
            data: { lastReviewRequestAt: now },
          });
          const marked = await tx.reservation.updateMany({ where: { id: reservation.id, reviewRequestedAt: null }, data: { reviewRequestedAt: now } });
          if (customer.count === 0 || marked.count === 0) throw new AlreadyTaken();
          await tx.outboxEvent.create({
            data: { id: reviewRequestEventId(reservation.id), tenantId, type: RESERVATION_EVENTS.reviewRequest, payload: { reservationId: reservation.id } },
          });
        });
        reviewRequests += 1;
      } catch (error) {
        if (!(error instanceof AlreadyTaken)) throw error;
      }
    }
  }
  return { reminders, whatsappReminders, reviewRequests };
}

/** Todas las tareas diarias de reservas. No lanza por un local: lo apunta y sigue con el resto. */
export async function runReservationDailyTasks(now = new Date(), onTenantError?: (tenantId: string, error: unknown) => void): Promise<ReservationDailyResult> {
  const result: ReservationDailyResult = { tenants: 0, reminders: 0, whatsappReminders: 0, reviewRequests: 0, failedTenants: [] };
  for (const tenantId of await reservationTenants()) {
    result.tenants += 1;
    try {
      const done = await runReservationDailyTasksForTenant(tenantId, now);
      result.reminders += done.reminders;
      result.whatsappReminders += done.whatsappReminders;
      result.reviewRequests += done.reviewRequests;
    } catch (error) {
      result.failedTenants.push(tenantId);
      onTenantError?.(tenantId, error);
    }
  }
  return result;
}
