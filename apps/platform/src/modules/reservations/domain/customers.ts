import { z } from "zod";

/** RES-13: fichas de cliente. */

export const MAX_CUSTOMER_NOTES = 1000;
export const CUSTOMER_PAGE_SIZE = 50;

export const customerNotesSchema = z
  .string()
  .trim()
  .max(MAX_CUSTOMER_NOTES)
  .transform((v) => (v === "" ? null : v));

/**
 * Cómo buscar lo que escribe el personal: el texto tal cual para nombre y email, y además solo las
 * cifras para el teléfono ("612 34" encuentra +34612345678). null = sin búsqueda.
 */
export function customerQuery(raw: string): { text: string; digits: string | null } | null {
  const text = raw.trim().slice(0, 80);
  if (text.length < 2) return null;
  const digits = text.replace(/\D/g, "");
  return { text, digits: digits.length >= 3 ? digits : null };
}

/** Lo que se guarda al anonimizar (RGPD): sin nombre, contacto, notas ni datos de salud. */
export const ANONYMIZED_CUSTOMER = {
  name: "",
  phone: null,
  email: null,
  notes: null,
  dietaryNotes: null,
  dietaryConsentAt: null,
  marketingConsentAt: null,
} as const;
