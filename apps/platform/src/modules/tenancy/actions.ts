"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/modules/identity/session";
import { startCheckout } from "@/modules/billing/application/checkout";
import { defaultBillingDeps } from "@/modules/billing/application/deps";
import { parseSetupChoice } from "@/modules/billing/domain/setup-price";
import { attachPaymentLinkToInvitation } from "@/modules/notifications/application/billing-links";
import { dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import { createTenant } from "./application/create-tenant";
import { createTenantSchema, invalidFields, setupErrorCode, slugErrorCode, type CreateTenantField } from "./domain/create-tenant";

export interface CreateTenantFormValues {
  name: string;
  slug: string;
  ownerEmail: string;
  modules: string[];
  reason: string;
  billing: string;
  billingName: string;
  billingTaxId: string;
  setup: string;
  setupEuros: string;
}

export type CreateTenantFormState =
  | { status: "idle"; values: CreateTenantFormValues }
  | { status: "invalid"; values: CreateTenantFormValues; fields: CreateTenantField[]; slugError: string | null; setupError?: string | null };

function valuesFrom(formData: FormData): CreateTenantFormValues {
  return {
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    ownerEmail: String(formData.get("ownerEmail") ?? ""),
    modules: formData.getAll("modules").map(String),
    reason: String(formData.get("reason") ?? ""),
    billing: String(formData.get("billing") ?? "free"),
    billingName: String(formData.get("billingName") ?? ""),
    billingTaxId: String(formData.get("billingTaxId") ?? ""),
    setup: String(formData.get("setup") ?? "full"),
    setupEuros: String(formData.get("setupEuros") ?? ""),
  };
}

/** PLT-01 (D22): "Dar de alta un local". Solo el superadmin. Funciona también sin JavaScript. */
export async function createTenantAction(_previous: CreateTenantFormState, formData: FormData): Promise<CreateTenantFormState> {
  const session = await requireSuperadmin();
  const values = valuesFrom(formData);

  const parsed = createTenantSchema.safeParse(values);
  if (!parsed.success) {
    const { error } = parsed;
    return { status: "invalid", values, fields: invalidFields(error), slugError: slugErrorCode(error), setupError: setupErrorCode(error) };
  }

  const result = await createTenant(parsed.data, session.user.id);
  if (!result.ok) return { status: "invalid", values, fields: ["slug"], slugError: result.code };

  if (parsed.data.billing === "free") {
    // El email de invitación sale después de responder (PLT-08); si falla, se reenvía desde la lista.
    after(() => dispatchOutboxEvent(result.invitationEventId));
    redirect(`/admin?alta=${encodeURIComponent(result.slug)}`);
  }

  const setup = parseSetupChoice(parsed.data.setup, parsed.data.setupEuros);
  // BILL-03: el enlace de pago (Stripe, fuera de la transacción) va en el email de invitación.
  const checkout = await startCheckout(
    {
      tenantId: result.tenantId,
      request: { modules: parsed.data.modules, pilot: parsed.data.billing === "pilot", setupCents: setup.ok ? setup.cents : undefined },
      details: { name: parsed.data.billingName, taxId: parsed.data.billingTaxId },
      actorUserId: session.user.id,
    },
    await defaultBillingDeps(),
  );
  if (checkout.ok) await attachPaymentLinkToInvitation(result.invitationEventId, checkout);
  after(() => dispatchOutboxEvent(result.invitationEventId));
  redirect(`/admin/locales/${result.tenantId}?alta=${checkout.ok ? "pago" : "pago-fallido"}`);
}
