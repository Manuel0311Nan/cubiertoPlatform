import { getSystemDb, getTenantDb, type Prisma } from "@cubierto/db";
import { ANONYMIZED_CUSTOMER } from "@/modules/reservations/domain/customers";
import { PRIVACY_AUDIT, tenantAnonymizationDueAt } from "../domain/privacy";

/**
 * PLT-10 · Los datos de un local dado de baja se anonimizan a los 90 días (00-plataforma §6 y
 * 05-pagos §5). "Dado de baja" = todos sus módulos en CANCELED; el plazo cuenta desde el último que
 * pasó a CANCELED (`TenantModule.updatedAt`, que solo cambia cuando cambia el estado). Lo llama el
 * cron diario. Cada local se anonimiza una vez (queda en la auditoría, aunque no tuviera
 * comensales); si se reactiva y vuelve a darse de baja, cuenta un plazo nuevo.
 *
 * Qué se anonimiza: los comensales (como RES-13), el texto libre de sus reservas (comentario y notas
 * del personal), los emails de las invitaciones al equipo y de su rastro en la auditoría y en el
 * outbox ya enviado. Se conservan las reservas sin datos (estadísticas), la carta, el local y la
 * facturación (obligación legal de conservar facturas). Las cuentas de usuario del panel no se
 * tocan: pueden tener otros locales.
 */

export interface CanceledTenant {
  tenantId: string;
  name: string;
  dueAt: Date;
  /** Fecha de la anonimización ya hecha (auditoría), o null. */
  anonymizedAt: Date | null;
}

/** Locales con todos los módulos de baja y su fecha de anonimización (pantalla RGPD del superadmin). */
export async function listCanceledTenants(): Promise<CanceledTenant[]> {
  const db = getSystemDb();
  const tenants = await db.tenant.findMany({
    where: { modules: { some: {}, every: { status: "CANCELED" } } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, modules: { select: { status: true, updatedAt: true } } },
  });
  if (tenants.length === 0) return [];
  const done = await db.auditLog.findMany({
    where: { action: PRIVACY_AUDIT.tenantAnonymized, tenantId: { in: tenants.map((t) => t.id) } },
    orderBy: { createdAt: "desc" },
    select: { tenantId: true, createdAt: true },
  });
  return tenants.flatMap((t) => {
    const dueAt = tenantAnonymizationDueAt(t.modules);
    if (!dueAt) return [];
    const last = done.find((d) => d.tenantId === t.id && d.createdAt >= dueAt);
    return [{ tenantId: t.id, name: t.name, dueAt, anonymizedAt: last?.createdAt ?? null }];
  });
}

export interface TenantAnonymization {
  customers: number;
  reservations: number;
  invitations: number;
}

/** Anonimiza los datos personales de un local. Una transacción: todo o nada. */
export async function anonymizeTenant(tenantId: string, now = new Date()): Promise<TenantAnonymization> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const customers = await tx.customer.updateMany({ where: { anonymizedAt: null }, data: { ...ANONYMIZED_CUSTOMER, anonymizedAt: now } });
    const reservations = await tx.reservation.updateMany({
      where: { OR: [{ customerComment: { not: null } }, { staffNotes: { not: null } }] },
      data: { customerComment: null, staffNotes: null },
    });
    const invitations = await tx.invitation.updateMany({ where: { email: { not: "" } }, data: { email: "", revokedAt: now } });
    // PLT-03 guarda el email del invitado en la auditoría y en el aviso del outbox.
    await tx.auditLog.updateMany({ where: { action: "member.invited" }, data: { data: { anonymized: true } } });
    await tx.outboxEvent.updateMany({ where: { status: { not: "PENDING" } }, data: { payload: {} } });
    const result = { customers: customers.count, reservations: reservations.count, invitations: invitations.count };
    await tx.auditLog.create({ data: { tenantId, action: PRIVACY_AUDIT.tenantAnonymized, data: { ...result } satisfies Prisma.InputJsonObject, createdAt: now } });
    return result;
  });
}

/** Tarea diaria: anonimiza los locales cuyo plazo ya ha pasado. Un fallo en uno no para a los demás. */
export async function runPrivacyDailyTasks(
  now = new Date(),
  onError: (tenantId: string, error: unknown) => void = () => {},
): Promise<{ anonymized: number; failed: number }> {
  const due = (await listCanceledTenants()).filter((t) => t.dueAt <= now && !t.anonymizedAt);
  let anonymized = 0;
  let failed = 0;
  for (const tenant of due) {
    try {
      await anonymizeTenant(tenant.tenantId, now);
      anonymized += 1;
    } catch (error) {
      failed += 1;
      onError(tenant.tenantId, error);
    }
  }
  return { anonymized, failed };
}
