"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/modules/identity/session";
import { saveWebsite } from "./application/venue-site";
import { siteCacheTag, websiteFormSchema } from "./domain/venue-site";

/**
 * WEB-16, WEB-17 paso 5 (superadmin, D21): dominio y estado de la web del local. El tenant de esta
 * acción lo elige el superadmin en su ficha; nunca llega del panel de un local.
 */
export async function adminSaveWebsiteAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  const parsed = websiteFormSchema.safeParse({
    tenantId: formData.get("tenantId"),
    status: formData.get("status"),
    primaryDomain: formData.get("primaryDomain") ?? "",
  });
  if (!parsed.success) redirect("/admin");
  const { tenantId, status, primaryDomain } = parsed.data;
  const result = await saveWebsite({
    tenantId,
    status,
    primaryDomain,
    platformDomain: process.env.PLATFORM_DOMAIN ?? "localhost",
    actorUserId: session.user.id,
  });
  const path = `/admin/locales/${encodeURIComponent(tenantId)}`;
  if (result.ok) {
    revalidateTag(siteCacheTag(tenantId));
    revalidatePath(path);
  }
  redirect(`${path}?web=${result.ok ? "ok" : result.code}#web`);
}
