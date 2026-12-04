import * as Sentry from "@sentry/nextjs";

/**
 * Observabilidad (00-plataforma §9): Sentry con `tenantId` como etiqueta.
 * Solo en el servidor. Sin DSN configurado, Sentry no envía nada y esto solo deja el log.
 */

/** Etiqueta los errores de esta petición con el local activo (lo llama `requireTenant`). */
export function tagTenant(tenantId: string): void {
  Sentry.setTag("tenantId", tenantId);
}

export interface ProblemContext {
  tenantId?: string | null;
  /** Etiquetas para buscar en Sentry: tipo de evento, tarea de IA… Sin datos personales. */
  tags?: Record<string, string>;
}

/**
 * Algo que ha fallado del todo y alguien tiene que mirar (un email que no sale tras todos los
 * reintentos, un trabajo de IA que falla). No es una excepción: el flujo sigue.
 */
export function reportProblem(message: string, context: ProblemContext = {}): void {
  console.error(`[problema] ${message}`);
  Sentry.withScope((scope) => {
    scope.setLevel("error");
    if (context.tenantId) scope.setTag("tenantId", context.tenantId);
    for (const [key, value] of Object.entries(context.tags ?? {})) scope.setTag(key, value);
    Sentry.captureMessage(message);
  });
}

/** Una excepción que se ha recogido para dar un mensaje claro al usuario, pero que alguien tiene que mirar. */
export function reportException(error: unknown, context: ProblemContext = {}): void {
  console.error(error);
  Sentry.withScope((scope) => {
    if (context.tenantId) scope.setTag("tenantId", context.tenantId);
    for (const [key, value] of Object.entries(context.tags ?? {})) scope.setTag(key, value);
    Sentry.captureException(error);
  });
}
