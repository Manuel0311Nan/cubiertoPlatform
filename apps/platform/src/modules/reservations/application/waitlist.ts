import { getTenantDb } from "@cubierto/db";
import { computeAvailability, findSlot, nearestAvailable, type Slot } from "../domain/availability";
import { hashCancelToken } from "../domain/codes";
import { deriveCancelToken } from "../domain/notices";
import { durationFor } from "../domain/settings";
import { toLocal } from "../domain/time";
import { readReservationConfig, whatsAppOptInAllowed } from "./config";
import { lockDay, uniqueCode, upsertCustomer } from "./create-reservation";
import { dayBounds, readDay } from "./day";
import { enqueueReservationNotice, reservationLinkSecret } from "./notices";

/**
 * RES-10 · lista de espera. El comensal se apunta a un turno de un día con su hora preferida
 * (`WAITLIST`, no ocupa plazas). El personal la convierte en reserva confirmada, volviendo a mirar
 * la capacidad con el cerrojo del día (RES-12), o la descarta. Sin avisos automáticos de hueco
 * liberado en el MVP.
 */

export interface WaitlistRequest {
  date: string;
  shiftId: string;
  time: string;
  partySize: number;
  name: string;
  phone: string;
  email: string;
  comment: string | null;
  marketingConsent: boolean;
  /** RES-19: marcó "No quiero recibir el email para dejar mi opinión". */
  reviewOptOut?: boolean;
  /** RES-20: marcó "Recordármelo también por WhatsApp". */
  whatsappOptIn?: boolean;
  source: "WEB" | "WIDGET";
}

export type JoinWaitlistResult =
  | { ok: true; id: string }
  /** Turno que no abre ese día, hora que no es del turno, grupo grande o día fuera de plazo. */
  | { ok: false; code: "SLOT_UNAVAILABLE" | "LARGE_GROUP" }
  /** Ya está en la lista para ese turno y ese día con el mismo teléfono. */
  | { ok: false; code: "ALREADY_WAITING" };

export async function joinWaitlist(tenantId: string, input: WaitlistRequest, now = new Date()): Promise<JoinWaitlistResult> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const config = await readReservationConfig(tx, tenantId);
    const { venue, rules } = config;
    if (input.partySize > rules.maxOnlinePartySize) return { ok: false, code: "LARGE_GROUP" };
    const day = await readDay(tx, venue.id, input.date, venue.timezone);
    // Las mismas reglas que una reserva (día abierto, antelación, plazo); da igual si está lleno.
    const availability = computeAvailability({
      date: input.date,
      partySize: input.partySize,
      now,
      timeZone: venue.timezone,
      rules,
      shifts: config.shifts,
      closures: day.closures,
      bookings: day.bookings,
    });
    const slot = findSlot(availability, input.time);
    if (!slot || slot.shiftId !== input.shiftId) return { ok: false, code: "SLOT_UNAVAILABLE" };

    const { start, end } = dayBounds(input.date, venue.timezone);
    const waiting = await tx.reservation.count({
      where: { venueId: venue.id, shiftId: input.shiftId, status: "WAITLIST", startsAt: { gte: start, lt: end }, customer: { phone: input.phone } },
    });
    if (waiting > 0) return { ok: false, code: "ALREADY_WAITING" };

    const customerId = await upsertCustomer(tx, tenantId, input, now);
    const code = await uniqueCode(tx);
    const reservation = await tx.reservation.create({
      data: {
        tenantId,
        venueId: venue.id,
        code,
        customerId,
        startsAt: slot.startsAt,
        durationMinutes: availability.status === "ok" ? availability.durationMinutes : durationFor(input.partySize, rules.durationByPartySize),
        partySize: input.partySize,
        status: "WAITLIST",
        source: input.source,
        customerComment: input.comment,
        shiftId: input.shiftId,
        whatsappOptInAt: input.whatsappOptIn && whatsAppOptInAllowed(config) ? now : null,
        // El enlace para cancelar llega con el email de confirmación (RES-03); el token se deriva del código (RES-06).
        cancelTokenHash: hashCancelToken(deriveCancelToken(reservationLinkSecret(), tenantId, code)),
      },
      select: { id: true },
    });
    await tx.reservationEvent.create({ data: { tenantId, reservationId: reservation.id, type: "created", data: { source: input.source, status: "WAITLIST" } } });
    return { ok: true, id: reservation.id };
  });
}

export type ConfirmWaitlistResult =
  | { ok: true; notice: "confirmed"; noticeEventId: string }
  | { ok: false; code: "NOT_FOUND" | "INVALID_TRANSITION" | "SLOT_UNAVAILABLE" }
  | { ok: false; code: "SLOT_FULL"; alternatives: Slot[] };

/**
 * RES-10 y RES-12: pasar de la lista de espera a confirmada a una hora (la que pidió u otra del
 * mismo día). En una transacción con el cerrojo del día; `force` (solo OWNER) como en RES-09.
 */
export async function confirmFromWaitlist(
  tenantId: string,
  actorUserId: string,
  reservationId: string,
  time: string,
  force: boolean,
  now = new Date(),
): Promise<ConfirmWaitlistResult> {
  return getTenantDb(tenantId).$tenantTransaction(
    async (tx) => {
      const config = await readReservationConfig(tx, tenantId);
      const { venue } = config;
      const current = await tx.reservation.findUnique({
        where: { id: reservationId },
        select: { status: true, startsAt: true, partySize: true, venueId: true },
      });
      if (!current) return { ok: false, code: "NOT_FOUND" };
      if (current.status !== "WAITLIST") return { ok: false, code: "INVALID_TRANSITION" };

      const date = toLocal(current.startsAt, venue.timezone).date;
      await lockDay(tx, current.venueId, date);
      const day = await readDay(tx, current.venueId, date, venue.timezone);
      const availability = computeAvailability({
        date,
        partySize: current.partySize,
        now,
        timeZone: venue.timezone,
        rules: config.rules,
        shifts: config.shifts,
        closures: day.closures,
        bookings: day.bookings,
        ignoreOnlineLimits: true,
      });
      const slot = findSlot(availability, time);
      if (!slot) return { ok: false, code: "SLOT_UNAVAILABLE" };
      const forced = !slot.available && force;
      if (!slot.available && !forced) return { ok: false, code: "SLOT_FULL", alternatives: nearestAvailable(availability, slot.startsAt) };

      await tx.reservation.update({
        where: { id: reservationId },
        data: {
          status: "CONFIRMED",
          confirmedAt: now,
          startsAt: slot.startsAt,
          shiftId: slot.shiftId,
          durationMinutes: availability.status === "ok" ? availability.durationMinutes : undefined,
        },
      });
      await tx.reservationEvent.create({
        data: {
          tenantId,
          reservationId,
          type: "status_changed",
          actorUserId,
          data: { from: "WAITLIST", to: "CONFIRMED", time, ...(forced ? { forced: true } : {}) },
        },
      });
      // RES-03: aviso "confirmada" al comensal, en el outbox dentro de esta transacción.
      const noticeEventId = await enqueueReservationNotice(tx, tenantId, reservationId, "confirmed");
      return { ok: true, notice: "confirmed", noticeEventId };
    },
    { timeout: 15_000 },
  );
}
