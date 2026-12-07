import { describe, expect, test } from "vitest";
import { N8N_SIGNATURE_TOLERANCE_MS, signN8nRequest, verifyN8nRequest } from "@/modules/notifications/domain/whatsapp";
import {
  monthRange,
  needsWhatsAppReminder,
  WHATSAPP_MONTHLY_QUOTA,
  whatsAppOfferOpen,
  whatsAppQuotaLeft,
  whatsAppReminderEventId,
  whatsAppReminderParams,
} from "./whatsapp";

const offer = { whatsappEnabled: true, reminderEnabled: true, channelReady: true, used: 0 };

describe("RES-20 · reglas del recordatorio por WhatsApp", () => {
  test("RES-20: el cupo es de 300 al mes y con el cupo agotado la casilla no se pinta", () => {
    expect(WHATSAPP_MONTHLY_QUOTA).toBe(300);
    expect(whatsAppQuotaLeft(299)).toBe(1);
    expect(whatsAppQuotaLeft(300)).toBe(0);
    expect(whatsAppQuotaLeft(320)).toBe(0);
    expect(whatsAppOfferOpen({ ...offer, used: 299 })).toBe(true);
    expect(whatsAppOfferOpen({ ...offer, used: 300 })).toBe(false);
  });

  test("RES-20: la casilla solo sale con el interruptor, el recordatorio activado y el canal listo", () => {
    expect(whatsAppOfferOpen(offer)).toBe(true);
    expect(whatsAppOfferOpen({ ...offer, whatsappEnabled: false })).toBe(false);
    expect(whatsAppOfferOpen({ ...offer, reminderEnabled: false })).toBe(false);
    expect(whatsAppOfferOpen({ ...offer, channelReady: false })).toBe(false);
  });

  test("RES-20: sin la casilla marcada no hay WhatsApp; con ella, las reglas de RES-05", () => {
    const base = { status: "CONFIRMED" as const, startsAt: new Date("2026-12-18T13:00:00Z"), createdAt: new Date("2026-12-10T10:00:00Z") };
    expect(needsWhatsAppReminder({ ...base, whatsappOptInAt: null })).toBe(false);
    expect(needsWhatsAppReminder({ ...base, whatsappOptInAt: base.createdAt })).toBe(true);
    // Reservada con menos de 24 h: tampoco hay recordatorio por email.
    expect(needsWhatsAppReminder({ ...base, createdAt: new Date("2026-12-18T01:00:00Z"), whatsappOptInAt: base.createdAt })).toBe(false);
    expect(needsWhatsAppReminder({ ...base, status: "CANCELLED_BY_CUSTOMER", whatsappOptInAt: base.createdAt })).toBe(false);
  });

  test("RES-20: una reserva genera como mucho un mensaje (id fijo)", () => {
    expect(whatsAppReminderEventId("abc")).toBe(whatsAppReminderEventId("abc"));
    expect(whatsAppReminderEventId("abc")).not.toBe(whatsAppReminderEventId("abd"));
  });

  test("RES-20: el mes del cupo es el del local, también en diciembre", () => {
    expect(monthRange("2026-12-07")).toEqual({ first: "2026-12-01", next: "2027-01-01" });
    expect(monthRange("2027-02-28")).toEqual({ first: "2027-02-01", next: "2027-03-01" });
  });

  test("RES-20: variables de la plantilla en orden y sin saltos de línea", () => {
    expect(
      whatsAppReminderParams({ venueName: "Casa\nBrezo  & Co", dayLabel: "viernes, 18 de diciembre", time: "14:00", partySize: 4, cancelUrl: "https://app.cubierto.site/r/x/cancelar/t" }),
    ).toEqual(["Casa Brezo & Co", "viernes, 18 de diciembre", "14:00", "4", "https://app.cubierto.site/r/x/cancelar/t"]);
  });
});

describe("RES-20 · firma entre la plataforma y n8n", () => {
  const secret = "secreto-de-prueba";
  const now = new Date("2026-12-17T08:00:00Z");
  const ts = String(now.getTime() / 1000);
  const body = '{"id":"wamid.1:delivered"}';

  test("RES-20: acepta la firma buena y rechaza cuerpo cambiado, otro secreto o sin cabeceras", () => {
    const signature = signN8nRequest(secret, ts, body);
    expect(verifyN8nRequest(secret, ts, signature, body, now)).toBe(true);
    expect(verifyN8nRequest(secret, ts, signature, body.replace("delivered", "read"), now)).toBe(false);
    expect(verifyN8nRequest("otro", ts, signature, body, now)).toBe(false);
    expect(verifyN8nRequest(secret, null, signature, body, now)).toBe(false);
    expect(verifyN8nRequest(secret, ts, null, body, now)).toBe(false);
  });

  test("RES-20: una petición firmada hace más de 5 minutos no vale (no se puede repetir)", () => {
    const signature = signN8nRequest(secret, ts, body);
    const later = new Date(now.getTime() + N8N_SIGNATURE_TOLERANCE_MS + 1000);
    expect(verifyN8nRequest(secret, ts, signature, body, later)).toBe(false);
  });
});
