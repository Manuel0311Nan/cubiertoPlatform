"use server";

import { redirect } from "next/navigation";
import { endImpersonation, setImpersonationWrite, startImpersonation } from "./application/impersonation";
import { requireSession, requireSuperadmin } from "./session";

/** PLT-09: "Entrar en su panel" desde la ficha del local. Empieza en solo lectura. */
export async function startImpersonationAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  const tenantId = String(formData.get("tenantId") ?? "");
  const result = await startImpersonation({
    userId: session.user.id,
    sessionId: session.session.id,
    tenantId,
    reason: String(formData.get("reason") ?? ""),
  });
  if (!result.ok) redirect(`/admin/locales/${encodeURIComponent(tenantId)}?entrar=${result.code}#entrar`);
  redirect("/panel");
}

/** PLT-09: "Permitir cambios", solo con la casilla de confirmación marcada. */
export async function enableImpersonationWriteAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  if (formData.get("confirm") !== "on") redirect("/panel?confirmar-cambios=1");
  await setImpersonationWrite({ userId: session.user.id, sessionId: session.session.id, canWrite: true });
  redirect(returnPath(formData));
}

/** PLT-09: "Volver a solo lectura". */
export async function disableImpersonationWriteAction(formData: FormData): Promise<void> {
  const session = await requireSuperadmin();
  await setImpersonationWrite({ userId: session.user.id, sessionId: session.session.id, canWrite: false });
  redirect(returnPath(formData));
}

/** PLT-09: "Salir de su panel". Vuelve a la ficha del local en el superadmin. */
export async function endImpersonationAction(): Promise<void> {
  // requireSession y no requireSuperadmin: si le han quitado el superadmin, también puede salir.
  const session = await requireSession();
  const tenantId = await endImpersonation({ userId: session.user.id, sessionId: session.session.id });
  redirect(tenantId ? `/admin/locales/${encodeURIComponent(tenantId)}` : "/admin");
}

/** La página del panel donde estaba (campo oculto del formulario); cualquier otra cosa, a Hoy. */
function returnPath(formData: FormData): string {
  const path = String(formData.get("returnTo") ?? "");
  return /^\/panel(\/[\w\-/]*)?$/.test(path) ? path : "/panel";
}
