import type { Metadata } from "next";
import { es } from "@/i18n/es";
import { getTodayMenu } from "@/modules/menu/application/today";
import { TodayMenuStatus, TodaySoldOut } from "@/modules/menu/ui/today-blocks";
import { getTodayReservations } from "@/modules/reservations/application/today";
import { AutoRefresh } from "@/modules/reservations/ui/auto-refresh";
import { ManualReservationForm } from "@/modules/reservations/ui/manual-form";
import { TodayArrivals, TodayPendingReservations, TodayShifts } from "@/modules/reservations/ui/today-blocks";
import { WalkInForm } from "@/modules/reservations/ui/walk-in-form";
import { getTenantSlug } from "@/modules/tenancy/application/panel-data";
import { requirePanel } from "@/modules/tenancy/panel";

const t = es.today;

export const metadata: Metadata = { title: t.metaTitle };
/** Hoy lee siempre al momento, como la sala (RES-08). */
export const dynamic = "force-dynamic";

const longDay = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const formatDay = (date: string) => {
  const label = longDay.format(new Date(`${date}T00:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
};

/**
 * PLT-13 · Hoy (D6/M11): la portada del panel. Turnos y llegadas con Reservas; lo agotado y el
 * estado de la carta con Carta; lo que espera una decisión. Para OWNER y STAFF; el local sale de la sesión.
 */
export default async function TodayPage() {
  const panel = await requirePanel();
  const tenantId = panel.membership.tenantId;
  const timezone = panel.venue?.timezone ?? "Europe/Madrid";
  const hasReservations = panel.modules.includes("RESERVATIONS");
  const hasMenu = panel.modules.includes("MENU");
  const isOwner = panel.membership.role === "OWNER";
  const now = new Date();

  const [reservations, menu, slug] = await Promise.all([
    hasReservations ? getTodayReservations(tenantId, now) : null,
    hasMenu ? getTodayMenu(tenantId, timezone, now) : null,
    hasMenu ? getTenantSlug(tenantId) : null,
  ]);

  const localNow = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const date = reservations?.date ?? localNow;
  const openShifts = reservations?.shifts.filter((s) => !s.closed) ?? [];
  const pendingCount = reservations?.pending.total ?? 0;
  // Con reservas, las llegadas ocupan la columna ancha y el resto va a la derecha (D6); sin ellas, dos columnas iguales.
  const withArrivals = Boolean(reservations?.hasShifts);
  const place = (desktop: string) => (withArrivals ? desktop : "");

  return (
    <div className="flex flex-col gap-6 md:gap-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em] md:text-[2.5rem]">
            <span className="sr-only">{es.panel.sections.today.name}, </span>
            {formatDay(date)}
          </h1>
          {reservations && reservations.date !== reservations.today ? <p className="text-mute">{t.lateNight(formatDay(date).toLowerCase())}</p> : null}
          {openShifts.length ? (
            <p className="text-[1.0625rem] text-mute">{t.schedule(openShifts.map((s) => ({ name: s.name, from: s.firstSeating, to: s.lastSeating })))}</p>
          ) : null}
        </div>
        {hasReservations ? <AutoRefresh renderedAt={now.toISOString()} /> : null}
      </div>

      {panel.modules.length === 0 ? <p className="max-w-[60ch] rounded-2xl border border-line bg-white p-5">{es.panel.todayNoModules}</p> : null}

      {reservations ? (
        <>
          <TodayShifts data={reservations} timezone={timezone} />
          {reservations.hasShifts ? (
            <div className="flex flex-wrap gap-3">
              <details className="max-w-[40rem] rounded-2xl border border-line bg-white open:w-full open:p-5 [&:not([open])]:border-0 [&:not([open])]:bg-transparent">
                <summary className="btn btn-primary cursor-pointer list-none">{t.newReservation}</summary>
                <div className="mt-4">
                  <ManualReservationForm date={reservations.today} today={reservations.today} />
                </div>
              </details>
              <details className="max-w-[40rem] rounded-2xl border border-line bg-white open:w-full open:p-5 [&:not([open])]:border-0 [&:not([open])]:bg-transparent">
                <summary className="btn cursor-pointer list-none">{t.walkIn}</summary>
                <div className="mt-4">
                  <WalkInForm />
                </div>
              </details>
            </div>
          ) : null}
        </>
      ) : null}

      {reservations || menu ? (
        <div className={`grid items-start gap-6 md:gap-x-8 ${withArrivals ? "md:grid-cols-[1.5fr_1fr] md:grid-rows-[auto_auto_1fr]" : "md:grid-cols-2"}`}>
          {/* En móvil, lo pendiente va antes que las llegadas (M11); en ordenador, a la derecha (D6). */}
          <section aria-labelledby="today-pending" className={`flex flex-col gap-2 ${place("md:col-start-2 md:row-start-1")}`}>
            <h2 id="today-pending" className="text-[1.375rem] leading-tight font-[750] tracking-[-0.02em] md:text-[1.5rem]">
              {t.pending.title}
            </h2>
            {pendingCount === 0 ? (
              <p className="text-mute">{t.pending.empty}</p>
            ) : (
              <ul className="flex flex-col gap-2">{reservations ? <TodayPendingReservations data={reservations} /> : null}</ul>
            )}
          </section>
          {reservations?.hasShifts ? (
            <div className="md:col-start-1 md:row-span-3 md:row-start-1">
              <TodayArrivals data={reservations} />
            </div>
          ) : null}
          {menu ? (
            <>
              {/* Sin ninguna carta no hay nada que agotar: primero, cómo crearla. */}
              {menu.total > 0 ? (
                <div className={place("md:col-start-2 md:row-start-2")}>
                  <TodaySoldOut menu={menu} />
                </div>
              ) : null}
              <div className={withArrivals ? "md:col-start-2 md:row-start-3" : "order-first"}>
                <TodayMenuStatus menu={menu} slug={slug} isOwner={isOwner} />
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
