"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import { requireModule, type PanelContext } from "@/modules/tenancy/panel";
import { anonymizeCustomer, saveCustomerNotes } from "./application/customers";
import { createReservation } from "./application/create-reservation";
import { assignTable, changeReservationStatus, setStaffNotes } from "./application/status";
import { createWalkIn } from "./application/walk-in";
import { confirmFromWaitlist } from "./application/waitlist";
import { MAX_COMMENT_LENGTH } from "./domain/booking";
import { customerNotesSchema } from "./domain/customers";
import { emptyManualValues, invalidManualFields, manualBookingFromForm, manualBookingSchema, walkInSchema, type ManualBookingField, type ManualFormValues } from "./domain/staff";
import { isStaffAction, STAFF_ACTIONS } from "./domain/status";
import { isLocalTime } from "./domain/time";

/**
 * Acciones de la sala (RES-08, RES-09, RES-10) y de las fichas (RES-13). Para OWNER y STAFF con el
 * módulo activo (reglas del repositorio, §6.4); el local sale de la sesión, nunca del formulario (§6.2). Forzar
 * una reserva por encima de la capacidad y anonimizar a un cliente son solo del OWNER.
 * Aparte de `actions.ts` (Ajustes y página pública) para que cada pantalla cargue solo lo suyo.
 */

const TODAY_PATH = "/panel";
const DAY_PATH = "/panel/reservas";
const CUSTOMERS_PATH = "/panel/clientes";
/** RES-21: la sala sobre la foto enseña las mismas reservas. */
const FLOOR_PATH = "/panel/sala";

function refresh() {
  // PLT-13: Hoy enseña las mismas reservas (turnos, llegadas, por confirmar).
  revalidatePath(TODAY_PATH);
  revalidatePath(DAY_PATH);
  revalidatePath(FLOOR_PATH);
  revalidatePath(CUSTOMERS_PATH, "layout");
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "");

// ─── RES-08 · acciones de un toque ─────────────────────────────────────────

export type RowActionState = { status: "idle" | "done" } | { status: "error"; code: "INVALID_TRANSITION" | "NOT_FOUND" };

export async function reservationActionAction(_previous: RowActionState, formData: FormData): Promise<RowActionState> {
  const panel = await requireModule("RESERVATIONS");
  const action = text(formData, "action");
  if (!isStaffAction(action)) return { status: "error", code: "INVALID_TRANSITION" };
  const result = await changeReservationStatus(panel.membership.tenantId, panel.user.id, text(formData, "id"), STAFF_ACTIONS[action]);
  if (!result.ok) return { status: "error", code: result.code };
  // RES-03: el aviso al comensal sale después del commit (PLT-08).
  const { noticeEventId } = result;
  if (noticeEventId) after(() => dispatchOutboxEvent(noticeEventId));
  refresh();
  return { status: "done" };
}

export async function staffNotesAction(formData: FormData): Promise<void> {
  const panel = await requireModule("RESERVATIONS");
  const notes = text(formData, "notes").trim().slice(0, MAX_COMMENT_LENGTH);
  await setStaffNotes(panel.membership.tenantId, panel.user.id, text(formData, "id"), notes || null);
  refresh();
}

export async function assignTableAction(formData: FormData): Promise<void> {
  const panel = await requireModule("RESERVATIONS");
  await assignTable(panel.membership.tenantId, panel.user.id, text(formData, "id"), text(formData, "tableId") || null);
  refresh();
}

// ─── RES-09 · reserva manual y walk-in ─────────────────────────────────────

export type ManualFormState =
  | { status: "idle"; values: ManualFormValues; key: number }
  | { status: "saved"; values: ManualFormValues; key: number; code: string }
  | { status: "invalid"; values: ManualFormValues; key: number; fields: ManualBookingField[] }
  /** Lleno a esa hora: el OWNER puede forzar, el resto elige otra hora. */
  | { status: "slot_full"; values: ManualFormValues; key: number; alternatives: string[]; canForce: boolean }
  | { status: "error"; values: ManualFormValues; key: number; code: "SLOT_UNAVAILABLE" };

const isOwner = (panel: PanelContext) => panel.membership.role === "OWNER";

export async function manualReservationAction(previous: ManualFormState, formData: FormData): Promise<ManualFormState> {
  const panel = await requireModule("RESERVATIONS");
  const raw = manualBookingFromForm(formData);
  const values: ManualFormValues = { date: raw.date, time: raw.time, partySize: raw.partySize, name: raw.name, phone: raw.phone, email: raw.email, source: raw.source, notes: raw.notes };
  const parsed = manualBookingSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = invalidManualFields(parsed.error);
    return fields.length ? { status: "invalid", values, key: previous.key, fields } : { status: "error", values, key: previous.key, code: "SLOT_UNAVAILABLE" };
  }
  const input = parsed.data;
  const result = await createReservation(
    panel.membership.tenantId,
    {
      date: input.date,
      time: input.time,
      partySize: input.partySize,
      name: input.name,
      phone: input.phone,
      email: input.email,
      comment: null,
      staffNotes: input.notes,
      marketingConsent: false,
      source: input.source,
    },
    new Date(),
    // Forzar es solo del OWNER: si otro lo manda, no cuenta.
    { actorUserId: panel.user.id, force: input.force && isOwner(panel) },
  );
  if (!result.ok) {
    if (result.code === "SLOT_FULL") {
      return { status: "slot_full", values, key: previous.key, alternatives: result.alternatives.map((s) => s.time), canForce: isOwner(panel) };
    }
    return { status: "error", values, key: previous.key, code: "SLOT_UNAVAILABLE" };
  }
  // RES-03: confirmación al comensal si dejó email (al local no se le avisa de lo que apunta él).
  after(() => dispatchOutboxEvent(result.noticeEventId));
  refresh();
  // Formulario vacío para la siguiente llamada, con el mismo día.
  return { status: "saved", values: emptyManualValues(input.date), key: previous.key + 1, code: result.reservation.code };
}

export type WalkInFormState = { status: "idle" | "saved"; key: number } | { status: "error"; key: number; code: "INVALID" | "NO_SHIFT" };

export async function walkInAction(previous: WalkInFormState, formData: FormData): Promise<WalkInFormState> {
  const panel = await requireModule("RESERVATIONS");
  const parsed = walkInSchema.safeParse({ partySize: text(formData, "partySize"), name: text(formData, "name") });
  if (!parsed.success) return { status: "error", key: previous.key, code: "INVALID" };
  const result = await createWalkIn(panel.membership.tenantId, panel.user.id, parsed.data);
  if (!result.ok) return { status: "error", key: previous.key, code: result.code };
  refresh();
  return { status: "saved", key: previous.key + 1 };
}

// ─── RES-10 · lista de espera ──────────────────────────────────────────────

export type WaitlistActionState =
  | { status: "idle" | "done" }
  | { status: "slot_full"; time: string; alternatives: string[]; canForce: boolean }
  | { status: "error"; code: "NOT_FOUND" | "INVALID_TRANSITION" | "SLOT_UNAVAILABLE" };

export async function confirmWaitlistAction(_previous: WaitlistActionState, formData: FormData): Promise<WaitlistActionState> {
  const panel = await requireModule("RESERVATIONS");
  const time = text(formData, "time");
  if (!isLocalTime(time)) return { status: "error", code: "SLOT_UNAVAILABLE" };
  const force = text(formData, "force") === "1" && isOwner(panel);
  const result = await confirmFromWaitlist(panel.membership.tenantId, panel.user.id, text(formData, "id"), time, force);
  if (!result.ok) {
    if (result.code === "SLOT_FULL") return { status: "slot_full", time, alternatives: result.alternatives.map((s) => s.time), canForce: isOwner(panel) };
    return { status: "error", code: result.code };
  }
  // RES-03: el aviso "confirmada" sale después del commit (PLT-08).
  after(() => dispatchOutboxEvent(result.noticeEventId));
  refresh();
  return { status: "done" };
}

// ─── RES-13 · fichas ───────────────────────────────────────────────────────

export type CustomerNotesState = { status: "idle" | "saved" } | { status: "invalid" };

export async function customerNotesAction(_previous: CustomerNotesState, formData: FormData): Promise<CustomerNotesState> {
  const panel = await requireModule("RESERVATIONS");
  const parsed = customerNotesSchema.safeParse(text(formData, "notes"));
  if (!parsed.success) return { status: "invalid" };
  await saveCustomerNotes(panel.membership.tenantId, text(formData, "id"), parsed.data);
  refresh();
  return { status: "saved" };
}

export async function anonymizeCustomerAction(formData: FormData): Promise<void> {
  const panel = await requireModule("RESERVATIONS");
  if (!isOwner(panel)) return;
  const id = text(formData, "id");
  await anonymizeCustomer(panel.membership.tenantId, panel.user.id, id);
  refresh();
  redirect(`${CUSTOMERS_PATH}/${id}`);
}
