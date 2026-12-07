import { randomUUID } from "node:crypto";
import { getTenantDb, type ReservationSource, type ReservationStatus, type TenantTransaction } from "@cubierto/db";
import { CAPACITY_STATUSES, computeAvailability, findSlot, nearestAvailable, type Slot } from "../domain/availability";
import { MAX_ACTIVE_PER_PHONE_PER_DAY } from "../domain/booking";
import { generateReservationCode, hashCancelToken } from "../domain/codes";
import { deriveCancelToken, RESERVATION_EVENTS } from "../domain/notices";
import { readReservationConfig, whatsAppOptInAllowed } from "./config";
import { dayBounds, readDay } from "./day";
import { reservationLinkSecret } from "./notices";

/**
 * RES-02 y RES-12: crear una reserva sin overbooking. En una única transacción:
 * 1. `pg_advisory_xact_lock` con una clave de (establecimiento, fecha del local): dos reservas del
 *    mismo día del mismo local se hacen una detrás de otra;
 * 2. se vuelve a leer la ocupación del día y se recalcula la disponibilidad;
 * 3. se inserta si cabe o se devuelve `SLOT_FULL` con huecos cercanos.
 * El aviso por email sale por el outbox (CLAUDE.md §6.5): nunca dentro de la transacción.
 */

export const RESERVATION_CREATED_EVENT = RESERVATION_EVENTS.created;

export interface NewReservation {
  date: string;
  time: string;
  partySize: number;
  name: string;
  phone: string;
  email: string | null;
  comment: string | null;
  marketingConsent: boolean;
  /** RES-19: marcó "No quiero recibir el email para dejar mi opinión". */
  reviewOptOut?: boolean;
  /** RES-20: marcó "Recordármelo también por WhatsApp". Solo cuenta si el local lo ofrece. */
  whatsappOptIn?: boolean;
  source: ReservationSource;
  /** Notas internas del personal (RES-09). */
  staffNotes?: string | null;
}

/**
 * RES-09: reserva apuntada por el personal. Sin el tope de grupo online, sin la antelación mínima
 * y sin el límite por teléfono de RES-14; entra confirmada. `force` (solo OWNER, lo comprueba la
 * acción) la guarda aunque el hueco esté lleno y lo deja registrado en `ReservationEvent`.
 */
export interface StaffBooking {
  actorUserId: string;
  force: boolean;
}

export interface CreatedReservation {
  id: string;
  code: string;
  status: ReservationStatus;
  startsAt: Date;
  durationMinutes: number;
  partySize: number;
}

export type CreateReservationResult =
  /** `noticeEventId`: el aviso del outbox (RES-03, RES-04); enviarlo tras el commit con `after()`. */
  | { ok: true; reservation: CreatedReservation; noticeEventId: string }
  /** El hueco se llenó entre la consulta y la reserva (RES-02). */
  | { ok: false; code: "SLOT_FULL"; alternatives: Slot[] }
  /** Esa hora no se ofrece ese día: cerrado, fuera de turno, ya pasada o demasiado lejos. */
  | { ok: false; code: "SLOT_UNAVAILABLE" }
  /** Grupo mayor que el máximo online (RES-01). */
  | { ok: false; code: "LARGE_GROUP"; maxOnlinePartySize: number }
  /** RES-14: el mismo teléfono ya tiene 2 reservas activas ese día. */
  | { ok: false; code: "PHONE_LIMIT" };

/** Clave del cerrojo: entero de 64 bits a partir del texto, calculado por PostgreSQL. */
export async function lockDay(tx: TenantTransaction, venueId: string, date: string): Promise<void> {
  const key = `reservations:${venueId}:${date}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function upsertCustomer(
  tx: TenantTransaction,
  tenantId: string,
  input: { name: string; phone: string | null; email: string | null; marketingConsent: boolean; reviewOptOut?: boolean },
  now: Date,
): Promise<string> {
  // ON CONFLICT: dos reservas a la vez del mismo teléfono en días distintos no chocan.
  // Se conservan el nombre y el email que ya tenía la ficha (el personal puede haberlos corregido).
  // Sin teléfono (un walk-in) no hay conflicto posible: siempre es una ficha nueva.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "Customer" ("id", "tenantId", "name", "phone", "email", "marketingConsentAt", "reviewEmailOptOutAt", "createdAt", "updatedAt")
    VALUES (${randomUUID()}, ${tenantId}, ${input.name}, ${input.phone}, ${input.email},
            ${input.marketingConsent ? now : null}, ${input.reviewOptOut ? now : null}, ${now}, ${now})
    ON CONFLICT ("tenantId", "phone") DO UPDATE SET
      "email" = COALESCE("Customer"."email", EXCLUDED."email"),
      "marketingConsentAt" = COALESCE("Customer"."marketingConsentAt", EXCLUDED."marketingConsentAt"),
      "reviewEmailOptOutAt" = COALESCE("Customer"."reviewEmailOptOutAt", EXCLUDED."reviewEmailOptOutAt"),
      "updatedAt" = EXCLUDED."updatedAt"
    RETURNING "id"`;
  return rows[0]!.id;
}

export async function uniqueCode(tx: TenantTransaction): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateReservationCode();
    if (!(await tx.reservation.findFirst({ where: { code }, select: { id: true } }))) return code;
  }
  throw new Error("No se ha encontrado un código de reserva libre");
}

export async function createReservation(
  tenantId: string,
  input: NewReservation,
  now = new Date(),
  staff?: StaffBooking,
): Promise<CreateReservationResult> {
  const db = getTenantDb(tenantId);
  return db.$tenantTransaction(
    async (tx) => {
      const config = await readReservationConfig(tx, tenantId);
      const { venue, rules } = config;

      await lockDay(tx, venue.id, input.date);
      const day = await readDay(tx, venue.id, input.date, venue.timezone);
      const availability = computeAvailability({
        date: input.date,
        partySize: input.partySize,
        now,
        timeZone: venue.timezone,
        rules,
        shifts: config.shifts,
        closures: day.closures,
        bookings: day.bookings,
        ignoreOnlineLimits: Boolean(staff),
      });
      if (availability.status === "large_group") return { ok: false, code: "LARGE_GROUP", maxOnlinePartySize: availability.maxOnlinePartySize };
      const slot = findSlot(availability, input.time);
      if (!slot) return { ok: false, code: "SLOT_UNAVAILABLE" };
      const forced = !slot.available && Boolean(staff?.force);
      if (!slot.available && !forced) return { ok: false, code: "SLOT_FULL", alternatives: nearestAvailable(availability, slot.startsAt) };

      if (!staff) {
        const { start, end } = dayBounds(input.date, venue.timezone);
        const sameDay = await tx.reservation.count({
          where: {
            venueId: venue.id,
            status: { in: [...CAPACITY_STATUSES] },
            startsAt: { gte: start, lt: end },
            customer: { phone: input.phone },
          },
        });
        if (sameDay >= MAX_ACTIVE_PER_PHONE_PER_DAY) return { ok: false, code: "PHONE_LIMIT" };
      }

      const customerId = await upsertCustomer(tx, tenantId, input, now);
      const status: ReservationStatus = staff || rules.autoConfirm ? "CONFIRMED" : "PENDING";
      const code = await uniqueCode(tx);
      // RES-06: el token se deriva del local y el código; solo se guarda su hash (ver domain/notices).
      const cancelToken = deriveCancelToken(reservationLinkSecret(), tenantId, code);
      const durationMinutes = availability.status === "ok" ? availability.durationMinutes : 0;
      const reservation = await tx.reservation.create({
        data: {
          tenantId,
          venueId: venue.id,
          code,
          customerId,
          startsAt: slot.startsAt,
          durationMinutes,
          partySize: input.partySize,
          status,
          source: input.source,
          customerComment: input.comment,
          staffNotes: input.staffNotes ?? null,
          shiftId: slot.shiftId,
          cancelTokenHash: hashCancelToken(cancelToken),
          confirmedAt: status === "CONFIRMED" ? now : null,
          whatsappOptInAt: input.whatsappOptIn && whatsAppOptInAllowed(config) ? now : null,
        },
        select: { id: true, code: true, status: true, startsAt: true, durationMinutes: true, partySize: true },
      });
      await tx.reservationEvent.create({
        data: {
          tenantId,
          reservationId: reservation.id,
          type: "created",
          actorUserId: staff?.actorUserId ?? null,
          // RES-09: una reserva forzada por encima de la capacidad queda registrada.
          data: { source: input.source, status, ...(forced ? { forced: true } : {}) },
        },
      });
      // RES-03 y RES-04: emails al comensal y al local. Solo el id: los datos se leen al enviar.
      const notice = await tx.outboxEvent.create({
        data: { tenantId, type: RESERVATION_CREATED_EVENT, payload: { reservationId: reservation.id } },
        select: { id: true },
      });
      return { ok: true, reservation, noticeEventId: notice.id };
    },
    { timeout: 15_000 },
  );
}
