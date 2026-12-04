import { getSystemDb, getTenantDb, type TenantTransaction } from "@cubierto/db";
import type { EmailMessage } from "@/modules/notifications/domain/email";
import {
  guestReservationEmail,
  reviewRequestEmail,
  venueReservationEmail,
  type GuestEmailKind,
  type ReservationEmailData,
  type VenueEmailKind,
} from "@/modules/notifications/domain/templates/reservation-emails";
import { appBaseUrl } from "../infra/app-url";
import { DEFAULT_RULES } from "../domain/settings";
import {
  CANCELLABLE_STATUSES,
  deriveCancelToken,
  needsReviewRequest,
  ONLINE_SOURCES,
  RESERVATION_EVENTS,
  signReviewOptOut,
  type ReservationEventType,
  type ReservationNotice,
} from "../domain/notices";
import { toLocal } from "../domain/time";

/**
 * Avisos de reservas por el outbox (RES-03 a RES-06 y RES-19). Aquí se guarda el evento (dentro de
 * la transacción del cambio) y se preparan los emails al enviarlo. El envío lo hace el outbox de
 * `notifications` (PLT-08); el payload solo lleva el id de la reserva: los datos se leen al enviar,
 * así no se guardan datos personales en el evento.
 */

/** Secreto de los enlaces firmados (cancelar y baja del email de reseña). */
export function reservationLinkSecret(): string {
  const value = process.env.RESERVATION_LINK_SECRET ?? process.env.BETTER_AUTH_SECRET;
  if (!value) throw new Error("Falta BETTER_AUTH_SECRET (o RESERVATION_LINK_SECRET) para los enlaces de las reservas");
  return value;
}

/** RES-06: dirección del enlace para cancelar. */
export function cancelUrl(slug: string, tenantId: string, code: string): string {
  return `${appBaseUrl()}/r/${slug}/cancelar/${deriveCancelToken(reservationLinkSecret(), tenantId, code)}`;
}

/** RES-19: dirección del enlace de baja del email de reseña. */
export function reviewOptOutUrl(slug: string, tenantId: string, customerId: string): string {
  return `${appBaseUrl()}/r/${slug}/baja-resenas/${signReviewOptOut(reservationLinkSecret(), tenantId, customerId)}`;
}

/**
 * Guarda el aviso de un cambio de estado hecho desde el panel (confirmar o rechazar una PENDING,
 * cancelar), dentro de la misma transacción. Devuelve el id del evento: después del commit, la
 * acción lo envía con `after(() => dispatchOutboxEvent(id))`.
 */
export async function enqueueReservationNotice(tx: TenantTransaction, tenantId: string, reservationId: string, notice: ReservationNotice): Promise<string> {
  const event = await tx.outboxEvent.create({
    data: { tenantId, type: RESERVATION_EVENTS[notice], payload: { reservationId } },
    select: { id: true },
  });
  return event.id;
}

// ─── Preparar los emails de un evento ──────────────────────────────────────

/** Un email listo para enviar con su sufijo de clave de idempotencia (uno por destinatario). */
export interface PreparedEmail {
  key: string;
  message: EmailMessage;
}

export type PreparedNotice =
  | { ok: true; emails: PreparedEmail[] }
  /** El evento ya no sirve (reserva cancelada, sin email, baja…): queda FAILED sin reintentos. */
  | { ok: false; reason: string };

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** "viernes, 18 de diciembre" en la zona del local. */
export function localDayLabel(instant: Date, timeZone: string): string {
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone });
    dayFormatters.set(timeZone, formatter);
  }
  return formatter.format(instant);
}

function addressOf(venue: { addressLine: string | null; postalCode: string | null; city: string | null }): string | null {
  const place = [venue.postalCode, venue.city].filter(Boolean).join(" ");
  const address = [venue.addressLine, place].filter(Boolean).join(", ");
  return address || null;
}

async function loadReservation(tenantId: string, reservationId: string) {
  const db = getTenantDb(tenantId);
  const reservation = await db.reservation.findFirst({
    where: { id: reservationId },
    select: {
      id: true,
      code: true,
      status: true,
      source: true,
      startsAt: true,
      partySize: true,
      customerComment: true,
      reviewRequestedAt: true,
      customer: { select: { id: true, name: true, phone: true, email: true, reviewEmailOptOutAt: true, lastReviewRequestAt: true, anonymizedAt: true } },
      venue: { select: { name: true, phone: true, email: true, addressLine: true, postalCode: true, city: true, timezone: true, googleReviewUrl: true } },
    },
  });
  if (!reservation) return null;
  const [settings, tenant] = await Promise.all([
    db.reservationSettings.findUnique({ where: { tenantId }, select: { policyText: true, reviewRequestEnabled: true } }),
    getSystemDb().tenant.findUnique({ where: { id: tenantId }, select: { slug: true } }),
  ]);
  if (!tenant) return null;
  return { reservation, settings, slug: tenant.slug };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadReservation>>>;

function emailData({ reservation, settings, slug }: Loaded, tenantId: string): ReservationEmailData {
  const { venue } = reservation;
  return {
    venue: { name: venue.name, phone: venue.phone, email: venue.email, address: addressOf(venue) },
    dayLabel: localDayLabel(reservation.startsAt, venue.timezone),
    time: toLocal(reservation.startsAt, venue.timezone).time,
    partySize: reservation.partySize,
    code: reservation.code,
    policyText: settings?.policyText ?? DEFAULT_RULES.policyText,
    cancelUrl: CANCELLABLE_STATUSES.includes(reservation.status) ? cancelUrl(slug, tenantId, reservation.code) : null,
    bookUrl: `${appBaseUrl()}/r/${slug}`,
  };
}

/** RES-04: a quién avisa el local. El email del local; si no tiene, los OWNER del panel. */
async function venueRecipients(tenantId: string, venueEmail: string | null): Promise<string[]> {
  if (venueEmail) return [venueEmail];
  const owners = await getTenantDb(tenantId).membership.findMany({ where: { role: "OWNER", deletedAt: null }, select: { userId: true } });
  if (owners.length === 0) return [];
  const users = await getSystemDb().user.findMany({ where: { id: { in: owners.map((o) => o.userId) } }, select: { email: true } });
  return users.map((u) => u.email).filter(Boolean);
}

function guest(loaded: Loaded, tenantId: string, kind: GuestEmailKind): PreparedEmail[] {
  const to = loaded.reservation.customer.anonymizedAt ? null : loaded.reservation.customer.email;
  return to ? [{ key: "guest", message: guestReservationEmail(kind, to, emailData(loaded, tenantId)) }] : [];
}

async function venue(loaded: Loaded, tenantId: string, kind: VenueEmailKind): Promise<PreparedEmail[]> {
  const { reservation } = loaded;
  const recipients = await venueRecipients(tenantId, reservation.venue.email);
  const data = {
    ...emailData(loaded, tenantId),
    customer: {
      name: reservation.customer.name,
      phone: reservation.customer.phone,
      email: reservation.customer.email,
      comment: reservation.customerComment,
    },
    source: reservation.source,
    panelUrl: `${appBaseUrl()}/panel/reservas`,
  };
  return recipients.map((to, i) => ({ key: `venue:${i}`, message: venueReservationEmail(kind, to, data) }));
}

/** Prepara los emails de un evento de reservas al enviarlo. Vuelve a comprobar que sigue teniendo sentido. */
export async function prepareReservationNotice(type: ReservationEventType, tenantId: string, reservationId: string, now: Date): Promise<PreparedNotice> {
  const loaded = await loadReservation(tenantId, reservationId);
  if (!loaded) return { ok: false, reason: "La reserva ya no existe" };
  const { reservation } = loaded;
  const status = reservation.status;

  switch (type) {
    case RESERVATION_EVENTS.created: {
      // RES-03 y RES-04. Si ya se canceló antes de enviarse, no se manda nada.
      if (status !== "PENDING" && status !== "CONFIRMED") return { ok: false, reason: `La reserva está ${status}` };
      const pending = status === "PENDING";
      const emails = guest(loaded, tenantId, pending ? "pending" : "confirmed");
      if (ONLINE_SOURCES.includes(reservation.source)) emails.push(...(await venue(loaded, tenantId, pending ? "pending" : "created")));
      return { ok: true, emails };
    }
    case RESERVATION_EVENTS.confirmed:
      if (status !== "CONFIRMED") return { ok: false, reason: `La reserva está ${status}` };
      return { ok: true, emails: guest(loaded, tenantId, "confirmed") };
    case RESERVATION_EVENTS.rejected:
      return { ok: true, emails: guest(loaded, tenantId, "rejected") };
    case RESERVATION_EVENTS.cancelled:
      return { ok: true, emails: guest(loaded, tenantId, "cancelled") };
    case RESERVATION_EVENTS.cancelledByCustomer:
      return { ok: true, emails: [...guest(loaded, tenantId, "cancelledByCustomer"), ...(await venue(loaded, tenantId, "cancelledByCustomer"))] };
    case RESERVATION_EVENTS.reminder: {
      // RES-05: si se canceló entre medias, el evento queda FAILED sin enviarse.
      if (status !== "CONFIRMED") return { ok: false, reason: `La reserva está ${status}` };
      if (reservation.startsAt.getTime() <= now.getTime()) return { ok: false, reason: "La reserva ya ha empezado" };
      const emails = guest(loaded, tenantId, "reminder");
      return emails.length ? { ok: true, emails } : { ok: false, reason: "Sin email" };
    }
    case RESERVATION_EVENTS.reviewRequest: {
      // RES-19: el cron ya marcó la reserva; aquí se comprueba de nuevo lo que pudo cambiar (baja, enlace).
      const reviewUrl = reservation.venue.googleReviewUrl;
      if (!reviewUrl || !loaded.settings?.reviewRequestEnabled) return { ok: false, reason: "Reseñas desactivadas" };
      const { customer } = reservation;
      const stillValid = needsReviewRequest({ status, reviewRequestedAt: null, customer: { ...customer, lastReviewRequestAt: null } }, now);
      if (!stillValid || !customer.email) return { ok: false, reason: "El cliente no debe recibirlo" };
      const message = reviewRequestEmail(customer.email, {
        venue: { name: reservation.venue.name, phone: reservation.venue.phone, email: reservation.venue.email, address: addressOf(reservation.venue) },
        firstName: customer.name.split(/\s+/)[0] ?? customer.name,
        visitDayLabel: localDayLabel(reservation.startsAt, reservation.venue.timezone),
        reviewUrl,
        optOutUrl: reviewOptOutUrl(loaded.slug, tenantId, customer.id),
      });
      return { ok: true, emails: [{ key: "guest", message }] };
    }
  }
}
