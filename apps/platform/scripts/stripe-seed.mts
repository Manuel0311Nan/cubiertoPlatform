// BILL-01: `pnpm stripe:seed` crea o pone al día el catálogo de Stripe (05-pagos.md §3).
// Por defecto, solo con una clave de prueba (sk_test_). Contra la cuenta real hace falta `--live`
// y una clave real: `pnpm stripe:seed --live`.
import Stripe from "stripe";
import { seedStripeCatalog, type SeedStripe } from "../src/modules/billing/application/seed-catalog.ts";

try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Sin `.env`: variables del entorno.
}

const key = process.env.STRIPE_SECRET_KEY;
const live = process.argv.includes("--live");
if (!key) {
  console.error("Falta STRIPE_SECRET_KEY en el .env de la raíz.");
  process.exit(1);
}
const isLiveKey = key.startsWith("sk_live_") || key.startsWith("rk_live_");
if (isLiveKey && !live) {
  console.error("Es una clave real. Para tocar la cuenta real, ejecuta: pnpm stripe:seed --live");
  process.exit(1);
}
if (live && !isLiveKey) {
  console.error("Has pedido --live, pero la clave no es real (sk_live_). No hago nada.");
  process.exit(1);
}

const stripe = new Stripe(key);
const returnUrl = process.env.BETTER_AUTH_URL ? new URL("/panel/ajustes/plan", process.env.BETTER_AUTH_URL).toString() : undefined;
// SeedStripe es la parte del SDK que usa el seed; el SDK real la cumple con tipos más estrictos.
const lines = await seedStripeCatalog(stripe as unknown as SeedStripe, { portalReturnUrl: returnUrl });
for (const line of lines) {
  console.log(`${line.action.padEnd(9)} ${line.kind.padEnd(8)} ${line.key}${line.detail ? `  ${line.detail}` : ""}`);
}
console.log(`\nCatálogo ${live ? "REAL" : "de prueba"} al día.`);
