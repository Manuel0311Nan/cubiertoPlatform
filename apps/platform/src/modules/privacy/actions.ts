"use server";

import { z } from "zod";
import { requireSuperadmin } from "@/modules/identity/session";
import { reportException } from "@/observability/report";
import { anonymizeCustomerOnRequest, searchDataSubjects, type CustomerMatch, type UserMatch } from "./application/subjects";
import { parseDataSubjectQuery, requestReferenceSchema } from "./domain/privacy";

/**
 * PLT-10 · Server Actions del RGPD en el superadmin. Finas: validan con Zod y llaman a
 * `application/`. La búsqueda va por POST (Server Action) y no por la dirección: el email o el
 * teléfono de quien pide sus datos no queda en el historial ni en los logs de peticiones.
 */

export type PrivacySearchState =
  | { status: "idle" }
  | { status: "invalid"; query: string }
  | { status: "ok"; query: string; customers: CustomerMatch[]; users: UserMatch[] };

export async function searchDataSubjectsAction(_previous: PrivacySearchState, formData: FormData): Promise<PrivacySearchState> {
  await requireSuperadmin();
  const raw = String(formData.get("q") ?? "");
  const query = parseDataSubjectQuery(raw);
  if (!query) return { status: "invalid", query: raw.slice(0, 254) };
  return { status: "ok", query: raw.trim(), ...(await searchDataSubjects(query)) };
}

export type AnonymizeState = { status: "idle" } | { status: "invalid" } | { status: "done" } | { status: "not_found" } | { status: "error" };

const anonymizeSchema = z.object({ tenantId: z.string().min(1).max(64), customerId: z.string().min(1).max(64), reference: requestReferenceSchema });

export async function anonymizeCustomerAction(_previous: AnonymizeState, formData: FormData): Promise<AnonymizeState> {
  const session = await requireSuperadmin();
  const parsed = anonymizeSchema.safeParse({ tenantId: formData.get("tenantId"), customerId: formData.get("customerId"), reference: formData.get("reference") });
  if (!parsed.success) return { status: "invalid" };
  const { tenantId, customerId, reference } = parsed.data;
  try {
    return (await anonymizeCustomerOnRequest(tenantId, customerId, session.user.id, reference)) ? { status: "done" } : { status: "not_found" };
  } catch (error) {
    // Sin datos personales: solo el error (00-plataforma §9).
    reportException(error, { tenantId, tags: { area: "privacy.anonymize" } });
    return { status: "error" };
  }
}
