import type { BillingGateway } from "./gateway";

export interface BillingDeps {
  gateway: BillingGateway;
  now: () => Date;
}

/** URL absoluta en `app.<PLATFORM_DOMAIN>` (BETTER_AUTH_URL), para volver de Stripe al panel. */
export function billingAppUrl(path: string): string {
  const base = process.env.BETTER_AUTH_URL;
  if (!base) throw new Error("Falta BETTER_AUTH_URL (la URL de app.<PLATFORM_DOMAIN>).");
  return new URL(path, base).toString();
}

export const PLAN_SETTINGS_PATH = "/panel/ajustes/plan";

/** Implementación real, cargada bajo demanda para que los tests no necesiten la clave de Stripe. */
export async function defaultBillingDeps(): Promise<BillingDeps> {
  const { createStripeGateway } = await import("../infra/stripe-gateway");
  return { gateway: createStripeGateway(), now: () => new Date() };
}

/** ¿Hay clave de Stripe? Sin ella, el alta solo ofrece activar módulos sin pago. */
export function isBillingEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}
