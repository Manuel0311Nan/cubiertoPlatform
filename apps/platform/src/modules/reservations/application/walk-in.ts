import { getTenantDb } from "@cubierto/db";
import { generateCancelToken, hashCancelToken } from "../domain/codes";
import { durationFor } from "../domain/settings";
import { shiftForWalkIn } from "../domain/staff";
import { toLocal } from "../domain/time";
import { readReservationConfig } from "./config";
import { uniqueCode, upsertCustomer } from "./create-reservation";

/**
 * RES-09 · walk-in: alta rápida de un grupo que entra sin reserva. Solo personas y, si se quiere,
 * nombre; queda directamente `SEATED` a la hora actual. Las personas ya están en el local, así que
 * no se comprueba la capacidad (sí cuentan para las reservas que lleguen después). Sin email ni
 * outbox: no hay a quién avisar.
 */

export type WalkInResult = { ok: true; id: string } | { ok: false; code: "NO_SHIFT" };

export async function createWalkIn(
  tenantId: string,
  actorUserId: string,
  input: { partySize: number; name: string | null },
  now = new Date(),
): Promise<WalkInResult> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const config = await readReservationConfig(tx, tenantId);
    const durationMinutes = durationFor(input.partySize, config.rules.durationByPartySize);
    const local = toLocal(now, config.venue.timezone);
    const shift = shiftForWalkIn(config.shifts, local.date, local.time, durationMinutes);
    if (!shift) return { ok: false, code: "NO_SHIFT" };

    // Sin teléfono: una ficha nueva cada vez, que no sale en la lista de clientes (RES-13).
    const customerId = await upsertCustomer(tx, tenantId, { name: input.name ?? "", phone: null, email: null, marketingConsent: false }, now);
    await tx.customer.update({ where: { id: customerId }, data: { visitCount: { increment: 1 } } });
    const startsAt = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    const reservation = await tx.reservation.create({
      data: {
        tenantId,
        venueId: config.venue.id,
        code: await uniqueCode(tx),
        customerId,
        startsAt,
        durationMinutes,
        partySize: input.partySize,
        status: "SEATED",
        source: "WALK_IN",
        shiftId: shift.id,
        // No hay enlace para cancelar, pero la columna es obligatoria y única: un hash que nadie conoce.
        cancelTokenHash: hashCancelToken(generateCancelToken()),
        confirmedAt: now,
      },
      select: { id: true },
    });
    await tx.reservationEvent.create({
      data: { tenantId, reservationId: reservation.id, type: "created", actorUserId, data: { source: "WALK_IN", status: "SEATED" } },
    });
    return { ok: true, id: reservation.id };
  });
}
