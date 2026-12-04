import { getTenantDb, type Prisma } from "@cubierto/db";
import { CAPACITY_STATUSES, overCapacity } from "../domain/availability";
import type { ReservationRules } from "../domain/settings";
import { MAX_SHIFTS, type ShiftInput } from "../domain/shifts";
import { isLocalDate, localToday, toLocal } from "../domain/time";
import { getReservationConfig } from "./config";

/**
 * RES-11: el OWNER configura turnos, capacidades, duraciones, antelaciones, cierres de un turno y
 * el texto de su política. Cambiar la capacidad nunca cancela reservas: si alguna queda por encima,
 * se avisa con cuáles. Los permisos (solo OWNER y módulo activo) los comprueban las acciones.
 */

export async function saveRules(tenantId: string, rules: ReservationRules): Promise<void> {
  const { venue } = await getReservationConfig(tenantId);
  const data = {
    autoConfirm: rules.autoConfirm,
    minAdvanceMinutes: rules.minAdvanceMinutes,
    maxAdvanceDays: rules.maxAdvanceDays,
    maxOnlinePartySize: rules.maxOnlinePartySize,
    durationByPartySize: rules.durationByPartySize as unknown as Prisma.InputJsonArray,
    cancellationCutoffMinutes: rules.cancellationCutoffMinutes,
    policyText: rules.policyText,
  };
  await getTenantDb(tenantId).reservationSettings.upsert({
    where: { tenantId },
    create: { tenantId, venueId: venue.id, ...data },
    update: data,
  });
}

/** Reserva que queda por encima de los límites de su turno tras un cambio. */
export interface OverCapacityReservation {
  date: string;
  time: string;
  partySize: number;
  code: string;
}

/** RES-11: reservas futuras del turno que ya no cabrían con sus límites actuales. */
export async function findOverCapacity(tenantId: string, shiftId: string, now = new Date()): Promise<OverCapacityReservation[]> {
  const db = getTenantDb(tenantId);
  const { venue } = await getReservationConfig(tenantId);
  const shift = await db.shift.findFirst({ where: { id: shiftId, deletedAt: null }, select: { maxCoversPerSlot: true, maxConcurrentCovers: true } });
  if (!shift) return [];
  const reservations = await db.reservation.findMany({
    where: { shiftId, status: { in: [...CAPACITY_STATUSES] }, startsAt: { gte: now } },
    select: { code: true, startsAt: true, durationMinutes: true, partySize: true, createdAt: true },
  });
  const byDay = new Map<string, typeof reservations>();
  for (const r of reservations) {
    const { date } = toLocal(r.startsAt, venue.timezone);
    byDay.set(date, [...(byDay.get(date) ?? []), r]);
  }
  return [...byDay.values()]
    .flatMap((day) => overCapacity(shift, day))
    .map((r) => ({ ...toLocal(r.startsAt, venue.timezone), partySize: r.partySize, code: r.code }))
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

export type ShiftResult = { ok: true; shiftId: string; overCapacity: OverCapacityReservation[] } | { ok: false; code: "TOO_MANY_SHIFTS" | "NOT_FOUND" };

export async function createShift(tenantId: string, input: ShiftInput): Promise<ShiftResult> {
  const { venue } = await getReservationConfig(tenantId);
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const count = await tx.shift.count({ where: { venueId: venue.id, deletedAt: null } });
    if (count >= MAX_SHIFTS) return { ok: false, code: "TOO_MANY_SHIFTS" };
    const shift = await tx.shift.create({ data: { tenantId, venueId: venue.id, position: count, ...input }, select: { id: true } });
    return { ok: true, shiftId: shift.id, overCapacity: [] };
  });
}

export async function updateShift(tenantId: string, shiftId: string, input: ShiftInput, now = new Date()): Promise<ShiftResult> {
  const { count } = await getTenantDb(tenantId).shift.updateMany({ where: { id: shiftId, deletedAt: null }, data: input });
  if (count === 0) return { ok: false, code: "NOT_FOUND" };
  return { ok: true, shiftId, overCapacity: await findOverCapacity(tenantId, shiftId, now) };
}

/** Pausar un turno: deja de ofrecer huecos; las reservas que ya tiene siguen igual. */
export async function setShiftActive(tenantId: string, shiftId: string, active: boolean): Promise<boolean> {
  const { count } = await getTenantDb(tenantId).shift.updateMany({ where: { id: shiftId, deletedAt: null }, data: { active } });
  return count > 0;
}

/** Quitar un turno: borrado lógico (CLAUDE.md §11). Sus reservas no se tocan. */
export async function removeShift(tenantId: string, shiftId: string, now = new Date()): Promise<boolean> {
  const { count } = await getTenantDb(tenantId).shift.updateMany({ where: { id: shiftId, deletedAt: null }, data: { deletedAt: now, active: false } });
  return count > 0;
}

export interface ShiftClosure {
  id: string;
  date: string;
  shiftId: string;
  shiftName: string;
  reason: string | null;
}

/** Cierres de un solo turno de hoy en adelante. Los del local entero están en Ajustes → El local. */
export async function listShiftClosures(tenantId: string, now = new Date()): Promise<ShiftClosure[]> {
  const { venue, shifts } = await getReservationConfig(tenantId);
  const rows = await getTenantDb(tenantId).closedDate.findMany({
    where: { venueId: venue.id, deletedAt: null, shiftId: { not: null }, date: { gte: localToday(venue.timezone, now) } },
    orderBy: { date: "asc" },
    select: { id: true, date: true, shiftId: true, reason: true },
  });
  const names = new Map(shifts.map((s) => [s.id, s.name]));
  return rows.filter((r) => r.shiftId && names.has(r.shiftId)).map((r) => ({ id: r.id, date: r.date, shiftId: r.shiftId!, shiftName: names.get(r.shiftId!)!, reason: r.reason }));
}

export type AddShiftClosureResult = { ok: true } | { ok: false; code: "INVALID_DATE" | "IN_THE_PAST" | "NOT_FOUND" };

export async function addShiftClosure(
  tenantId: string,
  input: { date: string; shiftId: string; reason: string | null },
  now = new Date(),
): Promise<AddShiftClosureResult> {
  const { venue, shifts } = await getReservationConfig(tenantId);
  if (!isLocalDate(input.date)) return { ok: false, code: "INVALID_DATE" };
  if (input.date < localToday(venue.timezone, now)) return { ok: false, code: "IN_THE_PAST" };
  if (!shifts.some((s) => s.id === input.shiftId)) return { ok: false, code: "NOT_FOUND" };
  const db = getTenantDb(tenantId);
  const existing = await db.closedDate.findFirst({ where: { venueId: venue.id, date: input.date, shiftId: input.shiftId, deletedAt: null }, select: { id: true } });
  if (!existing) await db.closedDate.create({ data: { tenantId, venueId: venue.id, ...input } });
  return { ok: true };
}

export async function removeShiftClosure(tenantId: string, id: string, now = new Date()): Promise<void> {
  await getTenantDb(tenantId).closedDate.updateMany({ where: { id, shiftId: { not: null }, deletedAt: null }, data: { deletedAt: now } });
}
