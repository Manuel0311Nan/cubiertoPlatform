import { getTenantDb } from "@cubierto/db";
import { hashCancelToken } from "../domain/codes";
import { canCancelOnline, CANCELLABLE_STATUSES, RESERVATION_EVENTS } from "../domain/notices";
import { DEFAULT_RULES } from "../domain/settings";
import { toLocal } from "../domain/time";
import { localDayLabel } from "./notices";

/**
 * RES-06: cancelar desde el enlace del email. El local sale del slug de la dirección (CLAUDE.md
 * §6.3) y la reserva, del hash del token dentro de ese local: un token de otro local o de otra
 * reserva no encuentra nada. Un token ya usado o inválido no muestra ningún dato.
 */

/** Lo justo para la página: nada del comensal salvo lo que ya ve en su email. */
export type CancelView =
  | { state: "invalid" }
  | {
      state: "cancellable" | "too_late";
      venueName: string;
      venuePhone: string | null;
      dayLabel: string;
      time: string;
      partySize: number;
      code: string;
    };

/** Un token bien formado: 43 caracteres base64url (HMAC-SHA256). Lo demás ni se busca. */
export function isCancelTokenShape(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

async function findByToken(tenantId: string, token: string) {
  if (!isCancelTokenShape(token)) return null;
  return getTenantDb(tenantId).reservation.findFirst({
    where: { cancelTokenHash: hashCancelToken(token) },
    select: {
      id: true,
      code: true,
      status: true,
      startsAt: true,
      partySize: true,
      venue: { select: { name: true, phone: true, timezone: true } },
    },
  });
}

async function cutoffMinutes(tenantId: string): Promise<number> {
  const settings = await getTenantDb(tenantId).reservationSettings.findUnique({ where: { tenantId }, select: { cancellationCutoffMinutes: true } });
  return settings?.cancellationCutoffMinutes ?? DEFAULT_RULES.cancellationCutoffMinutes;
}

export async function getCancelView(tenantId: string, token: string, now = new Date()): Promise<CancelView> {
  const reservation = await findByToken(tenantId, token);
  if (!reservation || !CANCELLABLE_STATUSES.includes(reservation.status)) return { state: "invalid" };
  const { venue } = reservation;
  return {
    state: canCancelOnline(reservation, await cutoffMinutes(tenantId), now) ? "cancellable" : "too_late",
    venueName: venue.name,
    venuePhone: venue.phone,
    dayLabel: localDayLabel(reservation.startsAt, venue.timezone),
    time: toLocal(reservation.startsAt, venue.timezone).time,
    partySize: reservation.partySize,
    code: reservation.code,
  };
}

export type CancelResult = { ok: true; noticeEventId: string } | { ok: false; code: "INVALID" | "TOO_LATE" };

/**
 * Cancela, libera la capacidad (el estado deja de contar, RES-12) y guarda en la misma transacción
 * el aviso al comensal y al local. Dos clics seguidos: el segundo ya no encuentra la reserva activa.
 */
export async function cancelReservationByToken(tenantId: string, token: string, now = new Date()): Promise<CancelResult> {
  const reservation = await findByToken(tenantId, token);
  if (!reservation || !CANCELLABLE_STATUSES.includes(reservation.status)) return { ok: false, code: "INVALID" };
  if (!canCancelOnline(reservation, await cutoffMinutes(tenantId), now)) return { ok: false, code: "TOO_LATE" };

  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const { count } = await tx.reservation.updateMany({
      where: { id: reservation.id, status: { in: [...CANCELLABLE_STATUSES] } },
      data: { status: "CANCELLED_BY_CUSTOMER", cancelledAt: now },
    });
    if (count === 0) return { ok: false, code: "INVALID" } as const;
    await tx.reservationEvent.create({
      data: { tenantId, reservationId: reservation.id, type: "status_changed", data: { from: reservation.status, to: "CANCELLED_BY_CUSTOMER", by: "customer" } },
    });
    const event = await tx.outboxEvent.create({
      data: { tenantId, type: RESERVATION_EVENTS.cancelledByCustomer, payload: { reservationId: reservation.id } },
      select: { id: true },
    });
    return { ok: true, noticeEventId: event.id } as const;
  });
}
