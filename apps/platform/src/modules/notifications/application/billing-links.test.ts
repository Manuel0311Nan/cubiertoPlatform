import { disconnectDb, getSystemDb } from "@cubierto/db";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTenant } from "@/modules/tenancy/application/create-tenant";
import { createTenantSchema } from "@/modules/tenancy/domain/create-tenant";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { EmailMessage, EmailSender } from "../domain/email";
import { attachPaymentLinkToInvitation } from "./billing-links";
import { defaultOutboxDeps, dispatchOutboxEvent } from "./outbox";

class MemorySender implements EmailSender {
  sent: EmailMessage[] = [];
  async send(message: EmailMessage) {
    this.sent.push(message);
  }
}

const tenantIds: string[] = [];
let actorId = "";

beforeAll(async () => {
  requireTestDatabase();
  actorId = (await getSystemDb().user.create({ data: { email: `admin-link-${uniqueSuffix()}@cubierto.test`, isSuperadmin: true } })).id;
});

afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.auditLog.deleteMany({ where });
  await db.outboxEvent.deleteMany({ where });
  await db.invitation.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await db.user.delete({ where: { id: actorId } });
  await disconnectDb();
});

describe("BILL-03 · enlace de pago en la invitación", () => {
  test("BILL-03: el enlace de pago sale en el email de invitación y se borra del evento al enviarse", async () => {
    const suffix = uniqueSuffix();
    const input = createTenantSchema.parse({
      name: `Bar ${suffix}`,
      slug: `bar-link-${suffix}`,
      ownerEmail: `duena-${suffix}@cubierto.test`,
      modules: ["MENU"],
      reason: "",
      billing: "stripe",
    });
    const result = await createTenant(input, actorId);
    if (!result.ok) throw new Error("No se creó");
    tenantIds.push(result.tenantId);

    const paymentUrl = `https://checkout.stripe.test/cs_${suffix}`;
    expect(await attachPaymentLinkToInvitation(result.invitationEventId, { url: paymentUrl, expiresAt: new Date(Date.now() + 86_400_000) })).toBe(true);

    const sender = new MemorySender();
    await dispatchOutboxEvent(result.invitationEventId, { ...defaultOutboxDeps(), email: sender });
    expect(sender.sent[0]?.text).toContain(paymentUrl);
    const event = await getSystemDb().outboxEvent.findUniqueOrThrow({ where: { id: result.invitationEventId } });
    expect(JSON.stringify(event.payload)).not.toContain(paymentUrl);

    // Ya enviado: no se puede añadir otro enlace.
    expect(await attachPaymentLinkToInvitation(result.invitationEventId, { url: paymentUrl, expiresAt: new Date() })).toBe(false);
  });
});
