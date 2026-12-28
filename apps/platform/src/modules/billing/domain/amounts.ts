import { VAT_RATE, catalogPrice, PILOT_COUPON, type LookupKey } from "./catalog";

/**
 * Importes con IVA como los calcula Stripe con un tipo exclusivo (05-pagos §3): primero el
 * descuento sobre la línea, después el IVA de cada línea redondeado al céntimo, y el total es la
 * suma. Solo para enseñar importes antes de cobrar (panel, superadmin) y para los tests de BILL-03:
 * lo que se cobra lo calcula Stripe y se guarda tal cual (05-pagos §9).
 */

export interface InvoiceLine {
  unitAmountCents: number;
  quantity?: number;
  /** Descuento en porcentaje sobre esta línea (cupón). */
  percentOff?: number;
}

export interface InvoiceTotals {
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
}

function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

export function vatOf(amountCents: number): number {
  return roundHalfUp((amountCents * VAT_RATE.percentage) / 100);
}

export function invoiceTotals(lines: readonly InvoiceLine[]): InvoiceTotals {
  let subtotalCents = 0;
  let discountCents = 0;
  let taxCents = 0;
  for (const line of lines) {
    const gross = line.unitAmountCents * (line.quantity ?? 1);
    const discount = line.percentOff ? roundHalfUp((gross * line.percentOff) / 100) : 0;
    subtotalCents += gross;
    discountCents += discount;
    taxCents += vatOf(gross - discount);
  }
  return { subtotalCents, discountCents, taxCents, totalCents: subtotalCents - discountCents + taxCents };
}

/** Líneas de catálogo, con el cupón del piloto si toca (solo se aplica a la cuota del pack). */
export function catalogLines(keys: readonly LookupKey[], options: { pilotDiscount?: boolean } = {}): InvoiceLine[] {
  return keys.map((key) => {
    const price = catalogPrice(key);
    const discounted = options.pilotDiscount && (PILOT_COUPON.appliesToProductIds as readonly string[]).includes(price.productId);
    return { unitAmountCents: price.unitAmountCents, ...(discounted ? { percentOff: PILOT_COUPON.percentOff } : {}) };
  });
}

/** Lo que paga el local por el alta de la web: 499,00 € con IVA (05-pagos §3). */
export const SITE_SETUP_TOTAL_CENTS = invoiceTotals(catalogLines(["site_setup"])).totalCents;

const euroFormat = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

/** 9559 → "95,59 €". */
export function formatEuros(cents: number): string {
  return euroFormat.format(cents / 100);
}
