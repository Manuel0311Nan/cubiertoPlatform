import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { signN8nRequest } from "@/modules/notifications/domain/whatsapp";

const SECRET = "n8n_test_only_for_vitest";

vi.mock("@/observability/report", () => ({ reportProblem: vi.fn(), reportException: vi.fn() }));

beforeAll(() => vi.stubEnv("N8N_WEBHOOK_SECRET", SECRET));
afterAll(() => vi.unstubAllEnvs());

function signedRequest(body: string, { secret = SECRET, at = new Date() }: { secret?: string; at?: Date } = {}) {
  const timestamp = String(Math.floor(at.getTime() / 1000));
  return new Request("http://app.localhost:3000/api/webhooks/n8n", {
    method: "POST",
    headers: { "content-type": "application/json", "x-cubierto-timestamp": timestamp, "x-cubierto-signature": signN8nRequest(secret, timestamp, body) },
    body,
  });
}

describe("RES-20 · ruta del webhook de n8n", () => {
  const body = JSON.stringify({ type: "whatsapp.status", id: "wamid.test:delivered", eventId: "no-existe", status: "delivered" });

  test("RES-20: firma inválida, sin firma o antigua → 400 y aviso a Sentry", async () => {
    const { POST } = await import("./route");
    const { reportProblem } = await import("@/observability/report");
    expect((await POST(signedRequest(body, { secret: "otro" }))).status).toBe(400);
    expect(reportProblem).toHaveBeenCalled();
    expect((await POST(new Request("http://app.localhost:3000/api/webhooks/n8n", { method: "POST", body }))).status).toBe(400);
    expect((await POST(signedRequest(body, { at: new Date(Date.now() - 10 * 60_000) }))).status).toBe(400);
  });

  test("RES-20: cuerpo firmado pero con otro formato → 400", async () => {
    const { POST } = await import("./route");
    const bad = JSON.stringify({ type: "whatsapp.status", id: "x", eventId: "y", status: "perdido" });
    expect((await POST(signedRequest(bad))).status).toBe(400);
  });

  test("RES-20: un estado de un mensaje que no es nuestro → 200 sin efectos", async () => {
    const { POST } = await import("./route");
    const response = await POST(signedRequest(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, status: "unknown_event" });
  });
});
