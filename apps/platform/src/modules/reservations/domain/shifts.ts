import { z } from "zod";
import { isLocalDate, isLocalTime, minutesToTime, timeToMinutes } from "./time";

/**
 * RES-11: turnos. Un turno tiene días de la semana, hora de la primera y de la última reserva,
 * intervalo de huecos (15 o 30 min) y dos límites de capacidad (03-reservas §3).
 * La última reserva es del mismo día que la primera y no antes: un turno no cruza la medianoche.
 */

export interface ShiftRules {
  id: string;
  name: string;
  daysOfWeek: number[];
  firstSeating: string;
  lastSeating: string;
  slotIntervalMinutes: number;
  maxCoversPerSlot: number;
  maxConcurrentCovers: number;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}

export const SLOT_INTERVALS = [15, 30] as const;
export const MAX_SHIFTS = 6;

/** Horas de los huecos de un turno: "13:00", "13:15"… hasta la última incluida. */
export function slotTimes(shift: Pick<ShiftRules, "firstSeating" | "lastSeating" | "slotIntervalMinutes">): string[] {
  if (!isLocalTime(shift.firstSeating) || !isLocalTime(shift.lastSeating) || shift.slotIntervalMinutes <= 0) return [];
  const first = timeToMinutes(shift.firstSeating);
  const last = timeToMinutes(shift.lastSeating);
  const times: string[] = [];
  for (let m = first; m <= last; m += shift.slotIntervalMinutes) times.push(minutesToTime(m));
  return times;
}

/** ¿Se abre el turno ese día? Activo, día de la semana y dentro de `validFrom`/`validTo`. */
export function shiftRunsOn(shift: ShiftRules, date: string, weekday: number): boolean {
  if (!shift.active || !shift.daysOfWeek.includes(weekday)) return false;
  if (shift.validFrom && date < shift.validFrom) return false;
  if (shift.validTo && date > shift.validTo) return false;
  return true;
}

const optionalDate = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || isLocalDate(v), "INVALID_DATE");

/** Formulario de un turno (RES-11). Los días llegan como varias casillas `daysOfWeek`. */
export const shiftFormSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    daysOfWeek: z.array(z.coerce.number().int().min(1).max(7)).min(1).max(7),
    firstSeating: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    lastSeating: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    slotIntervalMinutes: z.coerce.number().pipe(z.union([z.literal(15), z.literal(30)])),
    maxCoversPerSlot: z.coerce.number().int().min(1).max(500),
    maxConcurrentCovers: z.coerce.number().int().min(1).max(2000),
    validFrom: optionalDate,
    validTo: optionalDate,
  })
  .refine((v) => v.lastSeating >= v.firstSeating, { path: ["lastSeating"], message: "LAST_BEFORE_FIRST" })
  .refine((v) => v.maxConcurrentCovers >= v.maxCoversPerSlot, { path: ["maxConcurrentCovers"], message: "CONCURRENT_BELOW_SLOT" })
  .refine((v) => !v.validFrom || !v.validTo || v.validTo >= v.validFrom, { path: ["validTo"], message: "TO_BEFORE_FROM" })
  .transform((v) => ({ ...v, daysOfWeek: [...new Set(v.daysOfWeek)].sort((a, b) => a - b) }));

export type ShiftInput = z.output<typeof shiftFormSchema>;
export type ShiftFormField = keyof z.input<typeof shiftFormSchema>;

export function shiftInputFromForm(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    daysOfWeek: formData.getAll("daysOfWeek").map(String),
    firstSeating: String(formData.get("firstSeating") ?? ""),
    lastSeating: String(formData.get("lastSeating") ?? ""),
    slotIntervalMinutes: String(formData.get("slotIntervalMinutes") ?? ""),
    maxCoversPerSlot: String(formData.get("maxCoversPerSlot") ?? ""),
    maxConcurrentCovers: String(formData.get("maxConcurrentCovers") ?? ""),
    validFrom: String(formData.get("validFrom") ?? ""),
    validTo: String(formData.get("validTo") ?? ""),
  };
}

export function invalidShiftFields(error: z.ZodError): ShiftFormField[] {
  return [...new Set(error.issues.map((i) => String(i.path[0])))] as ShiftFormField[];
}
