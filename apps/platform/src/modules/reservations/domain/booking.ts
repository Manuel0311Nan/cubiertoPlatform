import { z } from "zod";
import { normalizePhone } from "@/modules/venue/domain/venue-details";
import { MAX_PARTY_SIZE } from "./settings";
import { isLocalDate, isLocalTime } from "./time";

/** RES-02: datos del formulario público de reserva. */

export const MAX_COMMENT_LENGTH = 500;

/** RES-14: como mucho 2 reservas activas del mismo teléfono para el mismo día en el mismo local. */
export const MAX_ACTIVE_PER_PHONE_PER_DAY = 2;

/** RES-14: límites por IP y local. */
export const RATE_LIMITS = {
  availability: { limit: 10, windowSeconds: 60 },
  reservation: { limit: 5, windowSeconds: 3600 },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

/** Inicio de la ventana fija que contiene `now`. */
export function windowStart(now: Date, windowSeconds: number): Date {
  const ms = windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

export const bookingFormSchema = z.object({
  date: z.string().refine(isLocalDate),
  time: z.string().refine(isLocalTime),
  partySize: z.coerce.number().int().min(1).max(MAX_PARTY_SIZE),
  name: z.string().trim().min(2).max(80),
  phone: z.string().transform((value, ctx) => {
    const phone = normalizePhone(value);
    if (!phone) ctx.addIssue({ code: "custom", message: "INVALID_PHONE" });
    return phone ?? "";
  }),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  comment: z
    .string()
    .trim()
    .max(MAX_COMMENT_LENGTH)
    .transform((v) => (v === "" ? null : v)),
  privacy: z.literal("on"),
  marketing: z
    .string()
    .optional()
    .transform((v) => v === "on"),
  /** RES-19: "No quiero recibir el email para dejar mi opinión". */
  reviewOptOut: z
    .string()
    .optional()
    .transform((v) => v === "on"),
  /** RES-20: "Recordármelo también por WhatsApp" (sin marcar por defecto). */
  whatsappOptIn: z
    .string()
    .optional()
    .transform((v) => v === "on"),
  /** Campo trampa (RES-14): una persona no lo ve; si llega con texto, es un bot. */
  website: z.string().max(200).optional(),
});

export type BookingFormInput = z.output<typeof bookingFormSchema>;
export type BookingFormField = "name" | "phone" | "email" | "comment" | "privacy";

const FORM_FIELDS: readonly string[] = ["name", "phone", "email", "comment", "privacy"];

export function invalidBookingFields(error: z.ZodError): BookingFormField[] {
  return [...new Set(error.issues.map((i) => String(i.path[0])).filter((k) => FORM_FIELDS.includes(k)))] as BookingFormField[];
}

export function bookingInputFromForm(formData: FormData) {
  const get = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : undefined;
  };
  return {
    date: get("date") ?? "",
    time: get("time") ?? "",
    partySize: get("partySize") ?? "",
    name: get("name") ?? "",
    phone: get("phone") ?? "",
    email: get("email") ?? "",
    comment: get("comment") ?? "",
    privacy: get("privacy"),
    marketing: get("marketing"),
    reviewOptOut: get("reviewOptOut"),
    whatsappOptIn: get("whatsappOptIn"),
    website: get("website"),
  };
}
