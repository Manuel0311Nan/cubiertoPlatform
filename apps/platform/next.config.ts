import { resolve } from "node:path";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

// En local, las variables están en el `.env` de la raíz del monorepo (ver .env.example).
// En Vercel vienen del proyecto y este archivo no existe.
try {
  process.loadEnvFile(resolve(process.cwd(), "../../.env"));
} catch {
  // Sin `.env`: variables del entorno.
}

const nextConfig: NextConfig = {
  // packages/db y packages/ai se usan como código fuente TypeScript.
  transpilePackages: ["@cubierto/db", "@cubierto/ai"],
};

// Sentry (00-plataforma §9). Los mapas de código solo se suben si hay SENTRY_AUTH_TOKEN (en
// Vercel, producción); sin él la compilación sigue igual y los errores llegan sin mapas.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: true,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  // Solo errores: fuera el código de trazas y de grabación de sesiones (páginas públicas en
  // móviles modestos, MENU-01).
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },
});
