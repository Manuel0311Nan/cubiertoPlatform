"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import { reportException } from "@/observability/report";
import { requireOwner, ModuleNotActiveError, type PanelContext } from "@/modules/tenancy/panel";
import { resolvePublicReservationsTenant } from "./application/config";
import { cancelReservationByToken } from "./application/cancel";
import { createReservation } from "./application/create-reservation";
import { optOutOfReviewEmails, saveNoticeSettings } from "./application/review";
import { hitRateLimit } from "./application/rate-limit";
import { joinWaitlist } from "./application/waitlist";
import {
  addShiftClosure,
  createShift,
  removeShift,
  removeShiftClosure,
  saveRules,
  setShiftActive,
  updateShift,
  type OverCapacityReservation,
} from "./application/settings";
import { bookingFormSchema, bookingInputFromForm, invalidBookingFields, type BookingFormField } from "./domain/booking";
import { rulesFormSchema, rulesFromForm, type RulesFormField } from "./domain/settings";
import { invalidShiftFields, shiftFormSchema, shiftInputFromForm, type ShiftFormField } from "./domain/shifts";

/**
 * Acciones de reservas. Panel (RES-11): solo OWNER y con el módulo activo (CLAUDE.md §6.4); el
 * local sale de la sesión, nunca del formulario (§6.2). Público (RES-02): el local sale del slug
 * de la dirección, resuelto en el servidor (§6.3).
 */

const SETTINGS_PATH = "/panel/ajustes/reservas";

async function requireReservationsOwner(): Promise<PanelContext> {
  const panel = await requireOwner();
  if (!panel.modules.includes("RESERVATIONS")) throw new ModuleNotActiveError("Módulo RESERVATIONS no activo");
  return panel;
}

// ─── RES-11 · reglas ───────────────────────────────────────────────────────

export type RulesFormValues = Record<RulesFormField, string>;
export type RulesFormState =
  | { status: "idle" | "saved"; values: RulesFormValues }
  | { status: "invalid"; values: RulesFormValues; fields: RulesFormField[] };

const RULE_FIELDS: RulesFormField[] = [
  "autoConfirm",
  "minAdvanceHours",
  "maxAdvanceDays",
  "maxOnlinePartySize",
  "smallUpTo",
  "smallMinutes",
  "mediumUpTo",
  "mediumMinutes",
  "largeMinutes",
  "cancellationCutoffHours",
  "policyText",
];

export async function saveRulesAction(_previous: RulesFormState, formData: FormData): Promise<RulesFormState> {
  const panel = await requireReservationsOwner();
  const values = Object.fromEntries(RULE_FIELDS.map((f) => [f, String(formData.get(f) ?? "").trim()])) as RulesFormValues;
  // Decimales con coma, como se escriben en España ("1,5").
  const parsed = rulesFormSchema.safeParse({
    ...values,
    minAdvanceHours: values.minAdvanceHours.replace(",", "."),
    cancellationCutoffHours: values.cancellationCutoffHours.replace(",", "."),
  });
  if (!parsed.success) {
    return { status: "invalid", values, fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))] as RulesFormField[] };
  }
  await saveRules(panel.membership.tenantId, rulesFromForm(parsed.data));
  revalidatePath(SETTINGS_PATH);
  return { status: "saved", values };
}

// ─── RES-11 · turnos ───────────────────────────────────────────────────────

export type ShiftFormValues = { name: string; daysOfWeek: string[]; firstSeating: string; lastSeating: string; slotIntervalMinutes: string; maxCoversPerSlot: string; maxConcurrentCovers: string; validFrom: string; validTo: string };

export type ShiftFormState =
  | { status: "idle"; values: ShiftFormValues; key: number }
  | { status: "saved"; values: ShiftFormValues; key: number; overCapacity: OverCapacityReservation[]; created: boolean }
  | { status: "invalid"; values: ShiftFormValues; key: number; fields: ShiftFormField[] }
  | { status: "error"; values: ShiftFormValues; key: number; code: "TOO_MANY_SHIFTS" | "NOT_FOUND" };

export async function saveShiftAction(previous: ShiftFormState, formData: FormData): Promise<ShiftFormState> {
  const panel = await requireReservationsOwner();
  const raw = shiftInputFromForm(formData);
  const values: ShiftFormValues = raw;
  const parsed = shiftFormSchema.safeParse(raw);
  if (!parsed.success) return { status: "invalid", values, key: previous.key, fields: invalidShiftFields(parsed.error) };

  const id = String(formData.get("id") ?? "");
  const tenantId = panel.membership.tenantId;
  const result = id ? await updateShift(tenantId, id, parsed.data) : await createShift(tenantId, parsed.data);
  if (!result.ok) return { status: "error", values, key: previous.key, code: result.code };
  revalidatePath(SETTINGS_PATH);
  // Un turno nuevo vacía el formulario (otra `key`); uno editado se queda con lo guardado.
  return id
    ? { status: "saved", values, key: previous.key, overCapacity: result.overCapacity, created: false }
    : { status: "saved", values: emptyShiftValues(), key: previous.key + 1, overCapacity: [], created: true };
}

function emptyShiftValues(): ShiftFormValues {
  return { name: "", daysOfWeek: [], firstSeating: "", lastSeating: "", slotIntervalMinutes: "15", maxCoversPerSlot: "", maxConcurrentCovers: "", validFrom: "", validTo: "" };
}

export async function setShiftActiveAction(formData: FormData): Promise<void> {
  const panel = await requireReservationsOwner();
  await setShiftActive(panel.membership.tenantId, String(formData.get("id") ?? ""), formData.get("active") === "true");
  revalidatePath(SETTINGS_PATH);
}

export async function removeShiftAction(formData: FormData): Promise<void> {
  const panel = await requireReservationsOwner();
  await removeShift(panel.membership.tenantId, String(formData.get("id") ?? ""));
  revalidatePath(SETTINGS_PATH);
}

// ─── RES-11 · cerrar un turno ──────────────────────────────────────────────

export type ShiftClosureFormState =
  | { status: "idle" | "added"; key: number }
  | { status: "invalid"; code: string; values: { date: string; shiftId: string; reason: string }; key: number };

export async function addShiftClosureAction(previous: ShiftClosureFormState, formData: FormData): Promise<ShiftClosureFormState> {
  const panel = await requireReservationsOwner();
  const values = { date: String(formData.get("date") ?? ""), shiftId: String(formData.get("shiftId") ?? ""), reason: String(formData.get("reason") ?? "").trim().slice(0, 80) };
  const result = await addShiftClosure(panel.membership.tenantId, { ...values, reason: values.reason || null });
  if (!result.ok) return { status: "invalid", code: result.code, values, key: previous.key };
  revalidatePath(SETTINGS_PATH);
  return { status: "added", key: previous.key + 1 };
}

export async function removeShiftClosureAction(formData: FormData): Promise<void> {
  const panel = await requireReservationsOwner();
  await removeShiftClosure(panel.membership.tenantId, String(formData.get("id") ?? ""));
  revalidatePath(SETTINGS_PATH);
}

// ─── RES-02 · reservar (público) ───────────────────────────────────────────

export interface BookingFormValues {
  name: string;
  phone: string;
  email: string;
  comment: string;
  marketing: boolean;
  reviewOptOut: boolean;
  whatsappOptIn: boolean;
}

export interface BookingDone {
  code: string;
  status: "CONFIRMED" | "PENDING";
  name: string;
  email: string;
  date: string;
  time: string;
  partySize: number;
  startsAt: string;
  durationMinutes: number;
}

export type BookingFormState =
  | { status: "idle"; values: BookingFormValues }
  | { status: "invalid"; values: BookingFormValues; fields: BookingFormField[] }
  | { status: "slot_full"; values: BookingFormValues; alternatives: string[] }
  | { status: "error"; values: BookingFormValues; code: "SLOT_UNAVAILABLE" | "PHONE_LIMIT" | "RATE_LIMITED" | "LARGE_GROUP" | "ALREADY_WAITING" | "UNKNOWN" }
  | { status: "done"; values: BookingFormValues; reservation: BookingDone }
  /** RES-10: apuntado a la lista de espera. */
  | { status: "waiting"; values: BookingFormValues; name: string; time: string };

async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function bookAction(slug: string, _previous: BookingFormState, formData: FormData): Promise<BookingFormState> {
  const raw = bookingInputFromForm(formData);
  const values: BookingFormValues = { name: raw.name, phone: raw.phone, email: raw.email, comment: raw.comment, marketing: raw.marketing === "on", reviewOptOut: raw.reviewOptOut === "on", whatsappOptIn: raw.whatsappOptIn === "on" };

  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) return { status: "error", values, code: "UNKNOWN" };

  const parsed = bookingFormSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = invalidBookingFields(parsed.error);
    // Fecha, hora o personas manipuladas: no es un error del comensal en un campo.
    return fields.length ? { status: "invalid", values, fields } : { status: "error", values, code: "SLOT_UNAVAILABLE" };
  }
  // Campo trampa (RES-14): un bot lo rellena. No se guarda nada.
  if (parsed.data.website) return { status: "error", values, code: "UNKNOWN" };

  if (!(await hitRateLimit(tenant.tenantId, "reservation", await clientIp())).allowed) {
    return { status: "error", values, code: "RATE_LIMITED" };
  }

  try {
    const input = parsed.data;
    const result = await createReservation(tenant.tenantId, {
      date: input.date,
      time: input.time,
      partySize: input.partySize,
      name: input.name,
      phone: input.phone,
      email: input.email,
      comment: input.comment,
      marketingConsent: input.marketing,
      reviewOptOut: input.reviewOptOut,
      whatsappOptIn: input.whatsappOptIn,
      source: formData.get("embed") === "1" ? "WIDGET" : "WEB",
    });
    if (!result.ok) {
      if (result.code === "SLOT_FULL") return { status: "slot_full", values, alternatives: result.alternatives.map((s) => s.time) };
      return { status: "error", values, code: result.code };
    }
    // RES-03 y RES-04: el aviso sale justo después del commit, sin hacer esperar al comensal (PLT-08).
    after(() => dispatchOutboxEvent(result.noticeEventId));
    const r = result.reservation;
    return {
      status: "done",
      values,
      reservation: {
        code: r.code,
        status: r.status === "PENDING" ? "PENDING" : "CONFIRMED",
        name: input.name.split(/\s+/)[0] ?? input.name,
        email: input.email,
        date: input.date,
        time: input.time,
        partySize: r.partySize,
        startsAt: r.startsAt.toISOString(),
        durationMinutes: r.durationMinutes,
      },
    };
  } catch (error) {
    // Sin datos personales: solo el error (00-plataforma §9).
    reportException(error, { tenantId: tenant.tenantId, tags: { area: "reservations.book" } });
    return { status: "error", values, code: "UNKNOWN" };
  }
}

// ─── RES-10 · apuntarse a la lista de espera (público) ─────────────────────

export async function waitlistAction(slug: string, shiftId: string, _previous: BookingFormState, formData: FormData): Promise<BookingFormState> {
  const raw = bookingInputFromForm(formData);
  const values: BookingFormValues = { name: raw.name, phone: raw.phone, email: raw.email, comment: raw.comment, marketing: raw.marketing === "on", reviewOptOut: raw.reviewOptOut === "on", whatsappOptIn: raw.whatsappOptIn === "on" };

  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) return { status: "error", values, code: "UNKNOWN" };

  const parsed = bookingFormSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = invalidBookingFields(parsed.error);
    return fields.length ? { status: "invalid", values, fields } : { status: "error", values, code: "SLOT_UNAVAILABLE" };
  }
  if (parsed.data.website) return { status: "error", values, code: "UNKNOWN" };
  // Mismo límite que reservar (RES-14): apuntarse también crea datos.
  if (!(await hitRateLimit(tenant.tenantId, "reservation", await clientIp())).allowed) {
    return { status: "error", values, code: "RATE_LIMITED" };
  }

  try {
    const input = parsed.data;
    const result = await joinWaitlist(tenant.tenantId, {
      date: input.date,
      shiftId,
      time: input.time,
      partySize: input.partySize,
      name: input.name,
      phone: input.phone,
      email: input.email,
      comment: input.comment,
      marketingConsent: input.marketing,
      reviewOptOut: input.reviewOptOut,
      whatsappOptIn: input.whatsappOptIn,
      source: formData.get("embed") === "1" ? "WIDGET" : "WEB",
    });
    if (!result.ok) return { status: "error", values, code: result.code };
    return { status: "waiting", values, name: input.name.split(/\s+/)[0] ?? input.name, time: input.time };
  } catch (error) {
    reportException(error, { tenantId: tenant.tenantId, tags: { area: "reservations.waitlist" } });
    return { status: "error", values, code: "UNKNOWN" };
  }
}

// ─── RES-05, RES-19 y RES-20 · avisos (panel) ──────────────────────────────────────

export type NoticeSettingsFormState = { status: "idle" | "saved" } | { status: "error"; code: "NO_REVIEW_URL" | "WHATSAPP_UNAVAILABLE" };

export async function saveNoticeSettingsAction(_previous: NoticeSettingsFormState, formData: FormData): Promise<NoticeSettingsFormState> {
  const panel = await requireReservationsOwner();
  const result = await saveNoticeSettings(panel.membership.tenantId, {
    reminderEnabled: formData.get("reminderEnabled") === "on",
    reviewRequestEnabled: formData.get("reviewRequestEnabled") === "on",
    whatsappEnabled: formData.get("whatsappEnabled") === "on",
  });
  if (!result.ok) return { status: "error", code: result.code };
  revalidatePath(SETTINGS_PATH);
  return { status: "saved" };
}

// ─── RES-06 · cancelar con el enlace (público) ─────────────────────────────

export type CancelFormState = { status: "idle" | "cancelled" } | { status: "error"; code: "INVALID" | "TOO_LATE" | "UNKNOWN" };

/** El local sale del slug (§6.3) y la reserva, del token: nada llega del cliente salvo el token del enlace. */
export async function cancelReservationAction(slug: string, token: string): Promise<CancelFormState> {
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) return { status: "error", code: "INVALID" };
  try {
    const result = await cancelReservationByToken(tenant.tenantId, token);
    if (!result.ok) return { status: "error", code: result.code };
    after(() => dispatchOutboxEvent(result.noticeEventId));
    return { status: "cancelled" };
  } catch (error) {
    reportException(error, { tenantId: tenant.tenantId, tags: { area: "reservations.cancel" } });
    return { status: "error", code: "UNKNOWN" };
  }
}

// ─── RES-19 · baja del email de reseña (público) ───────────────────────────

export type ReviewOptOutFormState = { status: "idle" | "done" | "invalid" };

export async function optOutOfReviewEmailsAction(slug: string, token: string): Promise<ReviewOptOutFormState> {
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) return { status: "invalid" };
  return { status: (await optOutOfReviewEmails(tenant.tenantId, token)) ? "done" : "invalid" };
}
