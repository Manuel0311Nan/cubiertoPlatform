import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { disconnectDb, getSystemDb } from "../src/client.ts";
import { claimWebhookEvent, getTenantDb } from "../src/tenant.ts";
import { createTestTenant, deleteTestTenants, requireTestDatabase, type TestTenant } from "./helpers.ts";

let a: TestTenant;
const ids: string[] = [];

beforeAll(async () => {
  requireTestDatabase();
  a = await createTestTenant("wh");
});

afterAll(async () => {
  await getSystemDb().processedWebhook.deleteMany({ where: { id: { in: ids } } });
  await deleteTestTenants([a?.tenantId].filter(Boolean));
  await disconnectDb();
});

describe("BILL-08 · registro del webhook en la transacción del local", () => {
  test("BILL-08: el mismo event.id solo se registra una vez", async () => {
    const id = `evt_test_${randomUUID()}`;
    ids.push(id);
    const db = getTenantDb(a.tenantId);
    expect(await db.$tenantTransaction((tx) => claimWebhookEvent(tx, id, "stripe"))).toBe(true);
    expect(await db.$tenantTransaction((tx) => claimWebhookEvent(tx, id, "stripe"))).toBe(false);
  });

  test("BILL-08: si la transacción falla, el evento no queda registrado y se puede reintentar", async () => {
    const id = `evt_test_${randomUUID()}`;
    ids.push(id);
    const db = getTenantDb(a.tenantId);
    await expect(
      db.$tenantTransaction(async (tx) => {
        await claimWebhookEvent(tx, id, "stripe");
        throw new Error("fallo a mitad");
      }),
    ).rejects.toThrow("fallo a mitad");
    expect(await getSystemDb().processedWebhook.findUnique({ where: { id } })).toBeNull();
    expect(await db.$tenantTransaction((tx) => claimWebhookEvent(tx, id, "stripe"))).toBe(true);
  });
});
