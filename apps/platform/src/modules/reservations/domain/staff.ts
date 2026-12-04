import { z } from "zod";
import { normalizePhone } from "@/modules/venue/domain/venue-details";
import { MAX_COMMENT_LENGTH } from "./booking";
import { MAX_PARTY_SIZE } from "./settings";
import { shiftRunsOn, type ShiftRules } from "./shifts";
import { isLocalDate, isLocalTime, isoWeekday, timeToMinutes } from "./time";

/** RES-09: reservas que apunta el personal (teléfono o WhatsApp) y walk-ins. */

export const MANUAL_SOURCES = ["PHONE", "WHATSAPP"] as const;
export type ManualSource = (typeof MANUAL_SOURCES)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v));

export const manualBookingSchema = z.object({
  date: z.string().refine(isLocalDate),
  time: z.string().refine(isLocalTime),
  partySize: z.coerce.number().int().min(1).max(MAX_PARTY_SIZE),
  name: z.string().trim().min(2).max(80),
  phone: z.string().transform((value, ctx) => {
    const phone = normalizePhone(value);
    if (!phone) ctx.addIssue({ code: "custom", message: "INVALID_PHONE" });
    return phone ?? "";
  }),
  // Email opcional: sin él no hay email de confirmación.
  email: z.union([z.literal(""), z.string().trim().toLowerCase().max(254).pipe(z.email())]).transform((v) => (v === "" ? null : v)),
  source: z.enum(MANUAL_SOURCES),
  notes: optionalText(MAX_COMMENT_LENGTH),
  force: z
    .string()
    .optional()
    .transform((v) => v === "1"),
});

export type ManualBookingInput = z.output<typeof manualBookingSchema>;
export type ManualBookingField = "date" | "time" | "partySize" | "name" | "phone" | "email" | "notes";
const MANUAL_FIELDS: readonly string[] = ["date", "time", "partySize", "name", "phone", "email", "notes"];

export function invalidManualFields(error: z.ZodError): ManualBookingField[] {
  return [...new Set(error.issues.map((i) => String(i.path[0])).filter((k) => MANUAL_FIELDS.includes(k)))] as ManualBookingField[];
}

export type ManualFormValues = { date: string; time: string; partySize: string; name: string; phone: string; email: string; source: string; notes: string };

export function emptyManualValues(date: string): ManualFormValues {
  return { date, time: "", partySize: "2", name: "", phone: "", email: "", source: "PHONE", notes: "" };
}

export function manualBookingFromForm(formData: FormData) {
  const get = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };
  return {
    date: get("date"),
    // Botón "Usar las 14:30" tras un hueco lleno: manda la hora aparte del campo.
    time: get("pickTime") || get("time"),
    partySize: get("partySize"),
    name: get("name"),
    phone: get("phone"),
    email: get("email"),
    source: get("source") || "PHONE",
    notes: get("notes"),
    force: get("force") || undefined,
  };
}

export const walkInSchema = z.object({
  partySize: z.coerce.number().int().min(1).max(MAX_PARTY_SIZE),
  name: optionalText(80),
});

/**
 * RES-09: turno al que se apunta un walk-in. Toda reserva lleva turno; se elige el del día cuya
 * franja (primera reserva hasta última reserva + duración) contiene la hora, si no el más cercano
 * de ese día y, si ese día no abre ninguno, el primero activo. null = el local no tiene turnos.
 */
export function shiftForWalkIn(shifts: readonly ShiftRules[], date: string, time: string, durationMinutes: number): ShiftRules | null {
  const now = timeToMinutes(time);
  const today = shifts.filter((s) => shiftRunsOn(s, date, isoWeekday(date)));
  const distance = (s: ShiftRules) => {
    const from = timeToMinutes(s.firstSeating);
    const to = timeToMinutes(s.lastSeating) + durationMinutes;
    return now < from ? from - now : now > to ? now - to : 0;
  };
  const nearest = [...today].sort((a, b) => distance(a) - distance(b))[0];
  return nearest ?? shifts.find((s) => s.active) ?? shifts[0] ?? null;
}
