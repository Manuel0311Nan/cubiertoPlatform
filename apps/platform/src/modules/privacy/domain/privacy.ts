import { z } from "zod";

/** PLT-10 · Reglas puras del RGPD de comensales y usuarios. */

/** Días que se conservan los datos de comensales de un local dado de baja (00-plataforma §6). */
export const CANCELED_TENANT_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TenantModuleState {
  status: "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELED";
  updatedAt: Date;
}

/**
 * Cuándo se anonimizan los comensales de un local: a los 90 días de que su último módulo pasara a
 * CANCELED. null si le queda algún módulo vivo (activo, en gracia o suspendido) o si nunca tuvo
 * ninguno. Que un módulo vuelva a activarse antes del plazo lo saca de la cuenta.
 */
export function tenantAnonymizationDueAt(modules: readonly TenantModuleState[]): Date | null {
  if (modules.length === 0 || modules.some((m) => m.status !== "CANCELED")) return null;
  const canceledAt = Math.max(...modules.map((m) => m.updatedAt.getTime()));
  return new Date(canceledAt + CANCELED_TENANT_RETENTION_DAYS * DAY_MS);
}

export type DataSubjectQuery = { kind: "email"; email: string } | { kind: "phone"; digits: string };

const emailSchema = z.email();

/**
 * Lo que escribe el superadmin al buscar a quien pide sus datos: un email completo o un teléfono
 * (con o sin prefijo, con espacios). Del teléfono se usan las últimas 9 cifras, que en España son
 * el número sin el +34; con menos de 6 cifras no se busca, para no listar media base de datos.
 */
export function parseDataSubjectQuery(raw: string): DataSubjectQuery | null {
  const text = raw.trim().slice(0, 254);
  if (text.includes("@")) {
    const email = text.toLowerCase();
    return emailSchema.safeParse(email).success ? { kind: "email", email } : null;
  }
  const digits = text.replace(/\D/g, "");
  if (digits.length < 6 || digits.length > 15) return null;
  return { kind: "phone", digits: digits.slice(-9) };
}

/** Referencia de la petición que se guarda en la auditoría al anonimizar. Sin datos personales. */
export const requestReferenceSchema = z.string().trim().min(3).max(120);

/** Acciones de la auditoría (AuditLog.action) de PLT-10. */
export const PRIVACY_AUDIT = {
  customerExported: "gdpr.customer_exported",
  userExported: "gdpr.user_exported",
  tenantAnonymized: "gdpr.tenant_anonymized",
} as const;
