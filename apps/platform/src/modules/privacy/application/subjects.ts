import { getSystemDb, getTenantDb, type Prisma } from "@cubierto/db";
import { anonymizeCustomer } from "@/modules/reservations/application/customers";
import { PRIVACY_AUDIT, type DataSubjectQuery } from "../domain/privacy";

/**
 * PLT-10 · Peticiones RGPD de comensales y usuarios, desde el superadmin. Buscar recorre todos los
 * locales (systemDb, permitido al superadmin: packages/db/README.md); leer y cambiar los datos de un
 * comensal va siempre por getTenantDb de su local. Cada descarga y cada anonimización quedan en
 * AuditLog con quién lo hizo y sin datos personales.
 */

const SEARCH_LIMIT = 50;

export interface CustomerMatch {
  id: string;
  tenantId: string;
  tenantName: string;
  name: string;
  phone: string | null;
  email: string | null;
  reservations: number;
  anonymized: boolean;
}

export interface UserMatch {
  id: string;
  email: string;
  name: string | null;
  tenants: string[];
}

export async function searchDataSubjects(query: DataSubjectQuery): Promise<{ customers: CustomerMatch[]; users: UserMatch[] }> {
  const db = getSystemDb();
  const customerWhere: Prisma.CustomerWhereInput =
    query.kind === "email" ? { email: { equals: query.email, mode: "insensitive" } } : { phone: { endsWith: query.digits } };
  const [customers, users] = await Promise.all([
    db.customer.findMany({
      where: customerWhere,
      orderBy: [{ tenantId: "asc" }, { createdAt: "asc" }],
      take: SEARCH_LIMIT,
      select: {
        id: true,
        tenantId: true,
        name: true,
        phone: true,
        email: true,
        anonymizedAt: true,
        tenant: { select: { name: true } },
        _count: { select: { reservations: true } },
      },
    }),
    query.kind === "email"
      ? db.user.findMany({
          where: { email: { equals: query.email, mode: "insensitive" } },
          take: SEARCH_LIMIT,
          select: { id: true, email: true, name: true, memberships: { select: { tenant: { select: { name: true } } } } },
        })
      : Promise.resolve([]),
  ]);
  return {
    customers: customers.map((c) => ({
      id: c.id,
      tenantId: c.tenantId,
      tenantName: c.tenant.name,
      name: c.name,
      phone: c.phone,
      email: c.email,
      reservations: c._count.reservations,
      anonymized: c.anonymizedAt !== null,
    })),
    users: users.map((u) => ({ id: u.id, email: u.email, name: u.name, tenants: u.memberships.map((m) => m.tenant.name) })),
  };
}

/**
 * Todos los datos de un comensal en un local, para entregárselos (derecho de acceso y portabilidad).
 * Incluye las notas del personal y el dato de salud: son datos suyos. Fuera, lo interno que no dice
 * nada de él (hash del token de cancelar, ids de turnos y mesas).
 */
export async function exportCustomer(tenantId: string, customerId: string, actorUserId: string, now = new Date()): Promise<Record<string, unknown> | null> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const customer = await tx.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        notes: true,
        dietaryNotes: true,
        dietaryConsentAt: true,
        marketingConsentAt: true,
        reviewEmailOptOutAt: true,
        lastReviewRequestAt: true,
        visitCount: true,
        noShowCount: true,
        createdAt: true,
        updatedAt: true,
        anonymizedAt: true,
      },
    });
    if (!customer) return null;
    const [venue, reservations] = await Promise.all([
      tx.venue.findFirst({ orderBy: { createdAt: "asc" }, select: { name: true, email: true, phone: true } }),
      tx.reservation.findMany({
        where: { customerId },
        orderBy: { startsAt: "asc" },
        select: {
          id: true,
          code: true,
          startsAt: true,
          durationMinutes: true,
          partySize: true,
          status: true,
          source: true,
          customerComment: true,
          staffNotes: true,
          confirmedAt: true,
          cancelledAt: true,
          whatsappOptInAt: true,
          reviewRequestedAt: true,
          createdAt: true,
          shift: { select: { name: true } },
          tables: { select: { table: { select: { label: true } } } },
          events: { orderBy: { createdAt: "asc" }, select: { type: true, data: true, createdAt: true } },
        },
      }),
    ]);
    await tx.auditLog.create({ data: { tenantId, actorUserId, action: PRIVACY_AUDIT.customerExported, data: { customerId } } });
    return {
      exportedAt: now.toISOString(),
      controller: venue,
      customer,
      reservations: reservations.map(({ shift, tables, ...r }) => ({ ...r, shift: shift.name, tables: tables.map((t) => t.table.label) })),
    };
  });
}

/** Datos de un usuario del panel (dueño o personal): cuenta, locales, sesiones y lo que hizo. */
export async function exportUser(userId: string, actorUserId: string, now = new Date()): Promise<Record<string, unknown> | null> {
  const db = getSystemDb();
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      emailVerified: true,
      image: true,
      createdAt: true,
      updatedAt: true,
      memberships: { select: { role: true, createdAt: true, deletedAt: true, tenant: { select: { name: true, slug: true } } } },
      // Sin tokens: solo cuándo y desde dónde entró.
      sessions: { orderBy: { createdAt: "desc" }, select: { createdAt: true, expiresAt: true, ipAddress: true, userAgent: true } },
      accounts: { select: { providerId: true, createdAt: true } },
      auditLogs: { orderBy: { createdAt: "asc" }, select: { action: true, createdAt: true, tenant: { select: { name: true } } } },
    },
  });
  if (!user) return null;
  const invitations = await db.invitation.findMany({
    where: { email: { equals: user.email, mode: "insensitive" } },
    orderBy: { createdAt: "asc" },
    select: { role: true, createdAt: true, expiresAt: true, acceptedAt: true, revokedAt: true, tenant: { select: { name: true } } },
  });
  await db.auditLog.create({ data: { actorUserId, action: PRIVACY_AUDIT.userExported, data: { userId } } });
  const { memberships, auditLogs, ...account } = user;
  return {
    exportedAt: now.toISOString(),
    user: account,
    memberships: memberships.map(({ tenant, ...m }) => ({ ...m, tenant: tenant.name, slug: tenant.slug })),
    invitations: invitations.map(({ tenant, ...i }) => ({ ...i, tenant: tenant.name })),
    activity: auditLogs.map(({ tenant, ...a }) => ({ ...a, tenant: tenant?.name ?? null })),
  };
}

/** Anonimizar a un comensal a petición suya (PLT-10). Mismo borrado que la ficha del local (RES-13). */
export async function anonymizeCustomerOnRequest(tenantId: string, customerId: string, actorUserId: string, reference: string, now = new Date()): Promise<boolean> {
  return anonymizeCustomer(tenantId, actorUserId, customerId, now, { by: "superadmin", reference });
}
