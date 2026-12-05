// Importa con extensión `.ts`: lo ejecuta también `node scripts/stripe-seed.mts` sin compilar.
import {
  CATALOG_PRICES,
  CATALOG_PRODUCTS,
  PILOT_COUPON,
  PORTAL_CONFIGURATION_KEY,
  VAT_RATE,
} from "../domain/catalog.ts";

/**
 * BILL-01 · `pnpm stripe:seed`: crea o pone al día en Stripe el catálogo de 05-pagos §3 (productos,
 * precios por `lookup_key`, el tipo IVA 21 %, el cupón del piloto y la configuración del portal,
 * BILL-07). Idempotente: ejecutarlo dos veces no duplica nada.
 *
 * Un precio no se edita nunca: si el importe cambia, se crea otro con la misma `lookup_key`
 * (`transfer_lookup_key`) y las suscripciones vivas siguen con el suyo (05-pagos §3).
 *
 * `SeedStripe` es la parte del SDK de Stripe que usa, para poder probarlo con una versión falsa.
 */

type Metadata = Record<string, string> | null | undefined;

export interface SeedStripe {
  taxRates: {
    list(params: { active: boolean; limit: number }): Promise<{ data: { id: string; metadata?: Metadata }[] }>;
    create(params: Record<string, unknown>): Promise<{ id: string }>;
  };
  products: {
    retrieve(id: string): Promise<{ id: string; name: string; active: boolean }>;
    create(params: Record<string, unknown>): Promise<{ id: string }>;
    update(id: string, params: Record<string, unknown>): Promise<{ id: string }>;
  };
  prices: {
    list(params: { lookup_keys: string[]; active: boolean; limit: number }): Promise<{
      data: {
        id: string;
        unit_amount: number | null;
        currency: string;
        product: string | { id: string };
        recurring: { interval: string } | null;
        tax_behavior?: string | null;
      }[];
    }>;
    create(params: Record<string, unknown>): Promise<{ id: string }>;
  };
  coupons: {
    retrieve(id: string): Promise<{ id: string; percent_off: number | null; duration_in_months: number | null }>;
    create(params: Record<string, unknown>): Promise<{ id: string }>;
  };
  billingPortal: {
    configurations: {
      list(params: { active: boolean; limit: number }): Promise<{ data: { id: string; metadata?: Metadata }[] }>;
      create(params: Record<string, unknown>): Promise<{ id: string }>;
    };
  };
}

export type SeedAction = "created" | "updated" | "unchanged" | "warning";

export interface SeedLine {
  kind: "tax_rate" | "product" | "price" | "coupon" | "portal";
  key: string;
  action: SeedAction;
  detail?: string;
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "resource_missing";
}

function productIdOf(product: string | { id: string }): string {
  return typeof product === "string" ? product : product.id;
}

export async function seedStripeCatalog(stripe: SeedStripe, options: { portalReturnUrl?: string } = {}): Promise<SeedLine[]> {
  const lines: SeedLine[] = [];

  // Tipo de impuesto: IVA 21 % exclusivo (05-pagos §4). Se busca por su marca en metadatos.
  const rates = await stripe.taxRates.list({ active: true, limit: 100 });
  if (rates.data.some((rate) => rate.metadata?.cubierto_key === VAT_RATE.key)) {
    lines.push({ kind: "tax_rate", key: VAT_RATE.key, action: "unchanged" });
  } else {
    await stripe.taxRates.create({
      display_name: VAT_RATE.displayName,
      description: VAT_RATE.description,
      percentage: VAT_RATE.percentage,
      inclusive: false,
      jurisdiction: VAT_RATE.jurisdiction,
      country: "ES",
      tax_type: "vat",
      metadata: { cubierto_key: VAT_RATE.key },
    });
    lines.push({ kind: "tax_rate", key: VAT_RATE.key, action: "created" });
  }

  // Productos con id propio: el concepto que sale en la factura.
  for (const product of CATALOG_PRODUCTS) {
    try {
      const existing = await stripe.products.retrieve(product.productId);
      if (existing.name !== product.name || !existing.active) {
        await stripe.products.update(product.productId, { name: product.name, active: true });
        lines.push({ kind: "product", key: product.productId, action: "updated" });
      } else {
        lines.push({ kind: "product", key: product.productId, action: "unchanged" });
      }
    } catch (error) {
      if (!isMissing(error)) throw error;
      await stripe.products.create({ id: product.productId, name: product.name, metadata: { cubierto: "true" } });
      lines.push({ kind: "product", key: product.productId, action: "created" });
    }
  }

  // Precios por lookup_key. Si no coincide, uno nuevo que se queda la clave.
  for (const price of CATALOG_PRICES) {
    const found = await stripe.prices.list({ lookup_keys: [price.lookupKey], active: true, limit: 1 });
    const existing = found.data[0];
    const matches =
      existing &&
      existing.unit_amount === price.unitAmountCents &&
      existing.currency === "eur" &&
      productIdOf(existing.product) === price.productId &&
      (existing.recurring?.interval ?? null) === price.interval &&
      (existing.tax_behavior ?? "exclusive") === "exclusive";
    if (matches) {
      lines.push({ kind: "price", key: price.lookupKey, action: "unchanged" });
      continue;
    }
    await stripe.prices.create({
      product: price.productId,
      currency: "eur",
      unit_amount: price.unitAmountCents,
      tax_behavior: "exclusive",
      lookup_key: price.lookupKey,
      transfer_lookup_key: true,
      ...(price.interval ? { recurring: { interval: price.interval } } : {}),
    });
    lines.push({ kind: "price", key: price.lookupKey, action: existing ? "updated" : "created" });
  }

  // Cupón del piloto (BILL-11). Un cupón no se puede cambiar: si no coincide, se avisa.
  try {
    const coupon = await stripe.coupons.retrieve(PILOT_COUPON.id);
    const same = coupon.percent_off === PILOT_COUPON.percentOff && coupon.duration_in_months === PILOT_COUPON.durationInMonths;
    lines.push({
      kind: "coupon",
      key: PILOT_COUPON.id,
      action: same ? "unchanged" : "warning",
      ...(same ? {} : { detail: "El cupón existe con otras condiciones: bórralo en Stripe y vuelve a ejecutar el seed." }),
    });
  } catch (error) {
    if (!isMissing(error)) throw error;
    await stripe.coupons.create({
      id: PILOT_COUPON.id,
      name: PILOT_COUPON.name,
      percent_off: PILOT_COUPON.percentOff,
      duration: "repeating",
      duration_in_months: PILOT_COUPON.durationInMonths,
      currency: "eur",
      applies_to: { products: [...PILOT_COUPON.appliesToProductIds] },
    });
    lines.push({ kind: "coupon", key: PILOT_COUPON.id, action: "created" });
  }

  // Portal de cliente (BILL-07): tarjeta o cuenta, facturas, datos fiscales y baja al final del periodo.
  // Cambiar de plan, desactivado: los módulos se cambian en el panel (BILL-04 a BILL-06).
  const configurations = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  if (configurations.data.some((c) => c.metadata?.cubierto_key === PORTAL_CONFIGURATION_KEY)) {
    lines.push({ kind: "portal", key: PORTAL_CONFIGURATION_KEY, action: "unchanged" });
  } else {
    await stripe.billingPortal.configurations.create({
      business_profile: { headline: "Cubierto: tu plan y tus facturas" },
      ...(options.portalReturnUrl ? { default_return_url: options.portalReturnUrl } : {}),
      features: {
        customer_update: { enabled: true, allowed_updates: ["name", "email", "address", "tax_id"] },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
        subscription_update: { enabled: false },
      },
      metadata: { cubierto_key: PORTAL_CONFIGURATION_KEY },
    });
    lines.push({ kind: "portal", key: PORTAL_CONFIGURATION_KEY, action: "created" });
  }

  return lines;
}
