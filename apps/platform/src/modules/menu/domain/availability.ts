import { z } from "zod";

/**
 * MENU-06: cuándo está disponible una carta, en la hora del local. `null` = siempre.
 * Días ISO: 1 = lunes … 7 = domingo. Una franja que pasa de medianoche ("20:00"–"01:00") no se
 * admite: se ponen dos franjas.
 */

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const availabilityWindowSchema = z
  .object({ days: z.array(z.number().int().min(1).max(7)).min(1).max(7), from: time, to: time })
  .refine((w) => w.from < w.to, { message: "TO_BEFORE_FROM" });

export const availabilitySchema = z.array(availabilityWindowSchema).max(6).nullable();

export type AvailabilityWindow = z.output<typeof availabilityWindowSchema>;
export type Availability = AvailabilityWindow[] | null;

export function readAvailability(value: unknown): Availability {
  const parsed = availabilitySchema.safeParse(value ?? null);
  return parsed.success && parsed.data && parsed.data.length > 0 ? parsed.data : null;
}

/** Día ISO y hora "HH:MM" de `now` en la zona del local. */
export function localDayAndTime(now: Date, timeZone: string): { day: number; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  return { day, time: `${get("hour")}:${get("minute")}` };
}

/** ¿Está la carta disponible ahora? (MENU-06). `to` no incluido: a las 16:00 ya no. */
export function isAvailableAt(availability: Availability, now: Date, timeZone: string): boolean {
  if (!availability) return true;
  const { day, time: current } = localDayAndTime(now, timeZone);
  return availability.some((w) => w.days.includes(day) && w.from <= current && current < w.to);
}

/** MENU-06: las cartas disponibles ahora, primero y en su orden; el resto, aparte (se muestran plegadas). */
export function splitByAvailability<T extends { availability: Availability }>(menus: readonly T[], now: Date, timeZone: string): { now: T[]; later: T[] } {
  const result = { now: [] as T[], later: [] as T[] };
  for (const menu of menus) (isAvailableAt(menu.availability, now, timeZone) ? result.now : result.later).push(menu);
  return result;
}
