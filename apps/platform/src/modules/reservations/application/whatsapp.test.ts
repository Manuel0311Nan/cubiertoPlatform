import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { EmailSender } from "@/modules/notifications/domain/email";
import type { WhatsAppSender, WhatsAppTemplateMessage } from "@/modules/notifications/domain/whatsapp";
import { dispatchOutboxEvent, type OutboxDeps } from "@/modules/notifications/application/outbox";
import { OUTBOX_HANDLERS } from "@/modules/notifications/application/outbox-handlers";
import { WHATSAPP_TEMPLATE_EVENT } from "@/modules/notifications/application/whatsapp";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import { WHATSAPP_MONTHLY_QUOTA, whatsAppReminderEventId } from "../domain/whatsapp";
import { getReservationConfig } from "./config";
import { cancelReservationByToken } from "./cancel";
import { createReservation, type NewReservation } from "./create-reservation";
import { runReservationDailyTasksForTenant } from "./daily";
import { cancelUrl } from "./notices";
import { saveNoticeSettings } from "./review";
import { createShift } from "./settings";
import { countWhatsAppThisMonth, getWhatsAppOffer, recordWhatsAppStatus } from "./whatsapp";

class FakeWhatsApp implements WhatsAppSender {
  sent: { message: WhatsAppTemplateMessage; idempotencyKey: string }[] = [];
  async send(message: WhatsAppTemplateMessage, { idempotencyKey }: { idempotencyKey: string }) {
    this.sent.push({ message, idempotencyKey });
  }
}
const noEmail: EmailSender = { send: async () => undefined };

const tenantIds: string[] = [];
// Jueves 17 de diciembre de 2026, 9:00 en Madrid (cron diario); reservas para el viernes 18.
const booked = new Date("2026-12-10T10:00:00Z");
const cronNow = new Date("2026-12-17T08:00:00Z");
const DATE = "2026-12-18";

function deps(whatsapp: FakeWhatsApp, now: Date): OutboxDeps {
  return { email: noEmail, whatsapp, now: () => now, handlers: OUTBOX_HANDLERS };
}

async function tenant({ whatsappEnabled = true }: { whatsappEnabled?: boolean } = {}) {
  const suffix = uniqueSuffix();
  const created = await getSystemDb().tenant.create({ data: { slug: `wa-${suffix}`, name: `Local ${suffix}` } });
  tenantIds.push(created.id);
  await getSystemDb().tenantModule.create({ data: { tenantId: created.id, module: "RESERVATIONS", status: "ACTIVE" } });
  await getSystemDb().venue.create({ data: { tenantId: created.id, name: `Casa ${suffix}`, email: `local-${suffix}@cubierto.test` } });
  const shift = await createShift(created.id, {
    name: "Todo el día",
    daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    firstSeating: "12:00",
    lastSeating: "22:00",
    slotIntervalMinutes: 30,
    maxCoversPerSlot: 40,
    maxConcurrentCovers: 40,
    validFrom: null,
    validTo: null,
  });
  if (!shift.ok) throw new Error("turno");
  const saved = await saveNoticeSettings(created.id, { reminderEnabled: true, reviewRequestEnabled: false, whatsappEnabled });
  if (!saved.ok) throw new Error("avisos");
  return { tenantId: created.id, slug: created.slug };
}

let phoneCounter = 0;
function booking(overrides: Partial<NewReservation> = {}): NewReservation {
  phoneCounter += 1;
  return {
    date: DATE,
    time: "14:00",
    partySize: 2,
    name: "Ana Ruiz",
    phone: `+3465${String(phoneCounter).padStart(7, "0")}`,
    email: `wa${phoneCounter}@correo.test`,
    comment: null,
    marketingConsent: false,
    source: "WEB",
    ...overrides,
  };
}

async function book(tenantId: string, overrides: Partial<NewReservation> = {}) {
  const result = await createReservation(tenantId, booking(overrides), booked);
  if (!result.ok) throw new Error(`reserva: ${result.code}`);
  await getTenantDb(tenantId).reservation.update({ where: { id: result.reservation.id }, data: { createdAt: booked } });
  return result;
}

const whatsappEvents = (tenantId: string) => getTenantDb(tenantId).outboxEvent.findMany({ where: { type: WHATSAPP_TEMPLATE_EVENT } });

beforeAll(() => requireTestDatabase());
afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.processedWebhook.deleteMany({ where: { id: { startsWith: "n8n:test-" } } });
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

describe("RES-20 · recordatorio por WhatsApp", () => {
  test("RES-20: sin la casilla marcada no se crea ningún whatsapp.template (el email sí)", async () => {
    const { tenantId } = await tenant();
    await book(tenantId);
    const done = await runReservationDailyTasksForTenant(tenantId, cronNow);
    expect(done).toMatchObject({ reminders: 1, whatsappReminders: 0 });
    expect(await whatsappEvents(tenantId)).toHaveLength(0);
  });

  test("RES-20: con la casilla, el cron crea un único mensaje y se manda a n8n con la plantilla y el enlace para cancelar", async () => {
    const { tenantId, slug } = await tenant();
    const r = await book(tenantId, { whatsappOptIn: true });
    const reservation = await getTenantDb(tenantId).reservation.findFirstOrThrow({ where: { id: r.reservation.id } });
    expect(reservation.whatsappOptInAt).not.toBeNull();

    expect(await runReservationDailyTasksForTenant(tenantId, cronNow)).toMatchObject({ reminders: 1, whatsappReminders: 1 });
    // Repetir el cron el mismo día no duplica.
    expect(await runReservationDailyTasksForTenant(tenantId, cronNow)).toMatchObject({ whatsappReminders: 0 });
    const events = await whatsappEvents(tenantId);
    expect(events).toHaveLength(1);
    expect(events[0]!.id).toBe(whatsAppReminderEventId(r.reservation.id));
    // Sin teléfono en el evento: se lee al enviar.
    expect(JSON.stringify(events[0]!.payload)).not.toContain("+34");

    const whatsapp = new FakeWhatsApp();
    expect((await dispatchOutboxEvent(events[0]!.id, deps(whatsapp, cronNow))).status).toBe("SENT");
    expect(whatsapp.sent).toHaveLength(1);
    const { message, idempotencyKey } = whatsapp.sent[0]!;
    expect(idempotencyKey).toBe(events[0]!.id);
    expect(message.template).toBe("reserva_recordatorio");
    expect(message.to).toMatch(/^\+3465/);
    expect(message.params[1]).toBe("viernes, 18 de diciembre");
    expect(message.params.slice(2, 4)).toEqual(["14:00", "2"]);
    expect(message.params[4]).toBe(cancelUrl(slug, tenantId, r.reservation.code));
  });

  test("RES-20: si el local no lo ofrece, la casilla que llegue no se guarda", async () => {
    const { tenantId } = await tenant({ whatsappEnabled: false });
    const r = await book(tenantId, { whatsappOptIn: true });
    const reservation = await getTenantDb(tenantId).reservation.findFirstOrThrow({ where: { id: r.reservation.id } });
    expect(reservation.whatsappOptInAt).toBeNull();
    expect(await runReservationDailyTasksForTenant(tenantId, cronNow)).toMatchObject({ whatsappReminders: 0 });
  });

  test("RES-20: una reserva cancelada tras el cron no recibe el WhatsApp", async () => {
    const { tenantId, slug } = await tenant();
    const r = await book(tenantId, { whatsappOptIn: true });
    await runReservationDailyTasksForTenant(tenantId, cronNow);
    const token = cancelUrl(slug, tenantId, r.reservation.code).split("/cancelar/")[1]!;
    expect((await cancelReservationByToken(tenantId, token, cronNow)).ok).toBe(true);

    const whatsapp = new FakeWhatsApp();
    expect((await dispatchOutboxEvent(whatsAppReminderEventId(r.reservation.id), deps(whatsapp, cronNow))).status).toBe("FAILED");
    expect(whatsapp.sent).toHaveLength(0);
  });

  test("RES-20: con el cupo agotado la casilla no se pinta, el cron no pasa del cupo y el email sale igual", async () => {
    const { tenantId } = await tenant();
    await book(tenantId, { whatsappOptIn: true });
    const config = await getReservationConfig(tenantId);
    expect((await getWhatsAppOffer(tenantId, config, cronNow)).open).toBe(true);

    // 300 mensajes ya este mes.
    await getTenantDb(tenantId).outboxEvent.createMany({
      data: Array.from({ length: WHATSAPP_MONTHLY_QUOTA }, (_, i) => ({
        id: `wa_test_${tenantId}_${i}`,
        tenantId,
        type: WHATSAPP_TEMPLATE_EVENT,
        status: "SENT" as const,
        payload: { kind: "reservation.reminder", reservationId: "x" },
        createdAt: new Date("2026-12-05T10:00:00Z"),
      })),
    });
    const offer = await getWhatsAppOffer(tenantId, config, cronNow);
    expect(offer).toMatchObject({ open: false, used: WHATSAPP_MONTHLY_QUOTA, quota: WHATSAPP_MONTHLY_QUOTA });
    expect(await runReservationDailyTasksForTenant(tenantId, cronNow)).toMatchObject({ reminders: 1, whatsappReminders: 0 });
    // El mes siguiente vuelve a haber cupo.
    expect((await getWhatsAppOffer(tenantId, config, new Date("2027-01-02T10:00:00Z"))).open).toBe(true);
  });

  test("RES-20: el estado que llega dos veces de n8n se procesa una sola vez y queda en el historial", async () => {
    const { tenantId } = await tenant();
    const r = await book(tenantId, { whatsappOptIn: true });
    await runReservationDailyTasksForTenant(tenantId, cronNow);
    const eventId = whatsAppReminderEventId(r.reservation.id);
    const id = `test-${uniqueSuffix()}:delivered`;

    expect(await recordWhatsAppStatus({ id, eventId, status: "delivered" })).toBe("recorded");
    expect(await recordWhatsAppStatus({ id, eventId, status: "delivered" })).toBe("duplicate");
    expect(await recordWhatsAppStatus({ id: `test-${uniqueSuffix()}:failed`, eventId, status: "failed", errorCode: "131026" })).toBe("recorded");
    expect(await recordWhatsAppStatus({ id: `test-${uniqueSuffix()}:read`, eventId: "no-existe", status: "read" })).toBe("unknown_event");

    const history = await getTenantDb(tenantId).reservationEvent.findMany({ where: { reservationId: r.reservation.id, type: { startsWith: "whatsapp_" } }, orderBy: { createdAt: "asc" } });
    expect(history.map((e) => e.type)).toEqual(["whatsapp_delivered", "whatsapp_failed"]);
    expect(history[1]!.data).toEqual({ errorCode: "131026" });
  });

  test("RES-20: aislamiento, el cupo de un local no cuenta los mensajes de otro", async () => {
    const a = await tenant();
    const b = await tenant();
    await book(a.tenantId, { whatsappOptIn: true });
    await runReservationDailyTasksForTenant(a.tenantId, cronNow);
    expect(await countWhatsAppThisMonth(getTenantDb(a.tenantId), "Europe/Madrid", cronNow)).toBe(1);
    expect(await countWhatsAppThisMonth(getTenantDb(b.tenantId), "Europe/Madrid", cronNow)).toBe(0);
  });
});
