import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { resolveActiveTenant, type UserMembership } from "./application/active-tenant";
import { getActiveImpersonation, recordImpersonatedAction, type ActiveImpersonation } from "./application/impersonation";
import { getSessionFromHeaders } from "./application/sign-in";
import { isSuperadmin } from "./application/superadmin";
import { isServerActionRequest, panelPathFromReferer, readOnlyRedirectPath } from "./domain/impersonation";
import { SIGN_IN_PATH } from "./infra/auth";
import { isServerActionPhase } from "./infra/request-phase";
import { tagTenant } from "@/observability/report";

export const CHOOSE_TENANT_PATH = "/panel/elegir-local";
export const ADMIN_PATH = "/admin";

/** Para Server Components: sesión actual o null. Una sola consulta por petición (cache). */
export const getCurrentSession = cache(async () => getSessionFromHeaders(await headers()));

/** Para pantallas del panel y del superadmin: sin sesión, a la pantalla de entrada. */
export async function requireSession() {
  const session = await getCurrentSession();
  if (!session) redirect(SIGN_IN_PATH);
  return session;
}

const currentUserIsSuperadmin = cache(async (userId: string) => isSuperadmin(userId));

/**
 * Para pantallas y acciones del superadmin (PLT-09). Sin sesión, a la entrada; con sesión pero
 * sin ser superadmin, 404: no se dice que `/admin` existe.
 */
export async function requireSuperadmin() {
  const session = await requireSession();
  if (!(await currentUserIsSuperadmin(session.user.id))) notFound();
  return session;
}

export interface TenantSession {
  user: { id: string; email: string; name: string | null };
  sessionId: string;
  membership: UserMembership;
  /** Tiene más de un local: el panel ofrece cambiar. */
  hasOtherTenants: boolean;
  isSuperadmin: boolean;
  /** PLT-09: el superadmin está dentro de este local con "Entrar como" (no es miembro). */
  impersonation: ActiveImpersonation | null;
}

/**
 * Para pantallas y acciones del panel del local (PLT-02, CLAUDE.md §6.2): el local activo de la
 * sesión, con la membresía comprobada en esta petición. Sin local elegido, a elegirlo; sin ningún
 * local, el superadmin va a su panel y el resto a la pantalla que lo explica.
 */
export const requireTenant = cache(async (): Promise<TenantSession> => {
  const session = await requireSession();
  const impersonation = await getActiveImpersonation(session.user.id, session.session.id);
  if (impersonation) return impersonatedTenantSession(session, impersonation);
  const active = await resolveActiveTenant(session.user.id, session.session.id);
  const superadmin = await currentUserIsSuperadmin(session.user.id);
  if (active.kind === "active") {
    // Los errores de esta petición llevan el local en Sentry (00-plataforma §9).
    tagTenant(active.membership.tenantId);
    return {
      user: { id: session.user.id, email: session.user.email, name: session.user.name || null },
      sessionId: session.session.id,
      membership: active.membership,
      hasOtherTenants: active.membershipCount > 1,
      isSuperadmin: superadmin,
      impersonation: null,
    };
  }
  if (active.kind === "none" && superadmin) redirect(ADMIN_PATH);
  redirect(CHOOSE_TENANT_PATH);
});

type AuthSession = NonNullable<Awaited<ReturnType<typeof getCurrentSession>>>;

/**
 * PLT-09, "Entrar como": el panel del local como lo ve su responsable. En solo lectura, cualquier
 * Server Action (la única forma de guardar desde el panel) vuelve a su página con un aviso y sin
 * tocar nada; en modo edición, cada envío queda en la auditoría. Las pantallas y descargas (GET)
 * funcionan igual en los dos modos.
 */
async function impersonatedTenantSession(session: AuthSession, impersonation: ActiveImpersonation): Promise<TenantSession> {
  const requestHeaders = await headers();
  if (isServerActionPhase() ?? isServerActionRequest(requestHeaders)) {
    const referer = requestHeaders.get("referer");
    if (!impersonation.canWrite) redirect(readOnlyRedirectPath(referer));
    await recordImpersonatedAction({ userId: session.user.id, tenantId: impersonation.tenantId, path: panelPathFromReferer(referer) });
  }
  tagTenant(impersonation.tenantId);
  return {
    user: { id: session.user.id, email: session.user.email, name: session.user.name || null },
    sessionId: session.session.id,
    membership: { tenantId: impersonation.tenantId, tenantName: impersonation.tenantName, role: "OWNER" },
    hasOtherTenants: false,
    isSuperadmin: true,
    impersonation,
  };
}

/** Si es superadmin (para enseñar el enlace a su panel). */
export async function sessionIsSuperadmin(userId: string): Promise<boolean> {
  return currentUserIsSuperadmin(userId);
}
