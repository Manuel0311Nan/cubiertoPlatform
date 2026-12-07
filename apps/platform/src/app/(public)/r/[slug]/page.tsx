import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { publicReservations as t } from "@/i18n/es-reservas";
import { bookAction, waitlistAction } from "@/modules/reservations/actions";
import { getAvailability } from "@/modules/reservations/application/availability";
import { sweepOutboxOpportunistically } from "@/modules/notifications/application/outbox";
import { getReservationConfig, resolvePublicReservationsTenant, reviewRequestActive } from "@/modules/reservations/application/config";
import { hitRateLimit } from "@/modules/reservations/application/rate-limit";
import { getWhatsAppOffer } from "@/modules/reservations/application/whatsapp";
import { findSlot } from "@/modules/reservations/domain/availability";
import { addDaysToDate, isLocalDate, isLocalTime, localToday } from "@/modules/reservations/domain/time";
import { BookingForm } from "@/modules/reservations/ui/booking-form";
import { publicReservationsTheme } from "@/modules/reservations/ui/public-theme";
import { EmbedResizer } from "@/modules/reservations/ui/embed-resizer";
import { brandTheme, embedParams, parseBrandColor } from "@/modules/reservations/domain/widget";

type Params = { slug: string };
type Search = { personas?: string; dia?: string; fecha?: string; hora?: string; embed?: string; color?: string; espera?: string };

/** La disponibilidad nunca se sirve de una página estática (RES-01). */
export const dynamic = "force-dynamic";

const theme = publicReservationsTheme;

const DAYS_SHOWN = 7;

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) return {};
  return { title: t.metaTitle(tenant.name), description: t.metaDescription(tenant.name), robots: { index: true, follow: true } };
}

const longDay = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", timeZone: "UTC" });
const asDate = (date: string) => new Date(`${date}T00:00:00Z`);

function dayLabel(date: string, today: string) {
  if (date === today) return `${t.today}, ${longDay.format(asDate(date))}`;
  if (date === addDaysToDate(today, 1)) return `${t.tomorrow.toLowerCase()}, ${longDay.format(asDate(date))}`;
  return longDay.format(asDate(date));
}

function chipLabel(date: string, today: string) {
  if (date === today) return t.today;
  if (date === addDaysToDate(today, 1)) return t.tomorrow;
  return shortDay.format(asDate(date));
}

async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

/** Opción grande de un grupo de radios (personas, día, hora): toda la pastilla se pulsa. */
function Chip({ name, value, checked, children, disabled }: { name: string; value: string; checked: boolean; children: React.ReactNode; disabled?: boolean }) {
  return (
    <label
      className={`flex min-h-12 min-w-12 items-center justify-center rounded-full border-2 px-4 font-[650] has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--carta-accent)] ${
        disabled
          ? "cursor-not-allowed border-[var(--carta-line)] text-[var(--carta-mute)] line-through"
          : "cursor-pointer border-[var(--carta-mute)] bg-white has-[:checked]:border-[var(--carta-ink)] has-[:checked]:bg-[var(--carta-ink)] has-[:checked]:text-[var(--carta-bg)]"
      }`}
    >
      <input type="radio" name={name} value={value} defaultChecked={checked} disabled={disabled} className="sr-only" />
      {children}
    </label>
  );
}

/** RES-01 y RES-02 · `app.<dominio>/r/<slug>` (M5–M8): reservar en dos pasos. Funciona sin JavaScript. */
export default async function PublicReservationsPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Search> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) notFound();

  // PLT-08: la base de datos ya está despierta; un barrido corto del outbox tras responder.
  after(() => sweepOutboxOpportunistically());
  const config = await getReservationConfig(tenant.tenantId);
  const { venue, rules } = config;
  const now = new Date();
  const today = localToday(venue.timezone, now);
  const embed = query.embed === "1";
  // RES-07: color de marca del widget (`data-color` del snippet). Solo embebido.
  const brandColor = embed ? parseBrandColor(query.color) : null;
  const brand = brandColor ? brandTheme(brandColor) : null;
  const keep = embedParams(embed, brandColor);
  const base = `/r/${slug}`;

  const people = Number(query.personas);
  const partySize = Number.isInteger(people) && people >= 1 && people <= rules.maxOnlinePartySize + 1 ? people : null;
  // "Otro día" es una opción más del grupo de días; su fecha va en `fecha`.
  const dayValue = query.dia === "otro" ? query.fecha : query.dia;
  const pickedDay = dayValue && isLocalDate(dayValue) ? dayValue : null;
  const time = query.hora && isLocalTime(query.hora) ? query.hora : null;

  let limited = false;
  let availability = null;
  if (partySize && pickedDay && partySize <= rules.maxOnlinePartySize) {
    limited = !(await hitRateLimit(tenant.tenantId, "availability", await clientIp(), now)).allowed;
    if (!limited) availability = (await getAvailability(tenant.tenantId, { date: pickedDay, partySize }, now, config)).result;
  }
  const slot = availability && time ? findSlot(availability, time) : null;

  const days = Array.from({ length: DAYS_SHOWN }, (_, i) => addDaysToDate(today, i));
  const selectedDay = pickedDay ?? today;
  const otherDay = pickedDay && !days.includes(pickedDay) ? pickedDay : "";
  const lastDay = addDaysToDate(today, rules.maxAdvanceDays);
  const qs = (extra: Record<string, string>) => `${base}?${new URLSearchParams({ ...keep, ...extra })}`;
  const whatsappHref = venue.whatsappPhone ? `https://wa.me/${venue.whatsappPhone.replace(/^\+/, "")}?text=${encodeURIComponent(t.whatsappMessage(venue.name))}` : null;

  const largeGroup = partySize !== null && partySize > rules.maxOnlinePartySize;
  const step2 = slot?.available && partySize && pickedDay && time;
  // RES-10: lista de espera de un turno con alguna hora completa.
  const waitShift = !step2 && availability?.status === "ok" && query.espera ? availability.shifts.find((s) => s.shiftId === query.espera && s.slots.some((x) => !x.available)) : undefined;
  const waitTime = waitShift ? (waitShift.slots.find((x) => x.time === time) ?? waitShift.slots.find((x) => !x.available) ?? waitShift.slots[0]!).time : null;
  // RES-20: la casilla de WhatsApp solo en el paso 2, si el local lo ofrece y le queda cupo este mes.
  const whatsappReminder = step2 || waitShift ? (await getWhatsAppOffer(tenant.tenantId, config, now)).open : false;
  // PLT-10: primera capa de información y enlace a la política de privacidad del local.
  const privacy = { info: t.privacyInfo(venue.name || tenant.name, venue.email, venue.phone), href: `${base}/privacidad` };
  // Embebido, lo que sale de la plataforma (WhatsApp) se abre fuera del iframe.
  const external = embed ? ({ target: "_blank", rel: "noopener" } as const) : {};
  const style = brand
    ? ({ ...theme, "--brand": brand.button, "--brand-ink": brand.buttonText, ...(brand.accent ? { "--carta-accent": brand.accent } : {}) } as CSSProperties)
    : theme;
  // El botón principal toma el color de marca; el contorno de foco general (azafrán) no cambia.
  const brandButton = brand ? "[&_.btn-primary]:border-[var(--brand)] [&_.btn-primary]:bg-[var(--brand)] [&_.btn-primary]:text-[var(--brand-ink)] " : "";

  return (
    <div
      id="reservas"
      style={style}
      className={`${embed ? "" : "min-h-dvh "}${brandButton}bg-[var(--carta-bg)] text-[1.0625rem] text-[var(--carta-ink)] [accent-color:var(--carta-ink)]`}
    >
      {embed ? <EmbedResizer targetId="reservas" /> : null}
      <div className="mx-auto flex max-w-xl flex-col gap-6 px-4 py-6 md:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.title(venue.name || tenant.name)}</h1>
          <p className="font-[600] text-[var(--carta-mute)]">{step2 ? t.step2 : waitShift ? t.waitlistStep : t.step1}</p>
        </header>

        <main className="flex flex-col gap-6">
          {step2 ? (
            <BookingForm
              action={bookAction.bind(null, slug)}
              venueName={venue.name}
              date={pickedDay}
              time={time}
              partySize={partySize}
              embed={embed}
              summary={t.summary(t.peopleOption(partySize), dayLabel(pickedDay, today), time)}
              changeHref={qs({ personas: String(partySize), dia: pickedDay })}
              alternativesHref={qs({ personas: String(partySize), dia: pickedDay })}
              policyText={rules.policyText}
              calendarPath={`${base}/calendario`}
              reviewRequest={reviewRequestActive(config)}
              whatsappReminder={whatsappReminder}
              privacy={privacy}
            />
          ) : waitShift && waitTime && partySize && pickedDay ? (
            <BookingForm
              action={waitlistAction.bind(null, slug, waitShift.shiftId)}
              venueName={venue.name}
              date={pickedDay}
              time={waitTime}
              partySize={partySize}
              embed={embed}
              summary={t.waitlistSummary(waitShift.name, t.peopleOption(partySize), dayLabel(pickedDay, today))}
              changeHref={qs({ personas: String(partySize), dia: pickedDay })}
              alternativesHref={qs({ personas: String(partySize), dia: pickedDay })}
              policyText={null}
              calendarPath={`${base}/calendario`}
              waitlist={{ times: waitShift.slots.map((x) => x.time) }}
              reviewRequest={reviewRequestActive(config)}
              whatsappReminder={whatsappReminder}
              privacy={privacy}
            />
          ) : (
            <>
              <form method="get" action={base} className="flex flex-col gap-6" aria-label={t.step1}>
                {Object.entries(keep).map(([name, value]) => (
                  <input key={name} type="hidden" name={name} value={value} />
                ))}
                <fieldset className="flex flex-col gap-3">
                  <legend className="mb-3 text-[1.25rem] font-[750]">{t.people}</legend>
                  <div className="flex flex-wrap gap-2">
                    {Array.from({ length: rules.maxOnlinePartySize }, (_, i) => i + 1).map((n) => (
                      <Chip key={n} name="personas" value={String(n)} checked={(partySize ?? 2) === n}>
                        <span aria-hidden="true">{n}</span>
                        <span className="sr-only">{t.peopleOption(n)}</span>
                      </Chip>
                    ))}
                    <Chip name="personas" value={String(rules.maxOnlinePartySize + 1)} checked={largeGroup}>
                      {t.morePeople(rules.maxOnlinePartySize)}
                    </Chip>
                  </div>
                </fieldset>

                <fieldset className="flex flex-col gap-3">
                  <legend className="mb-3 text-[1.25rem] font-[750]">{t.day}</legend>
                  <div className="flex flex-wrap gap-2">
                    {days.map((date) => (
                      <Chip key={date} name="dia" value={date} checked={!otherDay && selectedDay === date}>
                        <span className="first-letter:uppercase">{chipLabel(date, today)}</span>
                      </Chip>
                    ))}
                    <Chip name="dia" value="otro" checked={Boolean(otherDay)}>
                      {t.otherDay}
                    </Chip>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="other-day" className="text-sm font-[650]">
                      {t.otherDayDate}
                    </label>
                    <input id="other-day" name="fecha" type="date" min={today} max={lastDay} defaultValue={otherDay} className="input w-[12rem]" />
                  </div>
                </fieldset>

                <button type="submit" className="btn btn-primary btn-lg">
                  {t.showTimes}
                </button>
              </form>

              <section aria-live="polite" className="flex flex-col gap-4">
                {largeGroup ? (
                  <div className="flex flex-col gap-3 rounded-2xl border border-[var(--carta-line)] bg-white p-4">
                    <p className="font-[650]">{t.largeGroup(rules.maxOnlinePartySize)}</p>
                    <div className="flex flex-wrap gap-3">
                      {venue.phone ? (
                        <a href={`tel:${venue.phone}`} className="btn">
                          {t.callUs(venue.phone)}
                        </a>
                      ) : null}
                      {whatsappHref ? (
                        <a href={whatsappHref} className="btn" aria-label={t.whatsapp} {...external}>
                          WhatsApp
                        </a>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {limited ? <p className="rounded-xl border-2 border-tomato bg-tomato-soft p-3 text-tomato-ink">{t.rateLimited}</p> : null}
                {availability && availability.status !== "ok" && availability.status !== "large_group" ? (
                  <p className="rounded-2xl border border-[var(--carta-line)] bg-white p-4">
                    {availability.status === "past" ? t.past : availability.status === "too_far" ? t.tooFar(rules.maxAdvanceDays) : t.closed}
                  </p>
                ) : null}
                {time && slot && !slot.available ? <p className="rounded-xl border-2 border-tomato bg-tomato-soft p-3 text-tomato-ink">{t.slotFull}</p> : null}
                {availability?.status === "ok" && partySize && pickedDay ? (
                  <form method="get" action={base} className="flex flex-col gap-5">
                    {Object.entries(keep).map(([name, value]) => (
                      <input key={name} type="hidden" name={name} value={value} />
                    ))}
                    <input type="hidden" name="personas" value={partySize} />
                    <input type="hidden" name="dia" value={pickedDay} />
                    <h2 className="text-[1.25rem] font-[750]">
                      {t.time} <span className="font-[500] text-[var(--carta-mute)] first-letter:uppercase">({t.peopleOption(partySize)}, {dayLabel(pickedDay, today)})</span>
                    </h2>
                    {availability.shifts.every((s) => s.slots.every((x) => !x.available)) ? <p>{t.noTimes}</p> : null}
                    {availability.shifts.map((shift) => (
                      <fieldset key={shift.shiftId} className="flex flex-col gap-2">
                        <legend className="mb-2 font-[650]">{shift.name}</legend>
                        <div className="flex flex-wrap gap-2">
                          {shift.slots.map((s) => (
                            <Chip key={s.time} name="hora" value={s.time} checked={time === s.time && s.available} disabled={!s.available}>
                              {s.available ? s.time : <span aria-label={t.fullLabel(s.time)}>{s.time}</span>}
                            </Chip>
                          ))}
                        </div>
                        {shift.slots.some((x) => !x.available) ? (
                          <a href={qs({ personas: String(partySize), dia: pickedDay, espera: shift.shiftId })} className="link mt-1 self-start">
                            {t.waitlistOffer(shift.name)}
                          </a>
                        ) : null}
                      </fieldset>
                    ))}
                    <button type="submit" className="btn btn-primary btn-lg">
                      {t.continue}
                    </button>
                  </form>
                ) : null}
              </section>
            </>
          )}

          {whatsappHref && !largeGroup ? (
            <p className="text-center">
              {t.whatsappShort}{" "}
              <a href={whatsappHref} className="link" aria-label={t.whatsapp} {...external}>
                WhatsApp
              </a>
            </p>
          ) : null}
        </main>
      </div>
    </div>
  );
}

