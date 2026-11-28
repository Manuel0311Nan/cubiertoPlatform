import * as Sentry from "@sentry/nextjs";

/** Next.js carga esto al arrancar el servidor: Sentry para Node y para edge (00-plataforma §9). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config");
  if (process.env.NEXT_RUNTIME === "edge") await import("./sentry.edge.config");
}

/** Errores de Server Components, Server Actions, rutas y middleware. */
export const onRequestError = Sentry.captureRequestError;
