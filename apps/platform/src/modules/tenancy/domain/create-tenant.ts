import { z } from "zod";
import { signInEmailSchema } from "@/modules/identity/domain/sign-in";
import { slugSchema } from "./slug";

import { buildCheckoutPlan } from "@/modules/billing/domain/plan";
import { parseSetupChoice, SETUP_MODES } from "@/modules/billing/domain/setup-price";
import { isValidSpanishTaxId, normalizeTaxId } from "@/modules/billing/domain/tax-id";
import { MODULE_KEYS } from "./modules";

export { MODULE_KEYS, type ModuleKeyValue } from "./modules";

export const TENANT_NAME_MAX_LENGTH = 80;
export const ACTIVATION_REASON_MAX_LENGTH = 200;

export type CreateTenantField = "name" | "slug" | "ownerEmail" | "modules" | "reason" | "billing" | "billingTaxId" | "setup";

/**
 * BILL-03: cómo se activan los módulos. `free` = sin pago, con motivo (cortesía, PLT-09);
 * `stripe` = enlace de pago en la invitación; `pilot` = pack del piloto (149 € y cupón, BILL-11).
 */
export const BILLING_MODES = ["free", "stripe", "pilot"] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : null));

/**
 * PLT-01: alta de un local por el superadmin. Los módulos iniciales se activan sin pago hasta que
 * llegue el cobro con Stripe (BILL-03), así que llevan motivo obligatorio, como cualquier
 * activación manual (00-plataforma §6, PLT-09).
 */
export const createTenantSchema = z
  .object({
    name: z.string().trim().min(2).max(TENANT_NAME_MAX_LENGTH),
    slug: z.string().trim().toLowerCase().pipe(slugSchema),
    ownerEmail: signInEmailSchema,
    modules: z.array(z.enum(MODULE_KEYS)).transform((modules) => MODULE_KEYS.filter((key) => modules.includes(key))),
    reason: z
      .string()
      .trim()
      .max(ACTIVATION_REASON_MAX_LENGTH)
      .transform((value) => (value === "" ? null : value)),
    billing: z.enum(BILLING_MODES).default("free"),
    /** BILL-11: alta normal, rebajada (euros con IVA) o gratis. Solo cuenta con pago y si lleva la web. */
    setup: z.enum(SETUP_MODES).default("full"),
    setupEuros: optionalText(10),
    billingName: optionalText(TENANT_NAME_MAX_LENGTH * 2),
    billingTaxId: optionalText(20).transform((value) => (value ? normalizeTaxId(value) : null)),
  })
  .superRefine((value, ctx) => {
    if (value.billing === "free") {
      if (value.modules.length > 0 && (value.reason === null || value.reason.length < 3)) {
        ctx.addIssue({ code: "custom", path: ["reason"], message: "REASON_REQUIRED" });
      }
      return;
    }
    // Con pago: los módulos se activan al pagar (BILL-03), sin motivo.
    if (value.modules.length === 0) ctx.addIssue({ code: "custom", path: ["modules"], message: "MODULES_REQUIRED" });
    if (value.billing === "pilot" && value.modules.length !== MODULE_KEYS.length) {
      ctx.addIssue({ code: "custom", path: ["billing"], message: "PILOT_NEEDS_PACK" });
    }
    const setup = parseSetupChoice(value.setup, value.setupEuros);
    const plan = setup.ok
      ? buildCheckoutPlan({ modules: value.modules, pilot: value.billing === "pilot", setupCents: setup.cents })
      : ({ ok: false, code: "SETUP_INVALID" } as const);
    if (!plan.ok && plan.code !== "MODULES_REQUIRED" && plan.code !== "PILOT_NEEDS_PACK") {
      ctx.addIssue({ code: "custom", path: ["setup"], message: plan.code });
    }
    if (value.billingTaxId && !isValidSpanishTaxId(value.billingTaxId)) {
      ctx.addIssue({ code: "custom", path: ["billingTaxId"], message: "TAX_ID_INVALID" });
    }
  });

export type CreateTenantInput = z.output<typeof createTenantSchema>;

/** Campos con error de un intento fallido, para marcarlos en el formulario. */
export function invalidFields(error: z.ZodError): CreateTenantField[] {
  const fields = new Set<CreateTenantField>();
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (
      field === "name" ||
      field === "slug" ||
      field === "ownerEmail" ||
      field === "modules" ||
      field === "reason" ||
      field === "billing" ||
      field === "billingTaxId" ||
      field === "setup"
    ) {
      fields.add(field);
    }
  }
  return [...fields];
}

/** Por qué no vale el descuento del alta (BILL-11), si es eso lo que falla. */
export function setupErrorCode(error: z.ZodError): string | null {
  const issue = error.issues.find((i) => i.path[0] === "setup");
  return issue ? (issue.code === "custom" ? issue.message : "SETUP_INVALID") : null;
}

/** Código del error del slug (SLUG_RESERVED, SLUG_TOO_SHORT…) si lo hay. */
export function slugErrorCode(error: z.ZodError): string | null {
  const issue = error.issues.find((i) => i.path[0] === "slug" && i.code === "custom");
  return issue?.message ?? (error.issues.some((i) => i.path[0] === "slug") ? "SLUG_INVALID_FORMAT" : null);
}
