// Migraciones automáticas en producción (CLAUDE.md §8, PLT §9): se aplican en el build de Vercel
// de producción, antes de `next build`. Si fallan, falla el build y no se publica código que
// necesite un esquema que no existe. En previews, en local y en CI no hace nada: las previews
// comparten hoy la base de producción y una migración de un PR sin fusionar no debe llegar a ella.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.env.VERCEL_ENV !== "production") {
  console.log(`[migraciones] Sin migrar: no es el build de producción (VERCEL_ENV=${process.env.VERCEL_ENV ?? "—"}).`);
  process.exit(0);
}

if (!process.env.DATABASE_URL_UNPOOLED) {
  // Por el pool de Neon las migraciones fallan al tomar el bloqueo (P1002): conexión directa.
  console.error("[migraciones] Falta DATABASE_URL_UNPOOLED (conexión directa de Neon) en el entorno de producción de Vercel.");
  process.exit(1);
}

const dbPackage = fileURLToPath(new URL("../../../packages/db", import.meta.url));
console.log("[migraciones] Aplicando migraciones pendientes en producción…");
const result = spawnSync("pnpm", ["run", "migrate:deploy"], { cwd: dbPackage, stdio: "inherit", shell: process.platform === "win32" });
process.exit(result.status ?? 1);
