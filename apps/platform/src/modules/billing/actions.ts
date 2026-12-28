"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSuperadmin } from "@/modules/identity/session";
import { dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import { requireOwner } from "@/modules/tenancy/panel";
import { MODULE_KEYS } from "@/modules/tenancy/domain/modules";
import { reportException } from "@/observability/report";
import { setModuleOverride } from "./application/admin";
import { addModule, cancelPlan, resumePlan, scheduleRemoval, undoRemoval, type ChangeResult } from "./application/changes";
import { openCustomerPortal, payPendingCheckout, startCheckout } from "./application/checkout";
import { defaultBillingDeps } from "./application/deps";
import { addSiteForFree, startSiteSetup } from "./application/site-setup";
import { parseSetupChoice, SETUP_MODES } from "./domain/setup-price";

/**
 * Server Actions de cobros. Finas: validan con Zod y llaman a `application/`.
 * El local del panel sale de la sesión (CLAUDE.md §6.2); el del superadmin, del formulario,
 * porque el superadmin puede actuar sobre cualquier local (PLT-09).
 */

const PLAN_PATH = "/panel/ajustes/plan";

/** BILL-03: "Pagar y activar el plan" en el panel. Solo el OWNER. */
export async function payPendingCheckoutAction(): Promise<void> {
  const panel = await requireOwner();
  const tenantId = panel.membership.tenantId;
  const result = await payPendingCheckout(tenantId, panel.user.id, await defaultBillingDeps());
  if (!result.ok) redirect(`${PLAN_PATH}?pago=error`);
  redirect(result.url);
}

/** BILL-07: "Gestionar pago y facturas" abre el portal de Stripe con una sesión de un solo uso. */
export async function openCustomerPortalAction(): Promise<void> {
  const panel = await requireOwner();
  const tenantId = panel.membership.tenantId;
  let url: string | null = null;
  try {
    url = (await openCustomerPortal(tenantId, await defaultBillingDeps()))?.url ?? null;
  } catch (error) {
    reportException(error, { tenantId, tags: { billing: "portal" } });
  }
  redirect(url ?? `${PLAN_PATH}?portal=error`);
}

const moduleSchema = z.enum(MODULE_KEYS);

/** Vuelta a Plan y factura con el resultado del cambio (BILL-04 a BILL-06). */
function afterChange(result: ChangeResult): never {
  if (!result.ok) redirect(`${PLAN_PATH}?error=${result.code}`);
  if (result.kind === "CHECKOUT") redirect(result.url);
  redirect(`${PLAN_PATH}?hecho=${result.kind}`);
}

async function moduleChange(
  formData: FormData,
  run: (input: { tenantId: string; module: z.infer<typeof moduleSchema>; actorUserId: string }) => Promise<ChangeResult>,
): Promise<never> {
  const panel = await requireOwner();
  const parsed = moduleSchema.safeParse(formData.get("module"));
  if (!parsed.success) redirect(PLAN_PATH);
  afterChange(await run({ tenantId: panel.membership.tenantId, module: parsed.data, actorUserId: panel.user.id }));
}

/** BILL-04: "Añadir" un módulo, tras confirmar el importe. Solo el OWNER. */
export async function addModuleAction(formData: FormData): Promise<void> {
  const deps = await defaultBillingDeps();
  await moduleChange(formData, (input) => addModule(input, deps));
}

/** BILL-06: "Quitar" un módulo al final del periodo, tras confirmar. */
export async function removeModuleAction(formData: FormData): Promise<void> {
  const deps = await defaultBillingDeps();
  await moduleChange(formData, (input) => scheduleRemoval(input, deps));
}

/** BILL-06: deshacer la baja de un módulo. */
export async function undoRemovalAction(formData: FormData): Promise<void> {
  const deps = await defaultBillingDeps();
  await moduleChange(formData, (input) => undoRemoval(input, deps));
}

/** BILL-06: darse de baja de todo al final del periodo. */
export async function cancelPlanAction(): Promise<void> {
  const panel = await requireOwner();
  afterChange(await cancelPlan({ tenantId: panel.membership.tenantId, actorUserId: panel.user.id }, await defaultBillingDeps()));
}

/** BILL-06: deshacer la baja de todo. */
export async function resumePlanAction(): Promise<void> {
  const panel = await requireOwner();
  afterChange(await resumePlan({ tenantId: panel.membership.tenantId, actorUserId: panel.user.id }, await defaultBillingDeps()));
}

const tenantIdSchema = z.string().trim().min(1).max(64);

/** BILL-11: alta normal, rebajada o gratis. */
const setupChoiceFields = { setup: z.enum(SETUP_MODES).optional(), setupEuros: z.string().max(10).optional() };

const adminCheckoutSchema = z.object({
  tenantId: tenantIdSchema,
  modules: z.array(z.enum(MODULE_KEYS)),
  pilot: z.literal("on").optional(),
  ...setupChoiceFields,
});

function adminPath(tenantId: string, params: string): string {
  return `/admin/locales/${encodeURIComponent(tenantId)}?${params}`;
}

/** BILL-03 (superadmin): prepara el enlace de pago del alta con lo que contrata el local. */
export async function adminStartCheckoutAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  const parsed = adminCheckoutSchema.safeParse({
    tenantId: formData.get("tenantId"),
    modules: formData.getAll("modules"),
    pilot: formData.get("pilot") ?? undefined,
    setup: formData.get("setup") ?? undefined,
    setupEuros: formData.get("setupEuros") ?? undefined,
  });
  if (!parsed.success) redirect("/admin");
  const { tenantId, modules, pilot } = parsed.data;
  const setup = parseSetupChoice(parsed.data.setup, parsed.data.setupEuros);
  if (!setup.ok) redirect(adminPath(tenantId, "error=SETUP_INVALID"));
  const result = await startCheckout(
    { tenantId, request: { modules, pilot: pilot === "on", setupCents: setup.cents }, actorUserId: session.user.id },
    await defaultBillingDeps(),
  );
  redirect(adminPath(tenantId, result.ok ? "pago=listo" : `error=${result.code}`));
}

/** BILL-03 (superadmin): "Generar otro enlace" con lo mismo que se eligió, si el anterior caducó. */
export async function adminRenewCheckoutAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  const parsed = tenantIdSchema.safeParse(formData.get("tenantId"));
  if (!parsed.success) redirect("/admin");
  const result = await payPendingCheckout(parsed.data, session.user.id, await defaultBillingDeps());
  redirect(adminPath(parsed.data, result.ok ? "pago=listo" : `error=${result.code}`));
}

const siteSetupSchema = z.object({ tenantId: tenantIdSchema, email: z.literal("on").optional(), ...setupChoiceFields });

/** BILL-04 (superadmin): enlace de pago del alta de la web para un local que ya paga otros módulos. */
export async function adminStartSiteSetupAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  const parsed = siteSetupSchema.safeParse({
    tenantId: formData.get("tenantId"),
    email: formData.get("email") ?? undefined,
    setup: formData.get("setup") ?? undefined,
    setupEuros: formData.get("setupEuros") ?? undefined,
  });
  if (!parsed.success) redirect("/admin");
  const { tenantId, email } = parsed.data;
  const setup = parseSetupChoice(parsed.data.setup, parsed.data.setupEuros);
  if (!setup.ok) redirect(adminPath(tenantId, "error=SETUP_INVALID"));
  const result = await startSiteSetup(
    { tenantId, actorUserId: session.user.id, sendEmail: email === "on", setupCents: setup.cents },
    await defaultBillingDeps(),
  );
  if (!result.ok) redirect(adminPath(tenantId, `error=${result.code}`));
  const { emailEventId } = result;
  // El email sale después de responder (PLT-08); si falla, lo recoge el barrido.
  if (emailEventId) after(() => dispatchOutboxEvent(emailEventId));
  redirect(adminPath(tenantId, `pago=${emailEventId ? "web-enviado" : "web"}`));
}

/** BILL-11 (superadmin): añade la web sin cobrar el alta, con el local ya de acuerdo en la cuota nueva. */
export async function adminAddSiteForFreeAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  const parsed = tenantIdSchema.safeParse(formData.get("tenantId"));
  if (!parsed.success) redirect("/admin");
  const tenantId = parsed.data;
  if (formData.get("agreed") !== "on") redirect(adminPath(tenantId, "error=SITE_FREE_CONFIRM"));
  const result = await addSiteForFree({ tenantId, actorUserId: session.user.id }, await defaultBillingDeps());
  if (!result.ok) redirect(adminPath(tenantId, `error=${result.code}`));
  after(() => dispatchOutboxEvent(result.emailEventId));
  redirect(adminPath(tenantId, "pago=web-gratis"));
}

const overrideSchema = z.object({
  tenantId: tenantIdSchema,
  module: z.enum(MODULE_KEYS),
  action: z.enum(["SUSPEND", "ACTIVATE", "RELEASE"]),
  reason: z.string().trim().max(200).optional(),
});

/** PLT-09: suspender o activar un módulo a mano con motivo, o devolverlo al estado del pago. */
export async function adminModuleOverrideAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  const parsed = overrideSchema.safeParse({
    tenantId: formData.get("tenantId"),
    module: formData.get("module"),
    action: formData.get("action"),
    reason: formData.get("reason") ?? undefined,
  });
  if (!parsed.success) redirect("/admin");
  const { tenantId, module, action, reason } = parsed.data;
  const result = await setModuleOverride({ tenantId, module, action, reason: reason ?? null, actorUserId: session.user.id });
  redirect(adminPath(tenantId, result.ok ? "modulo=ok" : `modulo=${result.code}&m=${module}`));
}
