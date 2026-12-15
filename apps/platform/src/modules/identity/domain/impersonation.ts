import { z } from "zod";

/**
 * PLT-09, "Entrar como": el superadmin abre el panel de un local para ayudarle. Reglas puras
 * (sin Next ni Prisma); los casos de uso están en `application/impersonation.ts`.
 */

/** Cuánto dura una entrada. Pasado ese tiempo, el panel vuelve a ser el del superadmin. */
export const IMPERSONATION_MINUTES = 60;

/** Marca en la dirección para avisar de que no se ha guardado nada por estar en solo lectura. */
export const READ_ONLY_FLAG = "solo-lectura";

export const impersonationReasonSchema = z
  .string()
  .trim()
  .min(3)
  .max(200);

/** Por qué termina una entrada (va en `impersonation.end` de la auditoría). */
export type ImpersonationEndCause = "exit" | "expired" | "switched" | "sign_out" | "not_superadmin" | "tenant_gone";

export interface ImpersonationState {
  tenantId: string | null;
  canWrite: boolean;
  startedAt: Date | null;
  expiresAt: Date | null;
}

/** Si la entrada guardada en la sesión sigue valiendo y, si no, por qué se cierra. */
export function impersonationStatus(
  state: ImpersonationState,
  input: { isSuperadmin: boolean; tenantExists: boolean; now: Date },
): { kind: "none" } | { kind: "active" } | { kind: "ended"; cause: ImpersonationEndCause } {
  if (!state.tenantId) return { kind: "none" };
  if (!input.isSuperadmin) return { kind: "ended", cause: "not_superadmin" };
  if (!input.tenantExists) return { kind: "ended", cause: "tenant_gone" };
  if (!state.expiresAt || state.expiresAt.getTime() <= input.now.getTime()) return { kind: "ended", cause: "expired" };
  return { kind: "active" };
}

export function impersonationExpiry(now: Date): Date {
  return new Date(now.getTime() + IMPERSONATION_MINUTES * 60_000);
}

/** Minutos enteros entre el inicio y el fin (para la auditoría). */
export function minutesBetween(from: Date | null, to: Date): number | null {
  return from ? Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000)) : null;
}

/**
 * Si la petición es una Server Action, que es la única forma de guardar algo desde el panel. Next
 * las reconoce igual: con JavaScript llevan la cabecera `Next-Action`; sin JavaScript son un POST
 * de formulario (`multipart/form-data` o `application/x-www-form-urlencoded`). Una página nunca
 * se pide así.
 */
export function isServerActionRequest(headers: Pick<Headers, "get">): boolean {
  if (headers.get("next-action")) return true;
  const type = (headers.get("content-type") ?? "").toLowerCase();
  return type.startsWith("multipart/form-data") || type.startsWith("application/x-www-form-urlencoded");
}

/**
 * Página del panel desde la que se envió el formulario (solo la ruta, sin la consulta: ahí puede
 * haber datos de comensales). Fuera del panel, o si no se sabe, `null`.
 */
export function panelPathFromReferer(referer: string | null): string | null {
  if (!referer) return null;
  let path: string;
  try {
    path = new URL(referer, "http://x").pathname;
  } catch {
    return null;
  }
  return path === "/panel" || path.startsWith("/panel/") ? path : null;
}

/** A dónde vuelve una acción rechazada por solo lectura: la misma página, con el aviso. */
export function readOnlyRedirectPath(referer: string | null): string {
  return `${panelPathFromReferer(referer) ?? "/panel"}?${READ_ONLY_FLAG}=1`;
}
