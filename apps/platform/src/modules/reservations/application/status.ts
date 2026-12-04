import { getTenantDb, type ReservationStatus } from "@cubierto/db";
import { canTransition, counterChange, noticeFor, type StatusNotice } from "../domain/status";

/**
 * RES-08: cambios de estado desde la sala (Confirmar, Sentar, Completar, No presentado, Cancelar).
 * Cada cambio, en una transacción: se comprueba la transición (03-reservas §5), se guarda el estado,
 * se crea un `ReservationEvent` y se ajustan los contadores de la ficha del cliente (RES-13).
 * Ninguno de estos cambios ocupa plazas nuevas (PENDING ya contaba), así que no hace falta el
 * cerrojo del día; pasar de la lista de espera a confirmada sí lo necesita (`waitlist.ts`).
 */

export type ChangeStatusResult =
  | { ok: true; notice: StatusNotice | null }
  | { ok: false; code: "NOT_FOUND" | "INVALID_TRANSITION" };

export async function changeReservationStatus(
  tenantId: string,
  actorUserId: string,
  reservationId: string,
  to: ReservationStatus,
  now = new Date(),
): Promise<ChangeStatusResult> {
  if (to === "WAITLIST") return { ok: false, code: "INVALID_TRANSITION" };
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const current = await tx.reservation.findUnique({ where: { id: reservationId }, select: { status: true, customerId: true } });
    if (!current) return { ok: false, code: "NOT_FOUND" };
    // Pasar de la lista de espera a confirmada vuelve a mirar la capacidad: va por `confirmFromWaitlist`.
    if (current.status === "WAITLIST" && to === "CONFIRMED") return { ok: false, code: "INVALID_TRANSITION" };
    if (!canTransition(current.status, to)) return { ok: false, code: "INVALID_TRANSITION" };

    // La condición sobre el estado anterior evita que dos toques a la vez cambien la reserva dos veces.
    const updated = await tx.reservation.updateMany({
      where: { id: reservationId, status: current.status },
      data: {
        status: to,
        ...(to === "CONFIRMED" ? { confirmedAt: now } : {}),
        ...(to.startsWith("CANCELLED") ? { cancelledAt: now } : {}),
      },
    });
    if (updated.count === 0) return { ok: false, code: "INVALID_TRANSITION" };

    await tx.reservationEvent.create({
      data: { tenantId, reservationId, type: "status_changed", actorUserId, data: { from: current.status, to } },
    });
    const counters = counterChange(to);
    if (Object.keys(counters).length) await tx.customer.update({ where: { id: current.customerId }, data: counters });

    const notice = noticeFor(current.status, to);
    // RES-03: aquí se guarda el aviso al comensal en el outbox (enqueueReservationNotice), dentro de
    // esta transacción; la acción lo despacha después del commit.
    return { ok: true, notice };
  });
}

/** RES-08: notas internas del personal en una reserva (≤ 500). */
export async function setStaffNotes(tenantId: string, actorUserId: string, reservationId: string, notes: string | null): Promise<boolean> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const updated = await tx.reservation.updateMany({ where: { id: reservationId }, data: { staffNotes: notes } });
    if (updated.count === 0) return false;
    await tx.reservationEvent.create({ data: { tenantId, reservationId, type: "edited", actorUserId, data: { field: "staffNotes" } } });
    return true;
  });
}

/**
 * RES-08: asignar una mesa (opcional) a una reserva. Sustituye las que tuviera; `tableId` null la
 * deja sin mesa. Varias mesas juntas llegan con el plano (RES-17).
 */
export async function assignTable(tenantId: string, actorUserId: string, reservationId: string, tableId: string | null): Promise<boolean> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const reservation = await tx.reservation.findUnique({ where: { id: reservationId }, select: { id: true } });
    if (!reservation) return false;
    if (tableId && !(await tx.table.findFirst({ where: { id: tableId, active: true }, select: { id: true } }))) return false;
    await tx.reservationTable.deleteMany({ where: { reservationId } });
    if (tableId) await tx.reservationTable.create({ data: { tenantId, reservationId, tableId } });
    await tx.reservationEvent.create({ data: { tenantId, reservationId, type: "edited", actorUserId, data: { field: "tables", tableIds: tableId ? [tableId] : [] } } });
    return true;
  });
}
