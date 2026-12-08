import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { venuePrivacy as t } from "@/i18n/es-rgpd";
import { getReservationConfig, resolvePublicReservationsTenant, reviewRequestActive, whatsAppOptInAllowed } from "@/modules/reservations/application/config";
import { publicReservationsTheme } from "@/modules/reservations/ui/public-theme";

type Params = { slug: string };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) return {};
  return { title: t.metaTitle(tenant.name), description: t.metaDescription(tenant.name), robots: { index: false, follow: true } };
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-[1.25rem] font-[750]">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * PLT-10 · `app.<dominio>/r/<slug>/privacidad`: política de privacidad de las reservas del local
 * (segunda capa; la primera va junto a la casilla del formulario). Solo enseña los usos que el
 * local tiene activos. Borrador legal pendiente del abogado: ver `i18n/es-rgpd.ts`.
 */
export default async function VenuePrivacyPage({ params }: { params: Promise<Params> }) {
  const { slug } = await params;
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) notFound();
  const config = await getReservationConfig(tenant.tenantId);
  const { venue } = config;
  const name = venue.name || tenant.name;
  const address = [venue.addressLine, venue.city].filter(Boolean).join(", ") || null;
  const uses = [
    t.why.booking,
    ...(config.notices.reminderEnabled ? [t.why.reminder] : []),
    ...(whatsAppOptInAllowed(config) ? [t.why.whatsapp] : []),
    ...(reviewRequestActive(config) ? [t.why.review] : []),
    t.why.marketing,
  ];

  return (
    <div style={publicReservationsTheme} className="min-h-dvh bg-[var(--carta-bg)] text-[1.0625rem] text-[var(--carta-ink)]">
      <main className="mx-auto flex max-w-xl flex-col gap-6 px-4 py-6 leading-relaxed md:px-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.title}</h1>
          <p className="text-[var(--carta-mute)]">{t.intro(name)}</p>
        </header>

        <Section id="who" title={t.who.title}>
          <p>{t.who.controller(name, address)}</p>
          <p>{t.who.controllerId}</p>
          <p>{t.who.processor}</p>
        </Section>

        <Section id="what" title={t.what.title}>
          <ul className="flex list-disc flex-col gap-1 pl-6">
            {t.what.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>{t.what.health}</p>
        </Section>

        <Section id="why" title={t.why.title}>
          <ul className="flex list-disc flex-col gap-2 pl-6">
            {uses.map((use) => (
              <li key={use}>{use}</li>
            ))}
          </ul>
        </Section>

        <Section id="recipients" title={t.recipients.title}>
          <p>{t.recipients.body}</p>
          <p>{t.recipients.list}</p>
        </Section>

        <Section id="retention" title={t.retention.title}>
          <p>{t.retention.body}</p>
          <p>{t.retention.end}</p>
        </Section>

        <Section id="rights" title={t.rights.title}>
          <p>
            {t.rights.body} {venue.email || venue.phone ? t.rights.contact(venue.email, venue.phone) : t.rights.noContact}
          </p>
          <p>{t.rights.authority}</p>
        </Section>

        <p className="text-sm text-[var(--carta-mute)]">{t.updated}</p>
        <a href={`/r/${slug}`} className="btn self-start">
          {t.back}
        </a>
      </main>
    </div>
  );
}
