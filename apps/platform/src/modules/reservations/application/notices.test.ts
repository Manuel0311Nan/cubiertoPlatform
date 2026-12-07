import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { EmailMessage, EmailSender } from "@/modules/notifications/domain/email";
import {
  dispatchOutboxEvent,
  processDueOutboxEvents,
  resetOpportunisticSweep,
  sweepOutboxOpportunistically,
  type OutboxDeps,
} from "@/modules/notifications/application/outbox";
import { OUTBOX_HANDLERS } from "@/modules/notifications/application/outbox-handlers";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { RESERVATION_EVENTS, reminderEventId, signReviewOptOut } from "../domain/notices";
import { getAvailability } from "./availability";
import { cancelReservationByToken, getCancelView } from "./cancel";
import { createReservation, type NewReservation } from "./create-reservation";
import { runReservationDailyTasks, runReservationDailyTasksForTenant } from "./daily";
import { cancelUrl, enqueueReservationNotice, prepareReservationNotice, reservationLinkSecret } from "./notices";
import { optOutOfReviewEmails, saveNoticeSettings } from "./review";
import { DEFAULT_RULES } from "../domain/settings";
import { createShift, saveRules } from "./settings";

class FakeSender implements EmailSender {
  sent: { message: EmailMessage; idempotencyKey: string }[] = [];
  async send(message: EmailMessage, { idempotencyKey }: { idempotencyKey: string }) {
    this.sent.push({ message, idempotencyKey });
  }
}

const tenantIds: string[] = [];
// Jueves 17 de diciembre de 2026, 9:00 en Madrid (hora del cron diario); reservas para el viernes 18.
const booked = new Date("2026-12-10T10:00:00Z");
const cronNow = new Date("2026-12-17T08:00:00Z");
const DATE = "2026-12-18";

function deps(sender: FakeSender, now: Date): OutboxDeps {
  return { email: sender, now: () => now, handlers: OUTBOX_HANDLERS };
}

async function tenant(options: { venueEmail?: string | null; googleReviewUrl?: string | null } = {}) {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `n-${suffix}`, name: `Local ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().tenantModule.create({ data: { tenantId: created.id, module: "RESERVATIONS", status: "ACTIVE" } });
  await getSystemDb().venue.create({
    data: {
      tenantId: created.id,
      name: `Casa ${suffix}`,
      email: options.venueEmail === undefined ? `local-${suffix}@cubierto.test` : options.venueEmail,
      addressLine: "Calle Mayor 3",
      city: "Alcalá de Henares",
      phone: "+34918000000",
      googleReviewUrl: options.googleReviewUrl ?? null,
    },
  });
  const shift = await createShift(created.id, {
    name: "Todo el día",
    daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    firstSeating: "12:00",
    lastSeating: "22:00",
    slotIntervalMinutes: 30,
    maxCoversPerSlot: 8,
    maxConcurrentCovers: 8,
    validFrom: null,
    validTo: null,
  });
  if (!shift.ok) throw new Error("turno");
  return { tenantId: created.id, slug: created.slug };
}

let phoneCounter = 0;
function booking(overrides: Partial<NewReservation> = {}): NewReservation {
  phoneCounter += 1;
  return {
    date: DATE,
    time: "14:00",
    partySize: 4,
    name: "Ana Ruiz",
    phone: `+3462${String(phoneCounter).padStart(7, "0")}`,
    email: `ana${phoneCounter}@correo.test`,
    comment: null,
    marketingConsent: false,
    source: "WEB",
    ...overrides,
  };
}

async function book(tenantId: string, overrides: Partial<NewReservation> = {}, now = booked) {
  const result = await createReservation(tenantId, booking(overrides), now);
  if (!result.ok) throw new Error(`reserva: ${result.code}`);
  // createdAt lo pone la base de datos con la hora real; aquí, la del test (RES-05 mira la antelación).
  await getTenantDb(tenantId).reservation.update({ where: { id: result.reservation.id }, data: { createdAt: now } });
  return result;
}

/** El token del enlace que va en los emails. */
async function tokenOf(tenantId: string, slug: string, code: string) {
  return cancelUrl(slug, tenantId, code).split("/cancelar/")[1]!;
}

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.rateLimitHit.deleteMany({ where });
  await db.outboxEvent.deleteMany({ where });
  await db.reservationEvent.deleteMany({ where });
  await db.reservation.deleteMany({ where });
  await db.customer.deleteMany({ where });
  await db.shift.deleteMany({ where });
  await db.reservationSettings.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenantModule.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await disconnectDb();
});

describe("RES-03 y RES-04 · avisos al reservar", () => {
  test("RES-03/RES-04: una reserva online confirmada manda el email al comensal y el aviso al local, una vez", async () => {
    const { tenantId, slug } = await tenant();
    const result = await book(tenantId);
    const sender = new FakeSender();
    expect(await dispatchOutboxEvent(result.noticeEventId, deps(sender, booked))).toMatchObject({ status: "SENT" });
    expect(sender.sent.map((s) => s.message.subject)).toEqual([
      expect.stringMatching(/^Reserva confirmada en Casa /),
      expect.stringMatching(/^Nueva reserva: Ana Ruiz, 4 personas, viernes, 18 de diciembre, 14:00$/),
    ]);
    expect(sender.sent.map((s) => s.idempotencyKey)).toEqual([`${result.noticeEventId}:guest`, `${result.noticeEventId}:venue:0`]);
    const guestEmail = sender.sent[0]!.message;
    expect(guestEmail.text).toContain(result.reservation.code);
    // El enlace del email abre la página de cancelar de esa reserva.
    const token = guestEmail.text.match(/\/cancelar\/([\w-]+)/)![1]!;
    expect(token).toBe(await tokenOf(tenantId, slug, result.reservation.code));
    expect(await getCancelView(tenantId, token, booked)).toMatchObject({ state: "cancellable", code: result.reservation.code });
    // El evento no guarda datos personales: solo el id de la reserva.
    const event = await getTenantDb(tenantId).outboxEvent.findUniqueOrThrow({ where: { id: result.noticeEventId } });
    expect(event.payload).toEqual({ reservationId: result.reservation.id });
    // Repetirlo no manda nada más.
    expect(await dispatchOutboxEvent(result.noticeEventId, deps(sender, booked))).toMatchObject({ skipped: true });
    expect(sender.sent).toHaveLength(2);
  });

  test("RES-03: con confirmación manual, 'Hemos recibido tu solicitud' y, al confirmarla, otro email", async () => {
    const { tenantId } = await tenant();
    await saveRules(tenantId, { ...DEFAULT_RULES, autoConfirm: false });
    const result = await book(tenantId);
    expect(result.reservation.status).toBe("PENDING");
    const pending = await prepareReservationNotice(RESERVATION_EVENTS.created, tenantId, result.reservation.id, booked);
    expect(pending.ok && pending.emails.map((e) => e.message.subject)).toEqual([expect.stringMatching(/^Hemos recibido tu solicitud/), expect.stringMatching(/^Reserva por confirmar:/)]);

    // Lo que hará la sala (RES-08) al confirmar: cambio de estado y aviso en la misma transacción.
    const eventId = await getTenantDb(tenantId).$tenantTransaction(async (tx) => {
      await tx.reservation.update({ where: { id: result.reservation.id }, data: { status: "CONFIRMED", confirmedAt: booked } });
      return enqueueReservationNotice(tx, tenantId, result.reservation.id, "confirmed");
    });
    const sender = new FakeSender();
    await dispatchOutboxEvent(eventId, deps(sender, booked));
    expect(sender.sent.map((s) => s.message.subject)).toEqual([expect.stringMatching(/^Reserva confirmada en/)]);
  });

  test("RES-04: una reserva por teléfono no avisa al local; sin email del local, avisa a los OWNER", async () => {
    const { tenantId } = await tenant({ venueEmail: null });
    const phone = await book(tenantId, { source: "PHONE" });
    const viaPhone = await prepareReservationNotice(RESERVATION_EVENTS.created, tenantId, phone.reservation.id, booked);
    expect(viaPhone.ok && viaPhone.emails.map((e) => e.key)).toEqual(["guest"]);

    const owner = await getSystemDb().user.create({ data: { email: `owner-${uniqueSuffix()}@cubierto.test`, name: "Dueña" } });
    await getSystemDb().membership.create({ data: { userId: owner.id, tenantId, role: "OWNER" } });
    try {
      const web = await book(tenantId, { time: "20:00" });
      const viaWeb = await prepareReservationNotice(RESERVATION_EVENTS.created, tenantId, web.reservation.id, booked);
      expect(viaWeb.ok && viaWeb.emails.map((e) => e.message.to)).toEqual([expect.stringMatching(/^ana\d+@/), owner.email]);
    } finally {
      await getSystemDb().membership.deleteMany({ where: { tenantId } });
      await getSystemDb().user.delete({ where: { id: owner.id } });
    }
  });

  test("RES-03: una reserva cancelada antes de que salga el aviso no manda nada (FAILED sin reintentos)", async () => {
    const { tenantId } = await tenant();
    const result = await book(tenantId);
    await getTenantDb(tenantId).reservation.update({ where: { id: result.reservation.id }, data: { status: "CANCELLED_BY_VENUE" } });
    const sender = new FakeSender();
    expect(await dispatchOutboxEvent(result.noticeEventId, deps(sender, booked))).toMatchObject({ status: "FAILED" });
    expect(sender.sent).toHaveLength(0);
  });
});

describe("RES-06 · cancelar desde el enlace", () => {
  test("RES-06: cancela, libera la capacidad y avisa al comensal y al local; el segundo intento ya no vale", async () => {
    const { tenantId, slug } = await tenant();
    const result = await book(tenantId, { partySize: 8 });
    const before = await getAvailability(tenantId, { date: DATE, partySize: 2 }, booked);
    expect(before.result.status === "ok" && before.result.shifts[0]!.slots.find((s) => s.time === "14:00")?.available).toBe(false);

    const token = await tokenOf(tenantId, slug, result.reservation.code);
    const cancelled = await cancelReservationByToken(tenantId, token, booked);
    expect(cancelled.ok).toBe(true);
    const saved = await getTenantDb(tenantId).reservation.findUniqueOrThrow({ where: { id: result.reservation.id } });
    expect(saved).toMatchObject({ status: "CANCELLED_BY_CUSTOMER", cancelledAt: booked });
    const after = await getAvailability(tenantId, { date: DATE, partySize: 2 }, booked);
    expect(after.result.status === "ok" && after.result.shifts[0]!.slots.find((s) => s.time === "14:00")?.available).toBe(true);

    const sender = new FakeSender();
    if (cancelled.ok) await dispatchOutboxEvent(cancelled.noticeEventId, deps(sender, booked));
    expect(sender.sent.map((s) => s.message.subject)).toEqual([expect.stringMatching(/^Has cancelado tu reserva/), expect.stringMatching(/^Reserva cancelada: Ana Ruiz/)]);

    // Token ya usado: mensaje claro sin datos.
    expect(await cancelReservationByToken(tenantId, token, booked)).toEqual({ ok: false, code: "INVALID" });
    expect(await getCancelView(tenantId, token, booked)).toEqual({ state: "invalid" });
  });

  test("RES-06: cancelar después del límite → rechazado", async () => {
    const { tenantId, slug } = await tenant();
    const result = await book(tenantId);
    const token = await tokenOf(tenantId, slug, result.reservation.code);
    // 14:00 en Madrid son las 13:00 UTC; el límite por defecto es 2 horas antes.
    const late = new Date("2026-12-18T11:30:00Z");
    expect(await getCancelView(tenantId, token, late)).toMatchObject({ state: "too_late", venuePhone: "+34918000000" });
    expect(await cancelReservationByToken(tenantId, token, late)).toEqual({ ok: false, code: "TOO_LATE" });
    expect((await getTenantDb(tenantId).reservation.findUniqueOrThrow({ where: { id: result.reservation.id } })).status).toBe("CONFIRMED");
  });

  test("RES-06: token de otra reserva, inventado o de otro tenant → no revela datos", async () => {
    const a = await tenant();
    const b = await tenant();
    const result = await book(a.tenantId);
    const tokenA = await tokenOf(a.tenantId, a.slug, result.reservation.code);
    // Aislamiento: el mismo token en el local B no encuentra nada.
    expect(await getCancelView(b.tenantId, tokenA, booked)).toEqual({ state: "invalid" });
    expect(await cancelReservationByToken(b.tenantId, tokenA, booked)).toEqual({ ok: false, code: "INVALID" });
    // El token de B para el mismo código tampoco abre la reserva de A.
    expect(await getCancelView(a.tenantId, await tokenOf(b.tenantId, b.slug, result.reservation.code), booked)).toEqual({ state: "invalid" });
    expect(await getCancelView(a.tenantId, "x".repeat(43), booked)).toEqual({ state: "invalid" });
    expect(await getCancelView(a.tenantId, "corto", booked)).toEqual({ state: "invalid" });
    expect((await getTenantDb(a.tenantId).reservation.findUniqueOrThrow({ where: { id: result.reservation.id } })).status).toBe("CONFIRMED");
  });
});

describe("RES-05 · recordatorio del cron diario", () => {
  test("RES-05: una reserva no recibe dos recordatorios aunque el cron se ejecute dos veces", async () => {
    const { tenantId } = await tenant();
    const result = await book(tenantId);
    expect(await runReservationDailyTasksForTenant(tenantId, cronNow)).toEqual({ reminders: 1, whatsappReminders: 0, reviewRequests: 0 });
    expect(await runReservationDailyTasksForTenant(tenantId, cronNow)).toEqual({ reminders: 0, whatsappReminders: 0, reviewRequests: 0 });
    const events = await getTenantDb(tenantId).outboxEvent.findMany({ where: { type: RESERVATION_EVENTS.reminder } });
    expect(events.map((e) => e.id)).toEqual([reminderEventId(result.reservation.id)]);

    const sender = new FakeSender();
    await dispatchOutboxEvent(events[0]!.id, deps(sender, cronNow));
    expect(sender.sent.map((s) => s.message.subject)).toEqual([expect.stringMatching(/^Mañana te esperamos en/)]);
    expect(sender.sent[0]!.message.text).toContain("/cancelar/");
  });

  test("RES-05: sin recordatorio si se reservó con menos de 24 h, si no está confirmada o si el local lo apaga", async () => {
    const { tenantId } = await tenant();
    // Reservada para las 13:00 del 18 (12:00 UTC) a las 13:00 UTC del 17: 23 horas antes.
    const late = await book(tenantId, { time: "13:00" });
    await getTenantDb(tenantId).reservation.update({ where: { id: late.reservation.id }, data: { createdAt: new Date("2026-12-17T13:00:00Z") } });
    const pending = await book(tenantId, { time: "20:00" });
    await getTenantDb(tenantId).reservation.update({ where: { id: pending.reservation.id }, data: { status: "PENDING" } });
    expect(await runReservationDailyTasksForTenant(tenantId, cronNow)).toEqual({ reminders: 0, whatsappReminders: 0, reviewRequests: 0 });

    const other = await tenant();
    await book(other.tenantId);
    expect((await saveNoticeSettings(other.tenantId, { reminderEnabled: false, reviewRequestEnabled: false, whatsappEnabled: false })).ok).toBe(true);
    expect(await runReservationDailyTasksForTenant(other.tenantId, cronNow)).toEqual({ reminders: 0, whatsappReminders: 0, reviewRequests: 0 });
  });

  test("RES-05: si la reserva se cancela entre medias, el recordatorio queda FAILED sin enviarse", async () => {
    const { tenantId } = await tenant();
    const result = await book(tenantId);
    await runReservationDailyTasksForTenant(tenantId, cronNow);
    await getTenantDb(tenantId).reservation.update({ where: { id: result.reservation.id }, data: { status: "CANCELLED_BY_CUSTOMER" } });
    const sender = new FakeSender();
    expect(await dispatchOutboxEvent(reminderEventId(result.reservation.id), deps(sender, cronNow))).toMatchObject({ status: "FAILED" });
    expect(sender.sent).toHaveLength(0);
  });

  test("PLT-08: el cron diario recorre solo los locales con reservas y no se para por uno", async () => {
    const { tenantId } = await tenant();
    await book(tenantId);
    const errors: string[] = [];
    const result = await runReservationDailyTasks(cronNow, (id) => errors.push(id));
    expect(result.reminders).toBeGreaterThanOrEqual(1);
    expect(result.failedTenants).toEqual(errors);
  });
});

describe("RES-19 · email de reseña", () => {
  const REVIEW_URL = "https://g.page/r/CasaTest/review";
  // Las reservas son del viernes 18; el cron del sábado 19 pide la reseña.
  const dayAfter = new Date("2026-12-19T08:00:00Z");

  async function visited(tenantId: string, status: "COMPLETED" | "SEATED" | "NO_SHOW", overrides: Partial<NewReservation> = {}) {
    const result = await book(tenantId, overrides);
    await getTenantDb(tenantId).reservation.update({ where: { id: result.reservation.id }, data: { status } });
    return result;
  }

  test("RES-19: sin googleReviewUrl no se puede activar", async () => {
    const { tenantId } = await tenant();
    expect(await saveNoticeSettings(tenantId, { reminderEnabled: true, reviewRequestEnabled: true, whatsappEnabled: false })).toEqual({ ok: false, code: "NO_REVIEW_URL" });
  });

  test("RES-19: a quien vino, una vez; nunca a NO_SHOW; nunca dos veces aunque el cron repita", async () => {
    const { tenantId } = await tenant({ googleReviewUrl: REVIEW_URL });
    expect(await saveNoticeSettings(tenantId, { reminderEnabled: true, reviewRequestEnabled: true, whatsappEnabled: false })).toEqual({ ok: true });
    const came = await visited(tenantId, "COMPLETED", { time: "13:00" });
    await visited(tenantId, "NO_SHOW", { time: "14:00" });
    expect(await runReservationDailyTasksForTenant(tenantId, dayAfter)).toEqual({ reminders: 0, whatsappReminders: 0, reviewRequests: 1 });
    expect(await runReservationDailyTasksForTenant(tenantId, dayAfter)).toEqual({ reminders: 0, whatsappReminders: 0, reviewRequests: 0 });

    const saved = await getTenantDb(tenantId).reservation.findUniqueOrThrow({ where: { id: came.reservation.id }, include: { customer: true } });
    expect(saved.reviewRequestedAt).toEqual(dayAfter);
    expect(saved.customer.lastReviewRequestAt).toEqual(dayAfter);

    const events = await getTenantDb(tenantId).outboxEvent.findMany({ where: { type: RESERVATION_EVENTS.reviewRequest } });
    expect(events).toHaveLength(1);
    const sender = new FakeSender();
    await dispatchOutboxEvent(events[0]!.id, deps(sender, dayAfter));
    const email = sender.sent[0]!.message;
    expect(email.subject).toMatch(/^Gracias por venir a Casa /);
    expect(email.html).toContain(`href="${REVIEW_URL}"`);
    expect(email.text).toContain("/baja-resenas/");
  });

  test("RES-19: un cliente con email de reseña hace 30 días no recibe otro; con reviewEmailOptOutAt no se envía", async () => {
    const { tenantId } = await tenant({ googleReviewUrl: REVIEW_URL });
    await saveNoticeSettings(tenantId, { reminderEnabled: true, reviewRequestEnabled: true, whatsappEnabled: false });
    const recent = await visited(tenantId, "SEATED", { time: "13:00" });
    await getTenantDb(tenantId).customer.updateMany({ where: { reservations: { some: { id: recent.reservation.id } } }, data: { lastReviewRequestAt: new Date(dayAfter.getTime() - 30 * 86_400_000) } });
    await visited(tenantId, "COMPLETED", { time: "14:00", reviewOptOut: true });
    expect(await runReservationDailyTasksForTenant(tenantId, dayAfter)).toEqual({ reminders: 0, whatsappReminders: 0, reviewRequests: 0 });
  });

  test("RES-19: la casilla del formulario y el enlace de baja guardan reviewEmailOptOutAt; el enlace de otro local no vale", async () => {
    const a = await tenant({ googleReviewUrl: REVIEW_URL });
    const b = await tenant({ googleReviewUrl: REVIEW_URL });
    const withBox = await book(a.tenantId, { reviewOptOut: true });
    const customerWithBox = await getTenantDb(a.tenantId).reservation.findUniqueOrThrow({ where: { id: withBox.reservation.id }, include: { customer: true } });
    expect(customerWithBox.customer.reviewEmailOptOutAt).toEqual(booked);

    const plain = await book(a.tenantId, { time: "20:00" });
    const { customerId } = await getTenantDb(a.tenantId).reservation.findUniqueOrThrow({ where: { id: plain.reservation.id } });
    const token = signReviewOptOut(reservationLinkSecret(), a.tenantId, customerId);
    expect(await optOutOfReviewEmails(b.tenantId, token, dayAfter)).toBe(false);
    expect((await getTenantDb(a.tenantId).customer.findUniqueOrThrow({ where: { id: customerId } })).reviewEmailOptOutAt).toBeNull();
    expect(await optOutOfReviewEmails(a.tenantId, token, dayAfter)).toBe(true);
    expect(await optOutOfReviewEmails(a.tenantId, token, new Date())).toBe(true);
    expect((await getTenantDb(a.tenantId).customer.findUniqueOrThrow({ where: { id: customerId } })).reviewEmailOptOutAt).toEqual(dayAfter);
  });
});

describe("PLT-08 · barrido oportunista", () => {
  test("PLT-08: como mucho un barrido por minuto por instancia", async () => {
    resetOpportunisticSweep();
    const sender = new FakeSender();
    const at = (iso: string): OutboxDeps => ({ ...deps(sender, new Date(iso)), handlers: {} });
    // Fechas pasadas: no hay nada pendiente que toque, así no toca eventos de otros tests.
    expect(await sweepOutboxOpportunistically(at("2000-01-01T10:00:00Z"))).toBe(true);
    expect(await sweepOutboxOpportunistically(at("2000-01-01T10:00:30Z"))).toBe(false);
    expect(await sweepOutboxOpportunistically(at("2000-01-01T10:01:00Z"))).toBe(true);
    resetOpportunisticSweep();
    // Sin eventos pendientes de estos tests, el barrido normal tampoco falla.
    expect(await processDueOutboxEvents(deps(sender, new Date("2000-01-01T00:00:00Z")))).toMatchObject({ sent: 0 });
  });
});
