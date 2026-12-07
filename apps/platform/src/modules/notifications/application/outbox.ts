import { getSystemDb, Prisma, type OutboxEvent } from "@cubierto/db";
import { reportProblem } from "@/observability/report";
import type { EmailSender } from "../domain/email";
import type { WhatsAppSender } from "../domain/whatsapp";
import { CLAIM_LEASE_MS, decideAfterFailure } from "../domain/retry";
import { getEmailSender } from "../infra/email-sender";
import { NonRetryableError, payloadOf, type OutboxHandler } from "./outbox-handler";
import { OUTBOX_HANDLERS } from "./outbox-handlers";

/**
 * Outbox (CLAUDE.md §6.5, PLT-08). Los efectos externos se guardan como OutboxEvent en la misma
 * transacción que el cambio de datos y se envían fuera de ella: al momento (`dispatchOutboxEvent`,
 * justo después del commit) o en un barrido (`processDueOutboxEvents`), que también hace los
 * reintentos. Cuándo se barre sin cron cada minuto: PLT-08, "Envíos sin cron cada minuto".
 *
 * El enlace de entrada (PLT-02) no pasa por aquí: se envía directo (notifications/application/magic-link.ts).
 * Los tipos de evento y cómo se entrega cada uno: `outbox-handlers.ts`.
 *
 * Usa systemDb: el barrido recorre los eventos de todos los locales y los de plataforma (tenantId null).
 */

export { NonRetryableError, payloadOf, requireString } from "./outbox-handler";
export type { JsonObject, OutboxHandler, OutboxHandlerContext } from "./outbox-handler";

export interface OutboxDeps {
  email: EmailSender;
  /** RES-20: emisor de WhatsApp. Sin indicar, el del entorno (n8n, o la consola fuera de producción). */
  whatsapp?: WhatsAppSender | null;
  now: () => Date;
  handlers: Readonly<Record<string, OutboxHandler>>;
}

export function defaultOutboxDeps(): OutboxDeps {
  return { email: getEmailSender(), now: () => new Date(), handlers: OUTBOX_HANDLERS };
}

function handlerFor(event: OutboxEvent, deps: OutboxDeps): OutboxHandler {
  const handler = deps.handlers[event.type];
  if (!handler) throw new NonRetryableError(`Tipo de evento sin canal: ${event.type}`);
  return handler;
}

function redactedPayload(event: OutboxEvent, deps: OutboxDeps): Prisma.InputJsonValue {
  const payload = payloadOf(event);
  return deps.handlers[event.type]?.redact?.(payload) ?? (payload as Prisma.InputJsonValue);
}

/** Envía un evento ya reservado por este proceso y deja su estado según el resultado. */
async function dispatchClaimed(event: OutboxEvent, deps: OutboxDeps): Promise<"SENT" | "PENDING" | "FAILED"> {
  const db = getSystemDb();
  const attempts = event.attempts + 1;
  try {
    await handlerFor(event, deps).deliver(payloadOf(event), { eventId: event.id, tenantId: event.tenantId, email: deps.email, whatsapp: deps.whatsapp, now: deps.now });
    await db.outboxEvent.update({
      where: { id: event.id },
      data: { status: "SENT", attempts, sentAt: deps.now(), lastError: null, payload: redactedPayload(event, deps) },
    });
    return "SENT";
  } catch (error) {
    const lastError = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    const decision = error instanceof NonRetryableError ? { status: "FAILED" as const } : decideAfterFailure(attempts, deps.now());
    if (decision.status === "FAILED") {
      await db.outboxEvent.update({
        where: { id: event.id },
        data: { status: "FAILED", attempts, lastError, payload: redactedPayload(event, deps) },
      });
      // PLT-08: alerta al superadmin por Sentry, con el local y el tipo de evento.
      reportProblem(`Outbox: el evento ${event.type} no se ha podido enviar tras ${attempts} intentos`, {
        tenantId: event.tenantId,
        tags: { outboxEvent: event.type, outboxEventId: event.id },
      });
      console.error(`[outbox] Evento ${event.id}: ${lastError}`);
      return "FAILED";
    }
    await db.outboxEvent.update({
      where: { id: event.id },
      data: { attempts, lastError, nextAttemptAt: decision.nextAttemptAt },
    });
    return "PENDING";
  }
}

/** Reserva el evento para este proceso si sigue pendiente y le toca; null si otro lo tiene. */
async function claim(event: OutboxEvent, now: Date): Promise<OutboxEvent | null> {
  const lease = new Date(now.getTime() + CLAIM_LEASE_MS);
  const claimed = await getSystemDb().outboxEvent.updateMany({
    where: { id: event.id, status: "PENDING", nextAttemptAt: event.nextAttemptAt },
    data: { nextAttemptAt: lease },
  });
  return claimed.count === 1 ? { ...event, nextAttemptAt: lease } : null;
}

/**
 * Envía ahora un evento recién guardado (llamar después del commit, p. ej. desde `after()` de
 * Next). Si falla, queda PENDING para el siguiente barrido: no lanza.
 */
export async function dispatchOutboxEvent(id: string, deps: OutboxDeps = defaultOutboxDeps()) {
  const event = await getSystemDb().outboxEvent.findUnique({ where: { id } });
  if (!event || event.status !== "PENDING") return { id, status: event?.status ?? null, skipped: true };
  const claimed = await claim(event, deps.now());
  if (!claimed) return { id, status: event.status, skipped: true };
  return { id, status: await dispatchClaimed(claimed, deps), skipped: false };
}

/** PLT-08: barrido de lo pendiente que ya toca. Reserva cada evento antes de enviarlo para no duplicar. */
export async function processDueOutboxEvents(deps: OutboxDeps = defaultOutboxDeps(), limit = 20) {
  const db = getSystemDb();
  const now = deps.now();
  const due = await db.outboxEvent.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
  });

  const result = { sent: 0, retrying: 0, failed: 0, skipped: 0 };
  for (const event of due) {
    const claimed = await claim(event, now);
    if (!claimed) {
      result.skipped += 1;
      continue;
    }
    const status = await dispatchClaimed(claimed, deps);
    if (status === "SENT") result.sent += 1;
    else if (status === "FAILED") result.failed += 1;
    else result.retrying += 1;
  }
  return result;
}

/** PLT-08, barrido oportunista: como mucho uno por minuto por instancia, y corto. */
export const OPPORTUNISTIC_SWEEP_INTERVAL_MS = 60_000;
export const OPPORTUNISTIC_SWEEP_LIMIT = 5;
let lastOpportunisticSweep = 0;

/**
 * PLT-08, "Envíos sin cron cada minuto", punto 2: las peticiones que ya tienen la base de datos
 * despierta (el panel y la página pública de reservas) lanzan con `after()` un barrido corto para
 * los reintentos de 1, 5 y 15 minutos. Nunca lanza: un fallo aquí no puede romper la página.
 */
export async function sweepOutboxOpportunistically(deps?: OutboxDeps): Promise<boolean> {
  const now = (deps?.now ?? (() => new Date()))().getTime();
  if (now - lastOpportunisticSweep < OPPORTUNISTIC_SWEEP_INTERVAL_MS) return false;
  lastOpportunisticSweep = now;
  try {
    await processDueOutboxEvents(deps ?? defaultOutboxDeps(), OPPORTUNISTIC_SWEEP_LIMIT);
  } catch (error) {
    reportProblem(`Outbox: el barrido oportunista ha fallado (${error instanceof Error ? error.name : "error"})`, { tags: { area: "outbox.sweep" } });
  }
  return true;
}

/** Solo para tests: vuelve a permitir un barrido oportunista al momento. */
export function resetOpportunisticSweep(): void {
  lastOpportunisticSweep = 0;
}

/**
 * PLT-08, punto 3: barrido del cron diario como red de seguridad. Repite tandas hasta que no queda
 * nada que toque o se acaba el tiempo.
 */
export async function drainDueOutboxEvents(deps: OutboxDeps = defaultOutboxDeps(), budgetMs = 240_000) {
  const started = Date.now();
  const total = { sent: 0, retrying: 0, failed: 0, skipped: 0 };
  while (Date.now() - started < budgetMs) {
    const batch = await processDueOutboxEvents(deps, 50);
    total.sent += batch.sent;
    total.retrying += batch.retrying;
    total.failed += batch.failed;
    total.skipped += batch.skipped;
    if (batch.sent + batch.retrying + batch.failed + batch.skipped < 50) break;
  }
  return total;
}
