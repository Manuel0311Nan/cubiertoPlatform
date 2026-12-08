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
  experimental: {
    // MENU-11: las fotos o el PDF de la carta llegan a la Server Action (hasta 4 MB en total; el
    // cuerpo de una función de Vercel admite 4,5 MB). El resto de formularios pesan muy poco.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  // RES-07: la página de reservas se puede embeber en la web del local (widget). Lo privado no: el
  // panel, el superadmin y la entrada nunca se pintan dentro de otra web (clickjacking).
  async headers() {
    const noFraming = [
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Frame-Options", value: "DENY" },
    ];
    return ["/panel/:path*", "/admin/:path*", "/entrar/:path*", "/invitacion/:path*"].map((source) => ({ source, headers: noFraming }));
  },
  // react-pdf (PDF de los QR, MENU-08) carga sus dependencias en Node, sin pasar por el bundler.
  serverExternalPackages: ["@react-pdf/renderer"],
  // Las fuentes de los PDF (QR de MENU-08 y carta en papel de MENU-10) se leen del disco en tiempo de ejecución (modules/menu/infra/print/fonts.ts).
  outputFileTracingIncludes: {
    "/panel/carta/**": ["./node_modules/@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin*-{400,700}-normal.woff"],
  },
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
