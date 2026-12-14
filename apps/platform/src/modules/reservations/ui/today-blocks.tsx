import Link from "next/link";
import { today as t } from "@/i18n/es-hoy";
import type { TodayArrival, TodayReservations } from "../application/today";
import { staffActionsFor } from "../domain/status";
import { occupancyPercent, type ShiftSummary } from "../domain/today";
import { addDaysToDate, toLocal } from "../domain/time";
import { RowActions } from "./row-actions";

/**
 * PLT-13 · los bloques de reservas de Hoy: turnos, llegan pronto y reservas por confirmar.
 * Componentes de servidor; las acciones de un toque son las de la sala (RES-08), que funcionan sin JavaScript.
 */

const DAY_PATH = "/panel/reservas";
const FLOOR_VIEW_PATH = "/panel/sala";

export const dayHref = (date: string, today: string) => (date === today ? DAY_PATH : `${DAY_PATH}?dia=${date}`);

function ShiftCard({ shift, href, timezone }: { shift: ShiftSummary; href: string; timezone: string }) {
  const percent = occupancyPercent(shift.peakCovers, shift.maxConcurrentCovers);
  const details = [
    t.shifts.reservations(shift.reservations),
    shift.seatedCovers > 0 ? t.shifts.seated(shift.seatedCovers) : null,
    shift.withoutTable > 0 ? t.shifts.withoutTable(shift.withoutTable) : null,
    shift.waitlist > 0 ? t.shifts.waitlist(shift.waitlist) : null,
  ].filter(Boolean);
  return (
    <Link
      href={href}
      aria-label={`${t.shifts.open(shift.name)}: ${shift.covers} ${t.shifts.covers(shift.covers)}`}
      className={`flex flex-col gap-2.5 rounded-2xl border border-line bg-white p-4 no-underline hover:border-ink md:p-5 ${shift.closed ? "opacity-70" : ""}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[1.125rem] font-[750] md:text-[1.25rem]">{shift.name}</span>
        <span className="text-sm text-mute tabular-nums">
          {shift.closed ? t.shifts.closed : `${shift.firstSeating}–${shift.lastSeating}`}
        </span>
      </div>
      <span>
        <b className="text-[2rem] leading-none font-[750] tracking-[-0.03em] tabular-nums">{shift.covers}</b>{" "}
        <span className="text-mute">{t.shifts.covers(shift.covers)}</span>
      </span>
      {shift.maxConcurrentCovers > 0 ? (
        <>
          {/* La barra es decorativa: el texto de debajo dice lo mismo (personas a la vez frente al aforo). */}
          <div aria-hidden="true" className="h-2 overflow-clip rounded-full bg-tile">
            <div className={`h-full rounded-full ${percent >= 85 ? "bg-saffron" : "bg-bottle"}`} style={{ width: `${percent}%` }} />
          </div>
          <span className="text-sm text-mute">
            {t.shifts.peak(shift.peakCovers, shift.maxConcurrentCovers, shift.peakAt ? toLocal(shift.peakAt, timezone).time : null)}
          </span>
        </>
      ) : null}
      <span className="text-sm">{details.join(" · ")}</span>
    </Link>
  );
}

export function TodayShifts({ data, timezone }: { data: TodayReservations; timezone: string }) {
  if (!data.hasShifts) {
    return (
      <div className="flex max-w-[60ch] flex-col gap-2 rounded-2xl border border-line bg-white p-5">
        <p>{t.noShifts}</p>
        <Link href="/panel/ajustes/reservas" className="link self-start">
          {t.noShiftsLink}
        </Link>
      </div>
    );
  }
  if (data.shifts.length === 0) {
    return <p className="rounded-2xl border border-line bg-white p-5">{data.schedule.closedAllDay ? t.closedAllDay : t.noShiftsToday}</p>;
  }
  const base = dayHref(data.date, data.today);
  return (
    <section aria-label={t.shifts.title} className="grid gap-3 sm:grid-cols-2 md:gap-5">
      {data.shifts.map((shift) => (
        <ShiftCard key={shift.shiftId} shift={shift} href={`${base}#shift-${shift.shiftId}`} timezone={timezone} />
      ))}
    </section>
  );
}

function ArrivalRow({ r }: { r: TodayArrival }) {
  const name = r.name || "Sin nombre";
  const notes = [
    r.dietaryNotes ? `${t.arriving.dietary}: ${r.dietaryNotes}` : null,
    r.customerComment ? `${t.arriving.comment}: ${r.customerComment}` : null,
    r.staffNotes ? `${t.arriving.notes}: ${r.staffNotes}` : null,
  ].filter((n): n is string => Boolean(n));
  const actions = staffActionsFor(r.status).filter((a) => a === "seat" || a === "confirm");
  return (
    <li className="flex items-start gap-3 py-3 md:gap-4">
      <span className="w-12 shrink-0 text-[1.125rem] md:w-14 font-[750] tabular-nums md:text-[1.1875rem]">{r.time}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-[650]">
          {name}
          {r.late ? <span className="ml-2 rounded-full bg-tomato-soft px-2 py-0.5 text-[0.8125rem] font-[650] text-tomato-ink">{t.arriving.late}</span> : null}
          {r.status === "PENDING" ? <span className="ml-2 rounded-full bg-saffron/25 px-2 py-0.5 text-[0.8125rem] font-[650]">{t.arriving.pending}</span> : null}
        </span>
        <span className="text-sm text-mute">{t.arriving.detail(r.partySize, r.tables)}</span>
        {notes.map((note) => (
          <span key={note} className="self-start rounded-md bg-saffron/20 px-2 py-0.5 text-sm">
            {note}
          </span>
        ))}
      </div>
      <div className="shrink-0">
        <RowActions id={r.id} actions={actions} name={name} time={r.time} />
      </div>
    </li>
  );
}

export function TodayArrivals({ data }: { data: TodayReservations }) {
  return (
    <section aria-labelledby="today-arriving" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="today-arriving" className="text-[1.375rem] leading-tight font-[750] tracking-[-0.02em] md:text-[1.5rem]">
          {t.arriving.title}
        </h2>
        <span className="flex gap-4">
          <Link href={dayHref(data.date, data.today)} className="link py-1">
            {t.arriving.reservationsLink}
          </Link>
          <Link href={FLOOR_VIEW_PATH} className="link py-1">
            {t.arriving.floorLink}
          </Link>
        </span>
      </div>
      {data.arriving.length === 0 ? (
        <p className="border-t-2 border-ink pt-3 text-mute">{t.arriving.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-t-2 border-ink">
          {data.arriving.map((r) => (
            <ArrivalRow key={r.id} r={r} />
          ))}
        </ul>
      )}
    </section>
  );
}

const shortDay = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function dayLabel(date: string, today: string): string {
  if (date === today) return t.pending.todayLabel;
  if (date === addDaysToDate(today, 1)) return t.pending.tomorrowLabel;
  const label = shortDay.format(new Date(`${date}T00:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "Pendiente de ti": reservas por confirmar de hoy en adelante. Null si no hay ninguna. */
export function TodayPendingReservations({ data }: { data: TodayReservations }) {
  const { total, first } = data.pending;
  if (total === 0) return null;
  return (
    <li className="flex flex-col gap-1.5 rounded-2xl border-2 border-saffron bg-white p-4">
      <b>{t.pending.reservations(total)}</b>
      <ul className="text-sm text-mute">
        {first.map((p) => (
          <li key={p.id}>{t.pending.item(dayLabel(p.date, data.today), p.time, p.name, p.partySize)}</li>
        ))}
        {total > first.length ? <li>{t.pending.more(total - first.length)}</li> : null}
      </ul>
      <Link href={dayHref(first[0]?.date ?? data.today, data.today)} className="link self-start py-1 text-sm">
        {t.pending.review}
      </Link>
    </li>
  );
}
