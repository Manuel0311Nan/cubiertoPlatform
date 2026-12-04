import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { reservationNotices } from "@/i18n/es-avisos";
import { cancelReservationAction } from "@/modules/reservations/actions";
import { getCancelView } from "@/modules/reservations/application/cancel";
import { resolvePublicReservationsTenant } from "@/modules/reservations/application/config";
import { CancelForm } from "@/modules/reservations/ui/cancel-form";
import { publicReservationsTheme } from "@/modules/reservations/ui/public-theme";

const t = reservationNotices.cancelPage;
const d = reservationNotices.details;

type Params = { slug: string; token: string };

export const dynamic = "force-dynamic";

/** El enlace lleva un token: ni se indexa ni se manda como referer a otras webs. */
export const metadata: Metadata = { title: t.metaTitle, robots: { index: false, follow: false }, referrer: "no-referrer" };

/** RES-06 · `app.<dominio>/r/<slug>/cancelar/<token>`: resumen y botón "Cancelar reserva". */
export default async function CancelReservationPage({ params }: { params: Promise<Params> }) {
  const { slug, token } = await params;
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) notFound();
  const view = await getCancelView(tenant.tenantId, token);
  const bookHref = `/r/${slug}`;

  return (
    <div style={publicReservationsTheme} className="min-h-dvh bg-[var(--carta-bg)] text-[1.0625rem] text-[var(--carta-ink)]">
      <main className="mx-auto flex max-w-xl flex-col gap-6 px-4 py-6 md:px-6">
        {view.state === "invalid" ? (
          <>
            <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.invalidTitle}</h1>
            <p>{t.invalid}</p>
            <a href={bookHref} className="btn self-start">
              {t.newReservation}
            </a>
          </>
        ) : (
          <>
            <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.title(view.venueName)}</h1>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-2xl border border-[var(--carta-line)] bg-white p-4">
              <dt className="text-[var(--carta-mute)]">{d.day}</dt>
              <dd className="font-[650] first-letter:uppercase">{view.dayLabel}</dd>
              <dt className="text-[var(--carta-mute)]">{d.time}</dt>
              <dd className="font-[650]">{view.time}</dd>
              <dt className="text-[var(--carta-mute)]">{d.people}</dt>
              <dd className="font-[650]">{view.partySize}</dd>
              <dt className="text-[var(--carta-mute)]">{d.code}</dt>
              <dd className="font-[650] tracking-[0.12em]">{view.code}</dd>
            </dl>
            {view.state === "cancellable" ? (
              <>
                <p>{t.intro}</p>
                <CancelForm action={cancelReservationAction.bind(null, slug, token)} venuePhone={view.venuePhone} bookHref={bookHref} />
              </>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="font-[650]">{view.venuePhone ? t.tooLate : t.tooLateNoPhone}</p>
                {view.venuePhone ? (
                  <a href={`tel:${view.venuePhone}`} className="btn btn-primary btn-lg">
                    {t.callUs(view.venuePhone)}
                  </a>
                ) : null}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
