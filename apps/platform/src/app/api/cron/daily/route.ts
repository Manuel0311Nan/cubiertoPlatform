import { processDueAiJobs } from "@/modules/ai/application/jobs";
import { runModuleChangeTasks } from "@/modules/billing/application/changes";
import { runBillingDailyTasks } from "@/modules/billing/application/daily";
import { defaultBillingDeps, isBillingEnabled } from "@/modules/billing/application/deps";
import { drainDueOutboxEvents } from "@/modules/notifications/application/outbox";
import { runPrivacyDailyTasks } from "@/modules/privacy/application/canceled-tenants";
import { runReservationDailyTasks } from "@/modules/reservations/application/daily";
import { reportException } from "@/observability/report";

export const dynamic = "force-dynamic";
// Recorre todos los locales y vacía el outbox: hasta 5 minutos.
export const maxDuration = 300;

/**
 * PLT-08, punto 3: la única ruta de lo diario, programada en vercel.json a las 8:00 UTC y protegida
 * con `Authorization: Bearer <CRON_SECRET>` (Vercel Cron lo manda solo). En orden:
 * 1. RES-05 y RES-19: crea los recordatorios de mañana y los emails de reseña de ayer.
 * 2. BILL-09: pasa a SUSPENDED los módulos con 14 días de impago y avisa a Manuel.
 *    BILL-06: quita en Stripe las bajas de módulos que vencen en las próximas 48 h y pasa a
 *    CANCELED los módulos cuya baja ya ha llegado a su fecha (solo con Stripe configurado).
 * 3. Barre el outbox: envía lo que acaba de crear y, como red de seguridad, lo que se quedó pendiente.
 * 4. AI-05 (MENU-07): red de seguridad de los trabajos de IA que quedaron a medias o pendientes de
 *    reintento. Lo normal es que terminen solos con `after()` o al abrir la pantalla de progreso.
 * 5. PLT-10: anonimiza los comensales de los locales con 90 días de baja.
 * Cada tarea va aparte: si una falla, las demás siguen. Repetirla el mismo día no duplica avisos.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const now = new Date();
  const result: Record<string, unknown> = {};

  try {
    result.reservations = await runReservationDailyTasks(now, (tenantId, error) =>
      reportException(error, { tenantId, tags: { area: "cron.daily.reservations" } }),
    );
  } catch (error) {
    reportException(error, { tags: { area: "cron.daily.reservations" } });
    result.reservations = { error: true };
  }

  try {
    result.billing = await runBillingDailyTasks(now);
  } catch (error) {
    reportException(error, { tags: { area: "cron.daily.billing" } });
    result.billing = { error: true };
  }

  if (isBillingEnabled()) {
    try {
      const deps = await defaultBillingDeps();
      result.moduleChanges = await runModuleChangeTasks({ ...deps, now: () => now });
    } catch (error) {
      reportException(error, { tags: { area: "cron.daily.module-changes" } });
      result.moduleChanges = { error: true };
    }
  }

  try {
    result.outbox = await drainDueOutboxEvents();
  } catch (error) {
    reportException(error, { tags: { area: "cron.daily.outbox" } });
    result.outbox = { error: true };
  }

  try {
    result.aiJobs = await processDueAiJobs(undefined, 20);
  } catch (error) {
    reportException(error, { tags: { area: "cron.daily.ai-jobs" } });
    result.aiJobs = { error: true };
  }

  try {
    result.privacy = await runPrivacyDailyTasks(now, (tenantId, error) => reportException(error, { tenantId, tags: { area: "cron.daily.privacy" } }));
  } catch (error) {
    reportException(error, { tags: { area: "cron.daily.privacy" } });
    result.privacy = { error: true };
  }

  return Response.json(result);
}
