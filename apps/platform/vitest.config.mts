import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// TEST_DATABASE_URL del `.env` de la raíz (rama `test` de Neon); en CI, del entorno.
try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch {
  // Sin `.env`.
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

export default defineConfig({
  // tsconfig deja el JSX a Next ("preserve"); en tests (PDF de MENU-08) lo compila Vite.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "node",
    // Los tests de integración comparten base de datos: en serie.
    fileParallelism: false,
    // En CI la base es un PostgreSQL del propio job; en local, la rama `test` de Neon en Frankfurt,
    // y un test de integración con varias transacciones RLS tarda de 5 a 20 s. Los 5 s por defecto
    // daban falsos timeouts.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      ...(testDatabaseUrl ? { DATABASE_URL: testDatabaseUrl } : {}),
      BETTER_AUTH_SECRET: "test-secret-only-for-vitest-0123456789abcdef",
      BETTER_AUTH_URL: "http://app.localhost:3000",
      RESEND_API_KEY: "",
      // AI-08: nunca un proveedor de IA real en tests.
      AI_PROVIDER: "mock",
      ANTHROPIC_API_KEY: "",
      AI_GLOBAL_BUDGET_EUR: "",
    },
  },
});
