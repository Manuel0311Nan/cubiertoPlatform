import Stripe from "stripe";

/**
 * Cliente de Stripe del servidor (05-pagos §9). Las claves solo viven en el servidor y nunca hay
 * una clave real fuera de producción: con `sk_live_` o `rk_live_` fuera de producción, falla.
 */

let client: Stripe | null = null;

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function isLiveKey(key: string): boolean {
  return key.startsWith("sk_live_") || key.startsWith("rk_live_");
}

export function getStripe(): Stripe {
  if (client) return client;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Falta STRIPE_SECRET_KEY (05-pagos.md, specs/00-necesidades.md §5).");
  if (isLiveKey(key) && process.env.VERCEL_ENV !== "production") {
    throw new Error("Clave real de Stripe fuera de producción: usa una clave de prueba (sk_test_).");
  }
  client = new Stripe(key, { appInfo: { name: "cubierto-platform" }, maxNetworkRetries: 2, timeout: 10_000 });
  return client;
}
