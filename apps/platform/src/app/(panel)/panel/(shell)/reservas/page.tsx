import type { Metadata } from "next";
import Link from "next/link";
import { es } from "@/i18n/es";
import { getDayView } from "@/modules/reservations/application/day-view";
import type { DayReservation } from "@/modules/reservations/domain/day-view";
import { slotTimes } from "@/modules/reservations/domain/shifts";
import { staffActionsFor } from "@/modules/reservations/domain/status";
import { addDaysToDate, isLocalDate, localToday } from "@/modules/reservations/domain/time";
import { assignTableAction, staffNotesAction } from "@/modules/reservations/staff-actions";
import { AutoRefresh } from "@/modules/reservations/ui/auto-refresh";
import { ManualReservationForm } from "@/modules/reservations/ui/manual-form";
import { RowActions } from "@/modules/reservations/ui/row-actions";
import { WaitlistActions } from "@/modules/reservations/ui/waitlist-row";
import { WalkInForm } from "@/modules/reservations/ui/walk-in-form";
import { requirePanel } from "@/modules/tenancy/panel";
import { SectionPage } from "@/ui/panel/section-page";

const t = es.reservationsDay;

export const metadata: Metadata = { title: t.metaTitle };
/** La sala siempre lee al momento (RES-08). */
export const dynamic = "force-dynamic";

type Search = { dia?: string };

const longDay = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const formatDay = (date: string) => longDay.format(new Date(`${date}T00:00:00Z`));

const CLOSED = new Set(["COMPLETED", "NO_SHOW", "CANCELLED_BY_CUSTOMER", "CANCELLED_BY_VENUE"]);

function statusClass(status: DayReservation["status"]): string {
  if (status === "PENDING") return "border-saffron bg-saffron/20";
  if (status === "SEATED") return "border-bottle bg-bottle text-bottle-ink";
  if (status === "CONFIRMED") return "border-bottle";
  if (status === "NO_SHOW" || status.startsWith("CANCELLED")) return "border-line text-mute";
  return "border-line";
}

function ReservationRow({ r, tables }: { r: DayReservation; tables: { id: string; label: string; maxSeats: number }[] }) {
  const name = r.name || t.noName;
  const status = t.statusLabels[r.status];
  const closed = CLOSED.has(r.status);
  return (
    <li
      aria-label={t.rowLabel(r.time, name, r.partySize, status)}
      className={`flex flex-col gap-3 px-4 py-4 ${r.status === "PENDING" ? "bg-saffron/10" : ""} ${closed ? "bg-paper" : ""}`}
    >
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-[1.25rem] font-[750] tabular-nums">{r.time}</span>
        <span className="text-[1.125rem] font-[650]">{name}</span>
        <span className="font-[650]">{t.people(r.partySize)}</span>
        <span className={`rounded-full border-2 px-2.5 py-0.5 text-sm font-[650] ${statusClass(r.status)}`}>{status}</span>
        {r.tables.length ? <span className="text-sm font-[650]">{t.tables(r.tables.map((x) => x.label).join(" + "))}</span> : null}
      </div>
      <p className="text-sm text-mute">
        {[t.sourceLabels[r.source], r.phone, r.phone || r.email ? t.visits(r.visitCount, r.noShowCount) : null].filter(Boolean).join(" · ")}
        {r.phone || r.email ? (
          <>
            {" · "}
            <Link href={`/panel/clientes/${r.customerId}`} className="link">
              {t.customerLink}
            </Link>
          </>
        ) : null}
      </p>
      {r.dietaryNotes || r.customerComment || r.staffNotes ? (
        <dl className="grid gap-1 text-sm">
          {r.dietaryNotes ? (
            <div>
              <dt className="inline font-[650]">{t.dietary}: </dt>
              <dd className="inline">{r.dietaryNotes}</dd>
            </div>
          ) : null}
          {r.customerComment ? (
            <div>
              <dt className="inline font-[650]">{t.comment}: </dt>
              <dd className="inline">{r.customerComment}</dd>
            </div>
          ) : null}
          {r.staffNotes ? (
            <div>
              <dt className="inline font-[650]">{t.notes}: </dt>
              <dd className="inline">{r.staffNotes}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <RowActions id={r.id} actions={staffActionsFor(r.status)} name={name} time={r.time} />
      {closed ? null : (
        <details>
          <summary className="link cursor-pointer text-sm" aria-label={t.moreLabel(name, r.time)}>
            {t.more}
          </summary>
          <div className="mt-3 flex flex-col gap-4">
            {tables.length ? (
              <form action={assignTableAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={r.id} />
                <div className="flex flex-col gap-1">
                  <label htmlFor={`table-${r.id}`} className="text-sm font-[650]">
                    {t.table}
                  </label>
                  <select id={`table-${r.id}`} name="tableId" defaultValue={r.tables[0]?.id ?? ""} className="input w-[12rem]">
                    <option value="">{t.noTable}</option>
                    {tables.map((table) => (
                      <option key={table.id} value={table.id}>
                        {table.label} ({table.maxSeats})
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn min-h-11 px-3.5 text-sm">
                  {t.assign}
                </button>
              </form>
            ) : null}
            <form action={staffNotesAction} className="flex flex-col gap-1.5">
              <input type="hidden" name="id" value={r.id} />
              <label htmlFor={`notes-${r.id}`} className="text-sm font-[650]">
                {t.notes}
              </label>
              <textarea id={`notes-${r.id}`} name="notes" rows={2} maxLength={500} defaultValue={r.staffNotes ?? ""} aria-describedby={`notes-${r.id}-hint`} className="input py-2" />
              <p id={`notes-${r.id}-hint`} className="text-[0.8125rem] text-mute">
                {t.notesHint}
              </p>
              <button type="submit" className="btn min-h-11 self-start px-3.5 text-sm">
                {t.saveNotes}
              </button>
            </form>
          </div>
        </details>
      )}
    </li>
  );
}

/** RES-08, RES-09 y RES-10 · Reservas: la vista del día para la sala. Para OWNER y STAFF. */
export default async function ReservationsDayPage({ searchParams }: { searchParams: Promise<Search> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("RESERVATIONS")) return <SectionPage section="reservations" />;

  const query = await searchParams;
  const timezone = panel.venue?.timezone ?? "Europe/Madrid";
  const today = localToday(timezone, new Date());
  const date = query.dia && isLocalDate(query.dia) ? query.dia : today;
  const view = await getDayView(panel.membership.tenantId, date);
  const shiftsById = new Map(view.config.shifts.map((s) => [s.id, s]));
  const dayHref = (d: string) => (d === today ? "/panel/reservas" : `/panel/reservas?dia=${d}`);

  return (
    <SectionPage section="reservations">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <nav aria-label={t.dayNav} className="flex flex-wrap items-end gap-2">
            <Link href={dayHref(addDaysToDate(date, -1))} className="btn min-h-11 px-3.5" aria-label={t.previousDay}>
              <span aria-hidden="true">‹</span>
            </Link>
            <Link href={dayHref(today)} className="btn min-h-11 px-3.5" aria-current={date === today ? "date" : undefined}>
              {t.today}
            </Link>
            <Link href={dayHref(addDaysToDate(date, 1))} className="btn min-h-11 px-3.5" aria-label={t.nextDay}>
              <span aria-hidden="true">›</span>
            </Link>
            <form method="get" action="/panel/reservas" className="flex items-end gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="day-pick" className="text-sm font-[650]">
                  {t.pickDay}
                </label>
                <input id="day-pick" name="dia" type="date" required defaultValue={date} className="input w-[11rem]" />
              </div>
              <button type="submit" className="btn min-h-11 px-3.5">
                {t.showDay}
              </button>
            </form>
          </nav>
          <AutoRefresh renderedAt={new Date().toISOString()} />
        </div>

        <p className="text-[1.25rem] font-[750] first-letter:uppercase">{formatDay(date)}</p>

        <div className="flex flex-wrap gap-3">
          <details className="w-full max-w-[40rem] rounded-2xl border border-line bg-white open:p-5 [&:not([open])]:border-0 [&:not([open])]:bg-transparent">
            <summary className="btn btn-primary cursor-pointer list-none">{t.manual.open}</summary>
            <div className="mt-4">
              <ManualReservationForm date={date < today ? today : date} today={today} />
            </div>
          </details>
          {date === today ? (
            <details className="w-full max-w-[40rem] rounded-2xl border border-line bg-white open:p-5 [&:not([open])]:border-0 [&:not([open])]:bg-transparent">
              <summary className="btn cursor-pointer list-none">{t.walkIn.open}</summary>
              <div className="mt-4">
                <WalkInForm />
              </div>
            </details>
          ) : null}
        </div>

        {view.pending > 0 ? (
          <p role="status" className="rounded-xl border-2 border-saffron bg-saffron/20 p-3 font-[650]">
            {t.pending(view.pending)}
          </p>
        ) : null}

        {view.config.shifts.length === 0 ? <p className="max-w-[60ch] rounded-2xl border border-line bg-white p-5">{t.noShifts}</p> : null}
        {view.groups.length === 0 && view.config.shifts.length > 0 ? <p className="text-mute">{t.empty}</p> : null}

        {view.groups.map((group) => (
          <section key={group.shiftId} aria-labelledby={`shift-${group.shiftId}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`shift-${group.shiftId}`} className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
                {group.name}
              </h2>
              <p className="font-[650]">
                <span className="sr-only">{t.totalsLabel}: </span>
                {t.totals(group.totals.reservations, group.totals.covers, group.totals.seatedCovers)}
              </p>
            </div>
            <ul aria-label={t.shiftList(group.name)} className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
              {group.reservations.map((r) => (
                <ReservationRow key={r.id} r={r} tables={view.tables} />
              ))}
            </ul>
          </section>
        ))}

        <section aria-labelledby="waitlist-title" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="waitlist-title" className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
              {t.waitlist.title}
            </h2>
            <p className="max-w-[62ch] text-mute">{t.waitlist.intro}</p>
          </div>
          {view.waitlist.length === 0 ? (
            <p className="text-mute">{t.waitlist.empty}</p>
          ) : (
            <ul aria-label={t.waitlist.title} className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
              {view.waitlist.map((r) => {
                const shift = shiftsById.get(r.shiftId);
                const name = r.name || t.noName;
                return (
                  <li key={r.id} className="flex flex-col gap-3 px-4 py-4">
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <span className="text-[1.125rem] font-[650]">{name}</span>
                      <span className="font-[650]">{t.people(r.partySize)}</span>
                      <span className="text-mute">{t.waitlist.wants(r.shiftName, r.time)}</span>
                    </div>
                    <p className="text-sm text-mute">{[r.phone, r.email].filter(Boolean).join(" · ")}</p>
                    {r.customerComment ? (
                      <p className="text-sm">
                        <span className="font-[650]">{t.comment}: </span>
                        {r.customerComment}
                      </p>
                    ) : null}
                    <WaitlistActions id={r.id} name={name} time={r.time} times={shift ? slotTimes(shift) : [r.time]} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </SectionPage>
  );
}
