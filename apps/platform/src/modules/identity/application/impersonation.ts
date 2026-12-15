import { getSystemDb, type Prisma } from "@cubierto/db";
import {
  impersonationExpiry,
  impersonationReasonSchema,
  impersonationStatus,
  minutesBetween,
  type ImpersonationEndCause,
} from "../domain/impersonation";

/**
 * PLT-09, "Entrar como". La entrada se guarda en la propia sesión del superadmin (`Session.impersonated*`)
 * y cada inicio, cambio de modo, envío en modo edición y fin queda en `AuditLog` del local. Usa
 * systemDb: la sesión es de plataforma y el superadmin escribe en la auditoría de cualquier local
 * (packages/db/README.md). El `tenantId` sale de la sesión, nunca del navegador, salvo al empezar,
 * que lo elige el superadmin en su panel.
 */

export interface ActiveImpersonation {
  tenantId: string;
  tenantName: string;
  canWrite: boolean;
  startedAt: Date;
  expiresAt: Date;
}

type Tx = Prisma.TransactionClient;

const CLEARED = {
  impersonatedTenantId: null,
  impersonationCanWrite: false,
  impersonationStartedAt: null,
  impersonationExpiresAt: null,
} as const;

async function audit(tx: Tx, tenantId: string, actorUserId: string, action: string, data: Prisma.InputJsonValue) {
  await tx.auditLog.create({ data: { tenantId, actorUserId, action, data } });
}

async function closeInTx(
  tx: Tx,
  userId: string,
  sessionId: string,
  cause: ImpersonationEndCause,
  now: Date,
): Promise<string | null> {
  const session = await tx.session.findFirst({
    where: { id: sessionId, userId },
    select: { impersonatedTenantId: true, impersonationStartedAt: true },
  });
  if (!session?.impersonatedTenantId) return null;
  // Por id, usuario y local: si otra petición ya la cerró, no se registra dos veces.
  const { count } = await tx.session.updateMany({
    where: { id: sessionId, userId, impersonatedTenantId: session.impersonatedTenantId },
    data: CLEARED,
  });
  if (count === 0) return null;
  const tenant = await tx.tenant.findUnique({ where: { id: session.impersonatedTenantId }, select: { id: true } });
  if (tenant) {
    await audit(tx, tenant.id, userId, "impersonation.end", { cause, minutes: minutesBetween(session.impersonationStartedAt, now) });
  }
  return session.impersonatedTenantId;
}

export type StartImpersonationResult = { ok: true } | { ok: false; code: "REASON_REQUIRED" | "NOT_SUPERADMIN" | "TENANT_NOT_FOUND" };

/** "Entrar en su panel": siempre empieza en solo lectura. Si ya estaba en otro local, cierra esa entrada. */
export async function startImpersonation(input: {
  userId: string;
  sessionId: string;
  tenantId: string;
  reason: string;
  now?: Date;
}): Promise<StartImpersonationResult> {
  const reason = impersonationReasonSchema.safeParse(input.reason);
  if (!reason.success) return { ok: false, code: "REASON_REQUIRED" };
  const now = input.now ?? new Date();

  return getSystemDb().$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: input.userId }, select: { isSuperadmin: true } });
    if (!user?.isSuperadmin) return { ok: false as const, code: "NOT_SUPERADMIN" as const };
    const tenant = await tx.tenant.findFirst({ where: { id: input.tenantId, deletedAt: null }, select: { id: true } });
    if (!tenant) return { ok: false as const, code: "TENANT_NOT_FOUND" as const };

    await closeInTx(tx, input.userId, input.sessionId, "switched", now);
    const expiresAt = impersonationExpiry(now);
    const { count } = await tx.session.updateMany({
      where: { id: input.sessionId, userId: input.userId },
      data: { impersonatedTenantId: tenant.id, impersonationCanWrite: false, impersonationStartedAt: now, impersonationExpiresAt: expiresAt },
    });
    if (count === 0) return { ok: false as const, code: "NOT_SUPERADMIN" as const };
    await audit(tx, tenant.id, input.userId, "impersonation.start", { reason: reason.data, mode: "read", expiresAt: expiresAt.toISOString() });
    return { ok: true as const };
  });
}

/**
 * La entrada activa de esta sesión, comprobada en cada petición: el usuario sigue siendo superadmin,
 * el local existe y no ha caducado. Si algo de eso falla, se cierra y se registra.
 */
export async function getActiveImpersonation(userId: string, sessionId: string, now: Date = new Date()): Promise<ActiveImpersonation | null> {
  const db = getSystemDb();
  const session = await db.session.findFirst({
    where: { id: sessionId, userId },
    select: {
      impersonatedTenantId: true,
      impersonationCanWrite: true,
      impersonationStartedAt: true,
      impersonationExpiresAt: true,
      user: { select: { isSuperadmin: true } },
      impersonatedTenant: { select: { name: true, deletedAt: true } },
    },
  });
  if (!session?.impersonatedTenantId) return null;

  const status = impersonationStatus(
    {
      tenantId: session.impersonatedTenantId,
      canWrite: session.impersonationCanWrite,
      startedAt: session.impersonationStartedAt,
      expiresAt: session.impersonationExpiresAt,
    },
    { isSuperadmin: session.user.isSuperadmin, tenantExists: !!session.impersonatedTenant && !session.impersonatedTenant.deletedAt, now },
  );
  if (status.kind === "ended") {
    await db.$transaction((tx) => closeInTx(tx, userId, sessionId, status.cause, now));
    return null;
  }
  if (status.kind !== "active" || !session.impersonatedTenant || !session.impersonationStartedAt || !session.impersonationExpiresAt) return null;
  return {
    tenantId: session.impersonatedTenantId,
    tenantName: session.impersonatedTenant.name,
    canWrite: session.impersonationCanWrite,
    startedAt: session.impersonationStartedAt,
    expiresAt: session.impersonationExpiresAt,
  };
}

/** "Permitir cambios" (tras confirmarlo) o "Volver a solo lectura". Sin entrada activa, no hace nada. */
export async function setImpersonationWrite(input: { userId: string; sessionId: string; canWrite: boolean; now?: Date }): Promise<boolean> {
  const now = input.now ?? new Date();
  const active = await getActiveImpersonation(input.userId, input.sessionId, now);
  if (!active) return false;
  if (active.canWrite === input.canWrite) return true;
  await getSystemDb().$transaction(async (tx) => {
    const { count } = await tx.session.updateMany({
      where: { id: input.sessionId, userId: input.userId, impersonatedTenantId: active.tenantId },
      data: { impersonationCanWrite: input.canWrite },
    });
    if (count) {
      await audit(tx, active.tenantId, input.userId, input.canWrite ? "impersonation.write_enabled" : "impersonation.write_disabled", {});
    }
  });
  return true;
}

/** "Salir de su panel". Devuelve el local del que sale (para volver a su ficha), o null si no había entrada. */
export async function endImpersonation(input: {
  userId: string;
  sessionId: string;
  cause?: ImpersonationEndCause;
  now?: Date;
}): Promise<string | null> {
  const now = input.now ?? new Date();
  return getSystemDb().$transaction((tx) => closeInTx(tx, input.userId, input.sessionId, input.cause ?? "exit", now));
}

/**
 * Un envío (botón o formulario) en modo edición. Solo la página, sin datos de lo enviado: lo que
 * cambia lo registra además cada acción con sus propias entradas de auditoría.
 */
export async function recordImpersonatedAction(input: { userId: string; tenantId: string; path: string | null }): Promise<void> {
  await getSystemDb().auditLog.create({
    data: { tenantId: input.tenantId, actorUserId: input.userId, action: "impersonation.action", data: { path: input.path } },
  });
}

export interface ImpersonationLogEntry {
  at: Date;
  action: string;
  reason: string | null;
  actor: string | null;
}

/** Últimas entradas en el panel de un local, para su ficha en el superadmin. */
export async function listImpersonationLog(tenantId: string, take = 8): Promise<ImpersonationLogEntry[]> {
  const rows = await getSystemDb().auditLog.findMany({
    where: { tenantId, action: { startsWith: "impersonation." }, NOT: { action: "impersonation.action" } },
    orderBy: { createdAt: "desc" },
    take,
    select: { createdAt: true, action: true, data: true, actor: { select: { name: true, email: true } } },
  });
  return rows.map((row) => {
    const data = (row.data ?? {}) as { reason?: unknown };
    return {
      at: row.createdAt,
      action: row.action,
      reason: typeof data.reason === "string" ? data.reason : null,
      actor: row.actor ? row.actor.name || row.actor.email : null,
    };
  });
}
