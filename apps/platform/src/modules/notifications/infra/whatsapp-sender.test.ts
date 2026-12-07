import { afterEach, describe, expect, test, vi } from "vitest";
import { verifyN8nRequest, WhatsAppDeliveryError } from "../domain/whatsapp";
import { N8nWhatsAppSender } from "./whatsapp-sender";

const message = { to: "+34612345678", template: "reserva_recordatorio", language: "es" as const, params: ["Casa Brezo", "viernes, 18 de diciembre", "14:00", "2", "https://x"] };
const now = new Date("2026-12-17T08:00:00Z");

afterEach(() => vi.unstubAllGlobals());

describe("RES-20 · envío a n8n", () => {
  test("RES-20: manda la plantilla firmada con el id del evento como clave de idempotencia", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await new N8nWhatsAppSender("https://n8n.test/webhook/whatsapp", "secreto", () => now).send(message, { idempotencyKey: "wa_reminder_r1" });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://n8n.test/webhook/whatsapp");
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    expect(headers["Idempotency-Key"]).toBe("wa_reminder_r1");
    expect(verifyN8nRequest("secreto", headers["x-cubierto-timestamp"]!, headers["x-cubierto-signature"]!, body, now)).toBe(true);
    expect(JSON.parse(body)).toEqual({ type: "whatsapp.template", idempotencyKey: "wa_reminder_r1", ...message });
  });

  test("RES-20: n8n caído (5xx o red) se reintenta; un 4xx no", async () => {
    const sender = new N8nWhatsAppSender("https://n8n.test/webhook/whatsapp", "secreto", () => now);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await expect(sender.send(message, { idempotencyKey: "k" })).rejects.toMatchObject({ retryable: true });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
    await expect(sender.send(message, { idempotencyKey: "k" })).rejects.toMatchObject({ retryable: false });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    await expect(sender.send(message, { idempotencyKey: "k" })).rejects.toBeInstanceOf(WhatsAppDeliveryError);
  });
});
