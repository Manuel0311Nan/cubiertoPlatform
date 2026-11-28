import { sentryOptions } from "./observability/sentry-options";

// Navegador. Solo errores, sin grabación de sesiones ni trazas. Sentry se descarga aparte y
// solo si hay DSN: no pesa en la primera carga de las páginas públicas (MENU-01, LCP < 2,5 s).
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  void import("@sentry/nextjs").then((Sentry) => Sentry.init(sentryOptions(dsn)));
}
