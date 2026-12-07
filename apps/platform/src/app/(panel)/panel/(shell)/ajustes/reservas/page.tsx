import type { Metadata } from "next";
import { es } from "@/i18n/es";
import { removeShiftAction, removeShiftClosureAction, setShiftActiveAction, type RulesFormValues } from "@/modules/reservations/actions";
import { getAvailability } from "@/modules/reservations/application/availability";
import { getReservationConfig, publicReservationsUrl } from "@/modules/reservations/application/config";
import { getWhatsAppOffer } from "@/modules/reservations/application/whatsapp";
import { listShiftClosures } from "@/modules/reservations/application/settings";
import { MAX_PARTY_SIZE } from "@/modules/reservations/domain/settings";
import { widgetSnippet } from "@/modules/reservations/domain/widget";
import { isLocalDate, localToday } from "@/modules/reservations/domain/time";
import { NoticesForm } from "@/modules/reservations/ui/notices-form";
import { RulesForm } from "@/modules/reservations/ui/rules-form";
import { ShiftClosureForm } from "@/modules/reservations/ui/shift-closure-form";
import { ShiftForm } from "@/modules/reservations/ui/shift-form";
import { getTenantSlug } from "@/modules/tenancy/application/panel-data";
import { CopyButton } from "@/ui/forms/copy-button";
import { requireOwner } from "@/modules/tenancy/panel";

const t = es.reservationSettings;

export const metadata: Metadata = { title: t.metaTitle };

type Search = { dia?: string; personas?: string };

// Fechas de calendario ("2026-12-25"): se muestran tal cual, sin zona horaria.
const dateFormat = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const formatDate = (date: string) => dateFormat.format(new Date(`${date}T00:00:00Z`));

function Card({ id, title, intro, children }: { id: string; title: string; intro: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
          {title}
        </h2>
        <p className="max-w-[62ch] text-mute">{intro}</p>
      </div>
      {children}
    </section>
  );
}

const hours = (minutes: number) => String(minutes / 60).replace(".", ",");

/**
 * RES-11 · Ajustes → Reservas (D17): enlace de reservas para Google y WhatsApp (RES-18), turnos,
 * reglas, avisos (RES-05, RES-19, RES-20), cierres de un turno y vista previa.
 */
export default async function ReservationSettingsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const panel = await requireOwner();
  if (!panel.modules.includes("RESERVATIONS")) {
    return <p className="max-w-[60ch] rounded-2xl border border-line bg-white p-5">{t.upsell}</p>;
  }
  const tenantId = panel.membership.tenantId;
  const [config, closures, slug, query] = await Promise.all([getReservationConfig(tenantId), listShiftClosures(tenantId), getTenantSlug(tenantId), searchParams]);
  const today = localToday(config.venue.timezone, new Date());
  const whatsapp = await getWhatsAppOffer(tenantId, config);
  const bookingUrl = slug ? publicReservationsUrl(slug) : null;
  const link = t.bookingLink;
  // RES-07: el ejemplo lleva un color para que se vea dónde cambiarlo; el color se elige en la web.
  const snippet = slug && bookingUrl ? widgetSnippet(new URL(bookingUrl).origin, slug, es.publicReservations.widget.noscriptLink, "#2b2118") : null;

  const previewDate = query.dia && isLocalDate(query.dia) ? query.dia : null;
  const previewPeople = Math.min(Math.max(Number(query.personas) || 2, 1), MAX_PARTY_SIZE);
  const preview = previewDate ? (await getAvailability(tenantId, { date: previewDate, partySize: previewPeople }, new Date(), config)).result : null;

  const durations = config.rules.durationByPartySize;
  const rules: RulesFormValues = {
    autoConfirm: config.rules.autoConfirm ? "on" : "off",
    minAdvanceHours: hours(config.rules.minAdvanceMinutes),
    maxAdvanceDays: String(config.rules.maxAdvanceDays),
    maxOnlinePartySize: String(config.rules.maxOnlinePartySize),
    smallUpTo: String(durations[0]?.upTo ?? 2),
    smallMinutes: String(durations[0]?.minutes ?? 90),
    mediumUpTo: String(durations[1]?.upTo ?? 6),
    mediumMinutes: String(durations[1]?.minutes ?? 120),
    largeMinutes: String(durations.at(-1)?.minutes ?? 150),
    cancellationCutoffHours: hours(config.rules.cancellationCutoffMinutes),
    policyText: config.rules.policyText ?? "",
  };

  return (
    <div className="flex max-w-[52rem] flex-col gap-10">
      {bookingUrl ? (
        <Card id="booking-link-title" title={link.title} intro={link.intro}>
          <div className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-4">
            <label htmlFor="booking-link" className="text-sm font-[650]">
              {link.label}
            </label>
            <input id="booking-link" type="url" readOnly value={bookingUrl} className="input font-mono text-[0.9375rem]" />
            <div className="flex flex-wrap items-center gap-4">
              <CopyButton text={bookingUrl} label={link.copy} copiedLabel={link.copied} failedLabel={link.copyFailed} className="btn btn-primary" />
              <a href={`/r/${slug}`} target="_blank" rel="noopener" className="link">
                {link.open}
                <span className="sr-only"> {es.menu.editor.opensInNewTab}</span>
              </a>
            </div>
          </div>
          <details className="rounded-2xl border border-line bg-white p-4">
            <summary className="cursor-pointer font-[650]">{link.googleTitle}</summary>
            <div className="mt-3 flex flex-col gap-3">
              <p className="max-w-[62ch] text-mute">{link.googleIntro}</p>
              <ol className="flex max-w-[62ch] list-decimal flex-col gap-2 pl-6">
                {link.googleSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p className="max-w-[62ch] text-sm text-mute">{link.googleNote}</p>
            </div>
          </details>
          <details className="rounded-2xl border border-line bg-white p-4">
            <summary className="cursor-pointer font-[650]">{link.whatsappTitle}</summary>
            <div className="mt-3 flex flex-col gap-3">
              <p className="max-w-[62ch] text-mute">{link.whatsappIntro}</p>
              <p className="max-w-[62ch] rounded-xl bg-paper p-3">{link.whatsappText(config.venue.name, bookingUrl)}</p>
              <div>
                <CopyButton
                  text={link.whatsappText(config.venue.name, bookingUrl)}
                  label={link.whatsappCopy}
                  copiedLabel={link.whatsappCopied}
                  failedLabel={link.copyFailed}
                />
              </div>
            </div>
          </details>
          {snippet ? (
            <details className="rounded-2xl border border-line bg-white p-4">
              <summary className="cursor-pointer font-[650]">{link.widgetTitle}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <p className="max-w-[62ch] text-mute">{link.widgetIntro}</p>
                <label htmlFor="booking-widget" className="text-sm font-[650]">
                  {link.widgetLabel}
                </label>
                <textarea
                  id="booking-widget"
                  readOnly
                  rows={4}
                  value={snippet}
                  spellCheck={false}
                  aria-describedby="booking-widget-hint"
                  className="input py-3 font-mono text-[0.8125rem] leading-snug"
                />
                <p id="booking-widget-hint" className="max-w-[62ch] text-sm text-mute">
                  {link.widgetColorHint}
                </p>
                <div>
                  <CopyButton text={snippet} label={link.widgetCopy} copiedLabel={link.widgetCopied} failedLabel={link.copyFailed} />
                </div>
              </div>
            </details>
          ) : null}
        </Card>
      ) : null}

      <Card id="shifts-title" title={t.shifts.title} intro={t.shifts.intro}>
        {config.shifts.length === 0 ? <p className="text-mute">{t.shifts.empty}</p> : null}
        {config.shifts.map((shift) => (
          <div key={shift.id} className="flex flex-col gap-2">
            <ShiftForm
              shift={{
                id: shift.id,
                name: shift.name,
                daysOfWeek: shift.daysOfWeek.map(String),
                firstSeating: shift.firstSeating,
                lastSeating: shift.lastSeating,
                slotIntervalMinutes: String(shift.slotIntervalMinutes),
                maxCoversPerSlot: String(shift.maxCoversPerSlot),
                maxConcurrentCovers: String(shift.maxConcurrentCovers),
                validFrom: shift.validFrom ?? "",
                validTo: shift.validTo ?? "",
              }}
            />
            <div className="flex flex-wrap items-center gap-3 px-1">
              {shift.active ? null : <span className="rounded-full bg-line px-2.5 py-1 text-sm font-[650]">{t.shifts.paused}</span>}
              <form action={setShiftActiveAction}>
                <input type="hidden" name="id" value={shift.id} />
                <input type="hidden" name="active" value={shift.active ? "false" : "true"} />
                <button type="submit" className="btn min-h-11 px-3.5 text-sm" aria-label={shift.active ? t.shifts.pauseLabel(shift.name) : t.shifts.resumeLabel(shift.name)}>
                  {shift.active ? t.shifts.pause : t.shifts.resume}
                </button>
              </form>
              <details className="text-sm">
                <summary className="btn min-h-11 cursor-pointer list-none px-3.5" aria-label={t.shifts.removeLabel(shift.name)}>
                  {t.shifts.remove}
                </summary>
                <div className="mt-2 flex flex-col gap-2 rounded-xl border-2 border-tomato bg-white p-3">
                  <p>{t.shifts.removeConfirm}</p>
                  <form action={removeShiftAction}>
                    <input type="hidden" name="id" value={shift.id} />
                    <button type="submit" className="btn min-h-11 border-tomato px-3.5 text-tomato-ink">
                      {t.shifts.removeLabel(shift.name)}
                    </button>
                  </form>
                </div>
              </details>
            </div>
          </div>
        ))}
        <ShiftForm shift={null} />
      </Card>

      <Card id="rules-title" title={t.rules.title} intro={t.rules.intro}>
        <RulesForm initial={rules} />
      </Card>

      <Card id="notices-title" title={t.notices.title} intro={t.notices.intro}>
        <NoticesForm
          reminderEnabled={config.notices.reminderEnabled}
          reviewRequestEnabled={config.notices.reviewRequestEnabled}
          hasReviewUrl={Boolean(config.venue.googleReviewUrl)}
          whatsapp={{ enabled: config.notices.whatsappEnabled, channelReady: whatsapp.channelReady, used: whatsapp.used, quota: whatsapp.quota }}
        />
      </Card>

      {config.shifts.length > 0 ? (
        <Card id="shift-closures-title" title={t.closures.title} intro={t.closures.intro}>
          {closures.length === 0 ? (
            <p className="text-mute">{t.closures.empty}</p>
          ) : (
            <ul aria-label={t.closures.listLabel} className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
              {closures.map((closure) => {
                const label = t.closures.item(closure.shiftName, formatDate(closure.date));
                return (
                  <li key={closure.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <span>
                      <span className="font-[650] first-letter:uppercase">{label}</span>
                      {closure.reason ? <span className="block text-sm text-mute">{closure.reason}</span> : null}
                    </span>
                    <form action={removeShiftClosureAction}>
                      <input type="hidden" name="id" value={closure.id} />
                      <button type="submit" className="btn min-h-11 px-3.5 text-sm" aria-label={t.closures.removeLabel(label)}>
                        {t.closures.remove}
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
          <ShiftClosureForm today={today} shifts={config.shifts.map((s) => ({ id: s.id, name: s.name }))} />
        </Card>
      ) : null}

      <Card id="preview-title" title={t.preview.title} intro={t.preview.intro}>
        <form method="get" action="#preview-title" className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="preview-date" className="text-sm font-[650]">
              {t.preview.date}
            </label>
            <input id="preview-date" name="dia" type="date" required min={today} defaultValue={previewDate ?? today} className="input w-[11rem]" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="preview-people" className="text-sm font-[650]">
              {t.preview.people}
            </label>
            <input id="preview-people" name="personas" type="number" inputMode="numeric" min={1} max={MAX_PARTY_SIZE} defaultValue={previewPeople} className="input w-[6rem]" />
          </div>
          <button type="submit" className="btn">
            {t.preview.show}
          </button>
        </form>
        {preview ? (
          preview.status === "ok" ? (
            <div className="flex flex-col gap-3" role="status">
              {preview.shifts.map((shift) => (
                <div key={shift.shiftId} className="flex flex-col gap-1.5">
                  <p className="font-[650]">{shift.name}</p>
                  <ul className="flex flex-wrap gap-2">
                    {shift.slots.map((slot) => (
                      <li key={slot.time} className={`rounded-full border-2 px-3 py-1.5 ${slot.available ? "border-bottle" : "border-line text-mute line-through"}`}>
                        {slot.available ? slot.time : es.publicReservations.fullLabel(slot.time)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p role="status" className="text-mute">
              {preview.status === "large_group" ? es.publicReservations.largeGroup(preview.maxOnlinePartySize) : t.preview.none}
            </p>
          )
        ) : null}
      </Card>
    </div>
  );
}
