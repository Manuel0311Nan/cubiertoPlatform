import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { reservationNotices } from "@/i18n/es-avisos";
import { optOutOfReviewEmailsAction } from "@/modules/reservations/actions";
import { resolvePublicReservationsTenant } from "@/modules/reservations/application/config";
import { isValidReviewOptOutToken } from "@/modules/reservations/application/review";
import { publicReservationsTheme } from "@/modules/reservations/ui/public-theme";
import { ReviewOptOutForm } from "@/modules/reservations/ui/review-opt-out-form";

const t = reservationNotices.reviewOptOutPage;

type Params = { slug: string; token: string };

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: t.metaTitle, robots: { index: false, follow: false }, referrer: "no-referrer" };

/** RES-19 · `app.<dominio>/r/<slug>/baja-resenas/<token>`: darse de baja del email de reseña sin login. */
export default async function ReviewOptOutPage({ params }: { params: Promise<Params> }) {
  const { slug, token } = await params;
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) notFound();
  const valid = isValidReviewOptOutToken(tenant.tenantId, token);

  return (
    <div style={publicReservationsTheme} className="min-h-dvh bg-[var(--carta-bg)] text-[1.0625rem] text-[var(--carta-ink)]">
      <main className="mx-auto flex max-w-xl flex-col gap-6 px-4 py-6 md:px-6">
        {valid ? (
          <>
            <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.heading(tenant.name)}</h1>
            <p>{t.intro}</p>
            <ReviewOptOutForm action={optOutOfReviewEmailsAction.bind(null, slug, token)} venueName={tenant.name} submitLabel={t.submit} pendingLabel={t.submitting} />
          </>
        ) : (
          <>
            <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.invalidTitle}</h1>
            <p>{t.invalid}</p>
          </>
        )}
      </main>
    </div>
  );
}
