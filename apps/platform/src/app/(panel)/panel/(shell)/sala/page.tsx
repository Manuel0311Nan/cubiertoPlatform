import type { Metadata } from "next";
import Link from "next/link";
import { floorView as t } from "@/i18n/es-plano";
import { reservationsDay } from "@/i18n/es-sala";
import { getFloorView } from "@/modules/reservations/application/floor-view";
import { staffActionsFor } from "@/modules/reservations/domain/status";
import { isLocalDate } from "@/modules/reservations/domain/time";
import { assignTableAction } from "@/modules/reservations/staff-actions";
import { AutoRefresh } from "@/modules/reservations/ui/auto-refresh";
import { FloorLegend, FloorPlan, smallestSide, stateDetail } from "@/modules/reservations/ui/floor-plan";
import { RowActions } from "@/modules/reservations/ui/row-actions";
import { requirePanel } from "@/modules/tenancy/panel";
import { FLOOR_PATH as SETUP_PATH } from "@/modules/venue/domain/floor";
import { FloorZoom } from "@/modules/venue/ui/floor-zoom";
import { SectionPage } from "@/ui/panel/section-page";
import { SubmitButton } from "@/ui/forms/submit-button";

export const metadata: Metadata = { title: t.metaTitle };
/** La sala siempre lee al momento (RES-08, RES-21). */
export const dynamic = "force-dynamic";

const PATH = "/panel/sala";
type Search = {
  dia?: string;
  turno?: string;
  hora?: string;
  zona?: string;
  mesa?: string;
  foto?: string;
};

const STATE_BADGE = {
  occupied: "border-bottle bg-bottle text-bottle-ink",
  arriving: "border-saffron bg-saffron",
  later: "border-ink border-dashed bg-white",
  free: "border-line bg-white",
} as const;

/** RES-21 · Sala: las mesas sobre la foto del local, libres u ocupadas en el turno y la hora elegidos. */
export default async function FloorPage({ searchParams }: { searchParams: Promise<Search> }) {
  const panel = await requirePanel();
  const params = await searchParams;
  if (!panel.modules.includes("RESERVATIONS")) return <SectionPage section="floor" />;

  const view = await getFloorView(panel.membership.tenantId, {
    date: params.dia && isLocalDate(params.dia) ? params.dia : null,
    shiftId: params.turno,
    time: params.hora,
  });
  const isOwner = panel.membership.role === "OWNER";
  const zone = view.plan.zones.find((z) => z.id === params.zona) ?? view.plan.zones[0];
  const placements = new Map(view.plan.tables.map((table) => [table.id, table]));
  const selection = view.selection;

  const href = (change: Partial<Search>) => {
    const query = new URLSearchParams();
    const merged: Search = {
      dia: view.date,
      turno: selection?.shift.id,
      hora: selection?.time,
      zona: zone?.id,
      foto: params.foto === "1" ? "1" : undefined,
      ...change,
    };
    for (const [key, value] of Object.entries(merged)) if (value) query.set(key, value);
    return `${PATH}?${query.toString()}`;
  };

  const selected = params.mesa ? view.tables.find((table) => table.id === params.mesa) : undefined;
  const selectedBookings = selected ? view.shiftBookings.filter((b) => b.tableIds.includes(selected.id)) : [];
  const withoutTable = view.shiftBookings.filter((b) => b.tableIds.length === 0 && ["PENDING", "CONFIRMED", "SEATED"].includes(b.status));
  const zoneTables = zone ? view.tables.filter((table) => table.floorZoneId === zone.id) : [];
  const otherTables = view.tables.filter((table) => table.floorZoneId !== zone?.id);
  const showPhoto = params.foto === "1" && Boolean(zone?.photo);

  return (
    <SectionPage section="floor">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <form method="get" action={PATH} className="flex flex-wrap items-end gap-2">
            {zone ? <input type="hidden" name="zona" value={zone.id} /> : null}
            {showPhoto ? <input type="hidden" name="foto" value="1" /> : null}
            <div className="flex flex-col gap-1">
              <label htmlFor="floor-day" className="text-sm font-[650]">
                {t.pickDay}
              </label>
              <input id="floor-day" name="dia" type="date" required defaultValue={view.date} className="input w-[11rem]" />
            </div>
            {view.shifts.length > 1 ? (
              <div className="flex flex-col gap-1">
                <label htmlFor="floor-shift" className="text-sm font-[650]">
                  {t.pickShift}
                </label>
                <select id="floor-shift" name="turno" defaultValue={selection?.shift.id} className="input w-[10rem]">
                  {view.shifts.map((shift) => (
                    <option key={shift.id} value={shift.id}>
                      {shift.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <button type="submit" className="btn min-h-11 px-3.5">
              {t.show}
            </button>
            {view.date !== view.today ? (
              <Link href={`${PATH}${zone ? `?zona=${zone.id}` : ""}`} className="btn min-h-11 px-3.5">
                {t.today}
              </Link>
            ) : null}
          </form>
          <AutoRefresh renderedAt={new Date().toISOString()} />
        </div>

        {selection ? (
          <nav aria-label={t.timesLabel} className="flex flex-col gap-2">
            <p className="text-[1.25rem] font-[750]">{selection.shift.name}</p>
            <ul className="flex flex-wrap gap-1.5">
              {selection.times.map((time) => (
                <li key={time}>
                  <Link
                    href={href({ hora: time })}
                    aria-current={time === selection.time ? "true" : undefined}
                    className="inline-flex min-h-11 items-center rounded-full border-2 border-line px-3.5 font-[650] tabular-nums no-underline aria-[current=true]:border-ink aria-[current=true]:bg-ink aria-[current=true]:text-paper"
                  >
                    {time}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : (
          <p className="max-w-[60ch] rounded-2xl border border-line bg-white p-5">{t.noShifts}</p>
        )}

        {!zone ? (
          <div className="flex max-w-[40rem] flex-col gap-2 rounded-2xl border border-line bg-white p-5">
            <p className="font-[650]">{t.noZones}</p>
            <p>{isOwner ? t.noZonesOwner : t.noZonesStaff}</p>
            {isOwner ? (
              <Link href={SETUP_PATH} className="btn btn-primary self-start">
                {t.setupLink}
              </Link>
            ) : null}
          </div>
        ) : null}

        {zone && selection ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {view.plan.zones.length > 1 ? (
              <nav aria-label={t.zonesLabel} className="flex flex-wrap gap-2">
                {view.plan.zones.map((z) => (
                  <Link
                    key={z.id}
                    href={href({ zona: z.id, mesa: undefined })}
                    aria-current={z.id === zone.id ? "page" : undefined}
                    className="btn min-h-11 px-3.5 aria-[current=page]:border-bottle aria-[current=page]:bg-bottle aria-[current=page]:text-bottle-ink"
                  >
                    {z.name}
                  </Link>
                ))}
              </nav>
            ) : (
              <span />
            )}
            {zone.photo ? (
              <Link href={href({ foto: showPhoto ? undefined : "1" })} className="link px-1 py-2.5 text-sm">
                {showPhoto ? t.photoHide : t.photoShow}
              </Link>
            ) : null}
          </div>
        ) : null}

        {selection && (zone || view.tables.length) ? (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
            <div className="flex min-w-0 flex-col gap-3">
              {zone ? (
                <>
                  <FloorZoom
                    toolbar={<FloorLegend />}
                    canvas={zone.canvas}
                    smallestTableSide={smallestSide(zoneTables, placements)}
                    label={t.planLabel(zone.name, selection.time)}
                  >
                    <FloorPlan
                      zone={zone}
                      tables={zoneTables}
                      placements={placements}
                      time={selection.time}
                      selectedId={selected?.id ?? null}
                      showPhoto={showPhoto}
                      hrefFor={(id) => `${href({ mesa: id })}#mesa`}
                    />
                  </FloorZoom>
                </>
              ) : null}
            </div>

            <aside aria-label={t.sideLabel} className="flex flex-col gap-4">
              {view.totals ? (
                <section aria-labelledby="totals-title" className="flex flex-col gap-1 text-sm">
                  <h2 id="totals-title" className="font-[750]">
                    {t.at(selection.time)}
                  </h2>
                  <p className="text-mute">{t.totals(view.totals.tablesInUse, view.totals.seatedCovers, view.totals.arrivingSoon)}</p>
                </section>
              ) : null}
              {selected ? (
                <section id="mesa" aria-labelledby="mesa-title" className="flex scroll-mt-4 flex-col gap-3 rounded-[14px] border-2 border-bottle bg-tile p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 id="mesa-title" className="flex flex-col items-start gap-1.5 text-[1.25rem] leading-tight font-[750] tracking-[-0.02em]">
                      {t.tableTitle(selected.label)}
                      <span className={`rounded-full border-2 px-2.5 py-0.5 text-sm font-[650] tracking-normal ${STATE_BADGE[selected.status.state]}`}>
                        {t.states[selected.status.state]}
                      </span>
                    </h2>
                    <Link href={href({ mesa: undefined })} className="link">
                      {t.close}
                    </Link>
                  </div>
                  {selectedBookings.length === 0 ? (
                    <p className="text-mute">{t.tableEmpty}</p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-line">
                      {selectedBookings.map((b) => {
                        const name = b.name || t.noName;
                        return (
                          <li key={b.id} className="flex flex-col gap-2 py-3">
                            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                              <span className="text-[1.125rem] font-[750] tabular-nums">{b.time}</span>
                              <span className="font-[650]">{name}</span>
                              <span>{t.people(b.partySize)}</span>
                              <span className="text-sm text-mute">{reservationsDay.statusLabels[b.status]}</span>
                            </div>
                            {b.staffNotes ? (
                              <p className="text-sm">
                                <span className="font-[650]">{t.notes}: </span>
                                {b.staffNotes}
                              </p>
                            ) : null}
                            <RowActions id={b.id} actions={staffActionsFor(b.status)} name={name} time={b.time} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ) : null}

              {!selected && zone ? <p className="rounded-[14px] bg-tile p-4 text-mute">{t.pickHint}</p> : null}
              {selection ? (
                <section aria-labelledby="no-table-title" className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1">
                    <h2 id="no-table-title" className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
                      {t.noTableTitle}
                    </h2>
                    <p className="text-mute">{withoutTable.length ? t.noTableIntro : t.noTableEmpty}</p>
                  </div>
                  {withoutTable.length ? (
                    <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
                      {withoutTable.map((b) => {
                        const name = b.name || t.noName;
                        return (
                          <li key={b.id} className="flex flex-wrap items-end justify-between gap-3 px-4 py-3">
                            <p className="flex flex-wrap items-baseline gap-x-3">
                              <span className="font-[750] tabular-nums">{b.time}</span>
                              <span className="font-[650]">{name}</span>
                              <span>{t.people(b.partySize)}</span>
                            </p>
                            {view.tables.length ? (
                              <form action={assignTableAction} className="flex items-end gap-2">
                                <input type="hidden" name="id" value={b.id} />
                                <div className="flex flex-col gap-1">
                                  <label htmlFor={`assign-${b.id}`} className="sr-only">
                                    {t.assignLabel(name, b.time)}
                                  </label>
                                  <select id={`assign-${b.id}`} name="tableId" required defaultValue="" className="input w-[11rem]">
                                    <option value="" disabled>
                                      {t.chooseTable}
                                    </option>
                                    {view.tables.map((table) => (
                                      <option key={table.id} value={table.id}>
                                        {table.label} ({table.maxSeats}) · {t.states[table.status.state]}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <SubmitButton className="btn min-h-11 px-3.5" pendingLabel={reservationsDay.actions.working}>
                                  {t.assign}
                                </SubmitButton>
                              </form>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </section>
              ) : null}
            </aside>
          </div>
        ) : null}

        {selection && view.tables.length ? (
          <section aria-labelledby="tables-title" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 id="tables-title" className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
                {t.listTitle}
              </h2>
              <p className="text-mute">{t.listIntro}</p>
            </div>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2">
              {[...zoneTables, ...otherTables].map((table) => {
                const zoneName = view.plan.zones.find((z) => z.id === table.floorZoneId)?.name;
                const detail = stateDetail(table);
                return (
                  <li key={table.id}>
                    <Link
                      href={`${href({ mesa: table.id, zona: table.floorZoneId ?? zone?.id })}#mesa`}
                      aria-current={table.id === selected?.id ? "true" : undefined}
                      className="flex h-full flex-col gap-1 rounded-xl border border-line bg-white p-3 no-underline aria-[current=true]:border-2 aria-[current=true]:border-bottle"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="font-[750]">
                          {t.tableTitle(table.label)}{" "}
                          <span className="font-normal text-mute">
                            {table.floorLabel ? `(${table.floorLabel}) ` : ""}· {table.maxSeats}
                          </span>
                        </span>
                        <span className={`rounded-full border-2 px-2 py-0.5 text-xs font-[650] ${STATE_BADGE[table.status.state]}`}>
                          {t.states[table.status.state]}
                        </span>
                      </span>
                      <span className="text-sm text-mute">{[zoneName ?? t.unplaced, detail].filter(Boolean).join(" · ")}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </SectionPage>
  );
}
