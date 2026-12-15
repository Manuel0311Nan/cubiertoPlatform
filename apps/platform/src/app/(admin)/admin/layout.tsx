import { es } from "@/i18n/es";
import { adminPrivacy } from "@/i18n/es-rgpd";
import { support } from "@/i18n/es-soporte";
import { signOutAction } from "@/modules/identity/actions";
import { getActiveImpersonation } from "@/modules/identity/application/impersonation";
import { endImpersonationAction } from "@/modules/identity/impersonation-actions";
import { requireSuperadmin } from "@/modules/identity/session";
import { AdminNavLink } from "@/ui/admin/admin-nav-link";

const t = es.admin;

/** Superadmin (PLT-09, D20–D22). Solo usuarios con `isSuperadmin`; el resto ve una 404. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, session } = await requireSuperadmin();
  // PLT-09: si sigue dentro del panel de un local, se le recuerda para que no lo deje abierto.
  const impersonation = await getActiveImpersonation(user.id, session.id);

  return (
    <div className="min-h-dvh">
      <header className="flex flex-wrap items-center gap-x-7 gap-y-2 bg-ink px-5 py-3.5 text-bottle-ink md:px-8">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático de la marca: next/image no aporta nada */}
          <img src="/brand/cubierto-logo-blanco.svg" alt={es.brand.name} width={110} height={29} />
          <span className="rounded-full bg-saffron/20 px-2.5 py-0.5 text-[0.8125rem] font-[650] text-[#f5c766]">{t.badge}</span>
        </div>
        <nav aria-label={t.navLabel}>
          <ul className="flex gap-5">
            <li>
              <AdminNavLink href="/admin" also="/admin/locales">
                {t.nav.tenants}
              </AdminNavLink>
            </li>
            <li>
              <AdminNavLink href="/admin/ia">{t.nav.ai}</AdminNavLink>
            </li>
            <li>
              <AdminNavLink href="/admin/rgpd">{adminPrivacy.nav}</AdminNavLink>
            </li>
          </ul>
        </nav>
        <div className="ms-auto flex items-center gap-4 text-sm">
          <span className="text-line">{user.name || user.email}</span>
          <form action={signOutAction}>
            <button type="submit" className="cursor-pointer py-2 font-[650] underline underline-offset-3">
              {es.panel.signOut}
            </button>
          </form>
        </div>
      </header>
      {impersonation ? (
        <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b-4 border-saffron bg-saffron/15 px-5 py-2.5 text-sm md:px-8">
          <p className="font-[650]">{support.admin.stillInside(impersonation.tenantName)}</p>
          <a href="/panel" className="link">
            {support.admin.backInside}
          </a>
          <form action={endImpersonationAction}>
            <button type="submit" className="cursor-pointer py-1 font-[650] underline underline-offset-3">
              {support.admin.exit}
            </button>
          </form>
        </div>
      ) : null}
      {children}
    </div>
  );
}
