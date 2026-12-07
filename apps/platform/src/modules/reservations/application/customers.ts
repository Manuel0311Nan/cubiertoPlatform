import { getTenantDb, type ReservationSource, type ReservationStatus } from "@cubierto/db";
import { ANONYMIZED_CUSTOMER, CUSTOMER_PAGE_SIZE, customerQuery } from "../domain/customers";
import { toLocal } from "../domain/time";
import { getReservationConfig } from "./config";

/**
 * RES-13: fichas de cliente. Los datos son del local (encargado del tratamiento). El dato de salud
 * (`dietaryNotes`) solo sale en la ficha y en la reserva del día, nunca en listados, y solo si hay
 * consentimiento. La lista enseña quien se puede identificar (teléfono o email): los walk-ins sin
 * datos no salen.
 */

export interface CustomerListItem {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  visitCount: number;
  noShowCount: number;
}

export async function searchCustomers(tenantId: string, raw: string): Promise<{ items: CustomerListItem[]; more: boolean }> {
  const query = customerQuery(raw);
  const rows = await getTenantDb(tenantId).customer.findMany({
    where: {
      anonymizedAt: null,
      OR: [{ phone: { not: null } }, { email: { not: null } }],
      ...(query
        ? {
            AND: [
              {
                OR: [
                  { name: { contains: query.text, mode: "insensitive" } },
                  { email: { contains: query.text, mode: "insensitive" } },
                  ...(query.digits ? [{ phone: { contains: query.digits } }] : []),
                ],
              },
            ],
          }
        : {}),
    },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }],
    take: CUSTOMER_PAGE_SIZE + 1,
    select: { id: true, name: true, phone: true, email: true, visitCount: true, noShowCount: true },
  });
  return { items: rows.slice(0, CUSTOMER_PAGE_SIZE), more: rows.length > CUSTOMER_PAGE_SIZE };
}

export interface CustomerHistoryItem {
  id: string;
  code: string;
  date: string;
  time: string;
  partySize: number;
  status: ReservationStatus;
  source: ReservationSource;
  customerComment: string | null;
}

export interface CustomerProfile {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  dietaryNotes: string | null;
  marketingConsent: boolean;
  visitCount: number;
  noShowCount: number;
  createdAt: Date;
  anonymized: boolean;
  history: CustomerHistoryItem[];
}

const HISTORY_LIMIT = 100;

export async function getCustomer(tenantId: string, id: string): Promise<CustomerProfile | null> {
  const db = getTenantDb(tenantId);
  const customer = await db.customer.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      notes: true,
      dietaryNotes: true,
      dietaryConsentAt: true,
      marketingConsentAt: true,
      visitCount: true,
      noShowCount: true,
      createdAt: true,
      anonymizedAt: true,
    },
  });
  if (!customer) return null;
  const [config, reservations] = await Promise.all([
    getReservationConfig(tenantId),
    db.reservation.findMany({
      where: { customerId: id },
      orderBy: { startsAt: "desc" },
      take: HISTORY_LIMIT,
      select: { id: true, code: true, startsAt: true, partySize: true, status: true, source: true, customerComment: true },
    }),
  ]);
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
    notes: customer.notes,
    dietaryNotes: customer.dietaryConsentAt ? customer.dietaryNotes : null,
    marketingConsent: customer.marketingConsentAt !== null,
    visitCount: customer.visitCount,
    noShowCount: customer.noShowCount,
    createdAt: customer.createdAt,
    anonymized: customer.anonymizedAt !== null,
    history: reservations.map((r) => {
      const local = toLocal(r.startsAt, config.venue.timezone);
      return { id: r.id, code: r.code, date: local.date, time: local.time, partySize: r.partySize, status: r.status, source: r.source, customerComment: r.customerComment };
    }),
  };
}

export async function saveCustomerNotes(tenantId: string, id: string, notes: string | null): Promise<boolean> {
  const updated = await getTenantDb(tenantId).customer.updateMany({ where: { id, anonymizedAt: null }, data: { notes } });
  return updated.count > 0;
}

/** Quién pidió anonimizar: el local desde su ficha (RES-13) o el superadmin a petición del comensal (PLT-10). */
export interface AnonymizeAudit {
  by: "venue" | "superadmin";
  /** De dónde viene la petición (solo superadmin), sin datos personales. */
  reference?: string;
}

/** Acción de la auditoría (AuditLog) de un comensal anonimizado (PLT-10). */
export const CUSTOMER_ANONYMIZED_AUDIT = "customer.anonymized";

/**
 * RES-13 y PLT-10 (RGPD): vacía nombre, teléfono, email, notas y datos de salud y conserva las
 * reservas para las estadísticas. También se vacían los comentarios que escribió en sus reservas,
 * porque son texto libre suyo (pueden llevar una alergia o un nombre). Queda en la auditoría, sin
 * datos personales. No se puede deshacer.
 */
export async function anonymizeCustomer(
  tenantId: string,
  actorUserId: string,
  id: string,
  now = new Date(),
  audit: AnonymizeAudit = { by: "venue" },
): Promise<boolean> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const updated = await tx.customer.updateMany({ where: { id, anonymizedAt: null }, data: { ...ANONYMIZED_CUSTOMER, anonymizedAt: now } });
    if (updated.count === 0) return false;
    await tx.auditLog.create({
      data: { tenantId, actorUserId, action: CUSTOMER_ANONYMIZED_AUDIT, data: { customerId: id, by: audit.by, ...(audit.reference ? { reference: audit.reference } : {}) } },
    });
    const reservations = await tx.reservation.findMany({ where: { customerId: id }, select: { id: true } });
    await tx.reservation.updateMany({ where: { customerId: id }, data: { customerComment: null } });
    if (reservations.length) {
      await tx.reservationEvent.createMany({
        data: reservations.map((r) => ({ tenantId, reservationId: r.id, type: "customer_anonymized", actorUserId })),
      });
    }
    return true;
  });
}
