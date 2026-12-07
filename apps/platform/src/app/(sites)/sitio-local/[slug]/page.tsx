import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { notFound, permanentRedirect } from "next/navigation";
import { venueSite as t } from "@/i18n/es-sitio";
import { appBaseUrl } from "@/modules/menu/infra/app-url";
import { publicReservationsTheme as theme } from "@/modules/reservations/ui/public-theme";
import { getVenueSiteData, resolveVenueSiteTenant, type VenueSiteTenant } from "@/modules/sites/application/venue-site";
import {
  displayPhone,
  groupOpeningHours,
  hasOpeningHours,
  jsonLdScript,
  mapsHref,
  restaurantJsonLd,
  siteCacheTag,
  venueSiteLinks,
} from "@/modules/sites/domain/venue-site";

type Params = { slug: string };

/**
 * WEB-16 · `<slug>.<PLATFORM_DOMAIN>`. El middleware reescribe la raíz de ese host a esta ruta
 * (que no se puede abrir desde `app.`): el slug sale del host, nunca del navegador (CLAUDE.md §6.3).
 */
export const dynamic = "force-dynamic";

/** Caché (CLAUDE.md §6.8): el local del slug, 5 minutos; sus datos, hasta que el panel o el superadmin los cambian. */
const tenantForSlug = (slug: string) => unstable_cache(() => resolveVenueSiteTenant(slug), ["venue-site-tenant", slug], { revalidate: 300 })();
const siteData = (tenant: VenueSiteTenant) =>
  unstable_cache(() => getVenueSiteData(tenant), ["venue-site", tenant.tenantId, tenant.modules.join()], {
    tags: [siteCacheTag(tenant.tenantId)],
    revalidate: 3600,
  })();

function siteUrl(slug: string): string | null {
  const domain = process.env.PLATFORM_DOMAIN;
  return domain && domain !== "localhost" ? `https://${slug}.${domain}/` : null;
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await tenantForSlug(slug);
  if (!tenant) return {};
  const data = await siteData(tenant);
  const url = siteUrl(slug);
  return {
    title: { absolute: data.name },
    description: t.metaDescription(data.name, data.city),
    // Es el enlace de la ficha de Google del local: le interesa salir en buscadores.
    robots: { index: true, follow: true },
    alternates: url ? { canonical: url } : undefined,
    openGraph: { title: data.name, description: t.metaDescription(data.name, data.city), type: "website", ...(url ? { url } : {}) },
  };
}

/** Botón grande de la página mínima. El primero es la acción principal. */
function Action({ href, primary, children, external }: { href: string; primary?: boolean; children: React.ReactNode; external?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener" } : {})}
      className={`flex min-h-14 items-center justify-center rounded-2xl border-2 px-5 text-center text-[1.0625rem] font-[700] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--carta-accent)] ${
        primary
          ? "border-[var(--carta-ink)] bg-[var(--carta-ink)] text-[var(--carta-bg)]"
          : "border-[var(--carta-ink)] bg-white text-[var(--carta-ink)]"
      }`}
    >
      {children}
    </a>
  );
}

/** WEB-16: página mínima del local sin web propia, o redirección permanente a su web publicada. */
export default async function VenueSitePage({ params }: { params: Promise<Params> }) {
  const { slug } = await params;
  const tenant = await tenantForSlug(slug);
  if (!tenant) notFound();
  const data = await siteData(tenant);
  if (data.redirectTo) permanentRedirect(data.redirectTo);

  const links = venueSiteLinks({
    appBaseUrl: appBaseUrl(),
    slug,
    modules: tenant.modules,
    venueName: data.name,
    phone: data.phone,
    whatsappPhone: data.whatsappPhone,
    whatsappMessage: data.whatsappMessage,
  });
  const address = [data.addressLine, [data.postalCode, data.city].filter(Boolean).join(" ")].filter(Boolean);
  const map = mapsHref([data.addressLine, data.postalCode, data.city]);
  const hours = hasOpeningHours(data.openingHours) ? groupOpeningHours(data.openingHours) : [];
  const jsonLd = restaurantJsonLd({
    name: data.name,
    url: siteUrl(slug) ?? `${appBaseUrl()}/`,
    phone: data.phone,
    addressLine: data.addressLine,
    city: data.city,
    postalCode: data.postalCode,
    hours: data.openingHours,
    menuUrl: links.menu,
    reserveUrl: links.reserve,
  });
  // La acción principal: reservar si se puede; si no, la carta; si no, llamar.
  const primary = links.reserve ? "reserve" : links.menu ? "menu" : "call";

  return (
    <div style={theme} className="min-h-dvh bg-[var(--carta-bg)] text-[1.0625rem] text-[var(--carta-ink)]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      <div className="mx-auto flex max-w-xl flex-col gap-7 px-4 py-8 md:px-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-[2.25rem] leading-[1.05] font-[750] tracking-[-0.03em] text-balance">{data.name}</h1>
          {address.length ? <p className="text-[var(--carta-mute)]">{address.join(" · ")}</p> : null}
        </header>

        {links.reserve || links.menu || links.whatsapp || links.call ? (
          <nav aria-label={t.actions}>
            <ul className="flex flex-col gap-3">
              {links.reserve ? (
                <li>
                  <Action href={links.reserve} primary={primary === "reserve"}>
                    {t.reserve}
                  </Action>
                </li>
              ) : null}
              {links.menu ? (
                <li>
                  <Action href={links.menu} primary={primary === "menu"}>
                    {t.menu}
                  </Action>
                </li>
              ) : null}
              {links.whatsapp ? (
                <li>
                  <Action href={links.whatsapp} external>
                    {t.whatsapp}
                  </Action>
                </li>
              ) : null}
              {links.call && data.phone ? (
                <li>
                  <Action href={links.call} primary={primary === "call"}>
                    {t.call(displayPhone(data.phone))}
                  </Action>
                </li>
              ) : null}
            </ul>
          </nav>
        ) : null}

        {hours.length ? (
          <section aria-labelledby="hours-title" className="flex flex-col gap-3">
            <h2 id="hours-title" className="text-[1.375rem] font-[750]">
              {t.hours}
            </h2>
            <dl className="flex flex-col divide-y divide-[var(--carta-line)] border-y border-[var(--carta-line)]">
              {hours.map((row) => (
                <div key={row.days[0]} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5">
                  <dt className="font-[650]">{t.dayRange(row.days[0]!, row.days.at(-1)!, row.days.length)}</dt>
                  <dd className="tabular-nums">{row.ranges.length ? row.ranges.join(", ") : <span className="text-[var(--carta-mute)]">{t.closed}</span>}</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-[var(--carta-mute)]">{t.hoursNote}</p>
          </section>
        ) : null}

        {map ? (
          <section aria-labelledby="where-title" className="flex flex-col gap-2">
            <h2 id="where-title" className="text-[1.375rem] font-[750]">
              {t.where}
            </h2>
            <address className="not-italic">
              {address.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </address>
            <a href={map} target="_blank" rel="noopener" className="self-start py-2 font-[650] underline underline-offset-4">
              {t.map}
            </a>
          </section>
        ) : null}

        <footer className="flex flex-wrap justify-between gap-3 border-t border-[var(--carta-line)] pt-5 text-sm text-[var(--carta-mute)]">
          <span>{t.poweredBy} Cubierto</span>
          {/* PLT-11: el equipo entra al panel en app.<dominio>; en este host, /panel solo redirige allí. */}
          <a href="/panel" rel="nofollow" className="underline underline-offset-4">
            {t.teamAccess}
          </a>
        </footer>
      </div>
    </div>
  );
}
