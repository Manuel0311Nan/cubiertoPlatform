import type { init } from "@sentry/nextjs";
import { scrubEvent } from "./scrub";

type SentryOptions = NonNullable<Parameters<typeof init>[0]>;

/**
 * Opciones comunes de Sentry (navegador, servidor y edge). Sin DSN no se envía nada: en local y
 * en los tests Sentry está apagado salvo que se configure `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN`.
 *
 * Solo errores (sin trazas de rendimiento ni grabación de sesiones) y sin datos personales: ni
 * usuario, ni cookies, ni cabeceras, ni cuerpos, ni query, ni prompts de IA (RGPD, AI-07).
 */
export function sentryOptions(dsn: string | undefined): SentryOptions {
  return {
    dsn: dsn || undefined,
    enabled: Boolean(dsn),
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV ?? process.env.NODE_ENV,
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
    },
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
  };
}
