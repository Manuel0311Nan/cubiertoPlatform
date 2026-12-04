import { getTenantDb } from "@cubierto/db";
import { RATE_LIMITS, windowStart, type RateLimitBucket } from "../domain/booking";
import { hashClientKey } from "../domain/codes";

/**
 * RES-14: límite de peticiones públicas por IP y local, con ventanas fijas guardadas en
 * `RateLimitHit` (las funciones de Vercel no comparten memoria). Se cuenta con un INSERT … ON
 * CONFLICT atómico; las ventanas de hace más de un día se borran al pasar.
 */

function secret(): string {
  const value = process.env.RATE_LIMIT_SECRET ?? process.env.BETTER_AUTH_SECRET;
  if (!value) throw new Error("Falta BETTER_AUTH_SECRET (o RATE_LIMIT_SECRET) para el límite de peticiones");
  return value;
}

export async function hitRateLimit(tenantId: string, bucket: RateLimitBucket, clientIp: string | null, now = new Date()): Promise<{ allowed: boolean }> {
  // Sin IP (no debería pasar en Vercel) se cuenta todo junto: mejor limitar de más que nada.
  const keyHash = hashClientKey(clientIp ?? "unknown", secret());
  const { limit, windowSeconds } = RATE_LIMITS[bucket];
  const start = windowStart(now, windowSeconds);
  const db = getTenantDb(tenantId);
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitHit" ("tenantId", "bucket", "keyHash", "windowStart", "count")
    VALUES (${tenantId}, ${bucket}, ${keyHash}, ${start}, 1)
    ON CONFLICT ("tenantId", "bucket", "keyHash", "windowStart") DO UPDATE SET "count" = "RateLimitHit"."count" + 1
    RETURNING "count"`;
  if (Math.random() < 0.05) {
    await db.rateLimitHit.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 86_400_000) } } });
  }
  return { allowed: (rows[0]?.count ?? 0) <= limit };
}
