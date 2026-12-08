import { z } from "zod";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { WEEKDAYS, type OpeningHours, type Weekday } from "@/modules/venue/domain/opening-hours";

/**
 * WEB-16 · `<slug>.<PLATFORM_DOMAIN>` (01-webs §6). Reglas puras: si el local tiene su web publicada,
 * redirección permanente a su dominio; si no, la página mínima con sus datos y sus botones.
 */

export type WebsiteStatusValue = "IN_PROGRESS" | "LIVE" | "PAUSED";

export interface WebsiteSnapshot {
  status: WebsiteStatusValue;
  primaryDomain: string | null;
}

/** Caché de la página mínima por local (CLAUDE.md §6.8): se invalida al guardar datos que salen en ella. */
export function siteCacheTag(tenantId: string): string {
  return `tenant:${tenantId}:site`;
}

/**
 * Adónde redirige `<slug>.<dominio>`, o null si toca la página mínima. Solo con la web publicada
 * (`LIVE`), con dominio y con el módulo `SITE` en uso: sin `SITE` o en construcción, página mínima.
 */
export function websiteRedirect(website: WebsiteSnapshot | null, modules: readonly ModuleKeyValue[]): string | null {
  if (!website || website.status !== "LIVE" || !website.primaryDomain) return null;
  if (!modules.includes("SITE")) return null;
  return `https://${website.primaryDomain}/`;
}

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Dominio de la web tal y como lo pega el superadmin ("https://www.CasaBrezo.es/") → "www.casabrezo.es".
 * No quita `www`: se guarda el que sirve la web (WEB-08: la otra variante redirige en Vercel).
 * Devuelve null si no es un dominio o es de la plataforma (redirigir a sí misma haría un bucle).
 */
export function normalizeWebsiteDomain(input: string, platformDomain: string): string | null {
  const value = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
  if (!HOSTNAME.test(value)) return null;
  const platform = platformDomain.trim().toLowerCase();
  if (value === platform || value.endsWith(`.${platform}`)) return null;
  return value;
}

export type WebsiteFormError = "INVALID_DOMAIN" | "DOMAIN_REQUIRED" | "DOMAIN_TAKEN";

export const websiteFormSchema = z.object({
  tenantId: z.string().min(1),
  status: z.enum(["IN_PROGRESS", "LIVE", "PAUSED"]),
  primaryDomain: z.string().trim().max(253),
});

/** Comprueba la ficha de la web que guarda el superadmin. Publicada exige dominio. */
export function validateWebsiteInput(
  input: { status: WebsiteStatusValue; primaryDomain: string },
  platformDomain: string,
): { ok: true; value: WebsiteSnapshot } | { ok: false; code: WebsiteFormError } {
  let primaryDomain: string | null = null;
  if (input.primaryDomain.trim()) {
    primaryDomain = normalizeWebsiteDomain(input.primaryDomain, platformDomain);
    if (!primaryDomain) return { ok: false, code: "INVALID_DOMAIN" };
  }
  if (input.status === "LIVE" && !primaryDomain) return { ok: false, code: "DOMAIN_REQUIRED" };
  return { ok: true, value: { status: input.status, primaryDomain } };
}

/** `liveAt` de la ficha: se fija la primera vez que pasa a `LIVE` y no cambia después. */
export function nextLiveAt(previous: Date | null, status: WebsiteStatusValue, now: Date): Date | null {
  if (previous) return previous;
  return status === "LIVE" ? now : null;
}

/** Mensaje por defecto del enlace de WhatsApp (RES-18). */
export function defaultWhatsAppMessage(venueName: string): string {
  return `Hola, quiero reservar mesa en ${venueName}.`;
}

/** `https://wa.me/<número sin +>?text=<mensaje>` (RES-18), o null sin número. */
export function whatsAppHref(phone: string | null, message: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, "");
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export interface VenueSiteLinks {
  /** Carta pública (`MENU`). */
  menu: string | null;
  /** Reservas públicas (`RESERVATIONS`). */
  reserve: string | null;
  /** RES-18: solo con número de WhatsApp. */
  whatsapp: string | null;
  /** Llamar, si hay teléfono. */
  call: string | null;
}

/** Botones de la página mínima según los módulos del local y sus datos (WEB-16, RES-18). */
export function venueSiteLinks(input: {
  appBaseUrl: string;
  slug: string;
  modules: readonly ModuleKeyValue[];
  venueName: string;
  phone: string | null;
  whatsappPhone: string | null;
  whatsappMessage: string | null;
}): VenueSiteLinks {
  const base = input.appBaseUrl.replace(/\/$/, "");
  const message = input.whatsappMessage?.trim() || defaultWhatsAppMessage(input.venueName);
  return {
    menu: input.modules.includes("MENU") ? `${base}/c/${input.slug}` : null,
    reserve: input.modules.includes("RESERVATIONS") ? `${base}/r/${input.slug}` : null,
    whatsapp: whatsAppHref(input.whatsappPhone, message),
    call: input.phone ? `tel:${input.phone.replace(/[^\d+]/g, "")}` : null,
  };
}

export interface HoursRow {
  days: Weekday[];
  ranges: string[];
}

/**
 * Horario para leer de un vistazo: días seguidos con las mismas franjas, juntos
 * ("Martes a jueves · 13:00–16:00, 20:00–23:30"). Un día sin franjas sale como cerrado (ranges vacío).
 */
export function groupOpeningHours(hours: OpeningHours): HoursRow[] {
  const rows: HoursRow[] = [];
  for (const day of WEEKDAYS) {
    const ranges = hours[day].map((r) => `${r.open}–${r.close}`);
    const last = rows.at(-1);
    if (last && last.ranges.join() === ranges.join()) last.days.push(day);
    else rows.push({ days: [day], ranges });
  }
  return rows;
}

/** El horario tiene alguna franja (si no, la página no enseña la tabla). */
export function hasOpeningHours(hours: OpeningHours): boolean {
  return WEEKDAYS.some((day) => hours[day].length > 0);
}

const SCHEMA_DAYS: Record<Weekday, string> = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};

/** JSON-LD `Restaurant` de la página mínima (schema.org), solo con datos que el local ya publica. */
export function restaurantJsonLd(input: {
  name: string;
  url: string;
  phone: string | null;
  addressLine: string | null;
  city: string | null;
  postalCode: string | null;
  hours: OpeningHours;
  menuUrl: string | null;
  reserveUrl: string | null;
}): Record<string, unknown> {
  const address = input.addressLine || input.city || input.postalCode;
  const opening = WEEKDAYS.flatMap((day) =>
    input.hours[day].map((r) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: SCHEMA_DAYS[day], opens: r.open, closes: r.close })),
  );
  return {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: input.name,
    url: input.url,
    ...(input.phone ? { telephone: input.phone } : {}),
    ...(address
      ? {
          address: {
            "@type": "PostalAddress",
            ...(input.addressLine ? { streetAddress: input.addressLine } : {}),
            ...(input.city ? { addressLocality: input.city } : {}),
            ...(input.postalCode ? { postalCode: input.postalCode } : {}),
            addressCountry: "ES",
          },
        }
      : {}),
    ...(opening.length ? { openingHoursSpecification: opening } : {}),
    ...(input.menuUrl ? { hasMenu: input.menuUrl } : {}),
    ...(input.reserveUrl ? { acceptsReservations: input.reserveUrl } : {}),
  };
}

/** JSON dentro de `<script type="application/ld+json">` sin que un `</script>` del texto lo corte. */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** Teléfono para leer: "+34600123456" → "600 12 34 56". Los de fuera de España, tal cual. */
export function displayPhone(phone: string): string {
  const spanish = /^\+34(\d{3})(\d{2})(\d{2})(\d{2})$/.exec(phone.replace(/\s/g, ""));
  return spanish ? spanish.slice(1).join(" ") : phone;
}

/** Enlace a Google Maps con la dirección del local (sin coordenadas: el local no siempre las tiene). */
export function mapsHref(parts: readonly (string | null)[]): string | null {
  const query = parts.filter(Boolean).join(", ");
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : null;
}
