import { floorView as t } from "@/i18n/es-plano";
import type { FloorZoneView, FloorTableView } from "@/modules/venue/application/floor";
import { fitTableLabel } from "@/modules/venue/domain/floor";
import { floorName } from "@/modules/venue/domain/tables";
import { TableChairs } from "@/modules/venue/ui/floor-chairs";
import type { TableState } from "../domain/floor-status";
import type { FloorViewTable } from "../application/floor-view";

/**
 * RES-21 · la sala dibujada como en la demo de la web (SVG del servidor, sin JavaScript): muro, sillas y
 * colores de estado; la foto del local solo si se pide. Cada mesa es un enlace con
 * nombre completo ("Mesa 5, 4 plazas, ocupada, Marta 21:00, 4 personas") que abre su ficha. El estado se
 * ve por color y por texto.
 */

/** Colores de la demo de la web: libre en blanco, llega pronto en azafrán claro, ocupada en verde botella. */
const TOP: Record<TableState, string> = {
  occupied: "fill-bottle stroke-bottle",
  arriving: "fill-[color-mix(in_srgb,var(--saffron)_35%,white)] stroke-saffron",
  later: "fill-white stroke-mute",
  free: "fill-white stroke-mute",
};

const CHAIRS: Record<TableState, string> = {
  occupied: "fill-[color-mix(in_srgb,var(--bottle)_55%,var(--line))]",
  arriving: "fill-line",
  later: "fill-line",
  free: "fill-line",
};

const TEXT: Record<TableState, string> = {
  occupied: "fill-bottle-ink",
  arriving: "fill-ink",
  later: "fill-ink",
  free: "fill-ink",
};

export function stateDetail(table: FloorViewTable): string | null {
  const booking = table.status.booking;
  return booking ? t.bookingShort(booking.name || t.noName, booking.time, booking.partySize) : null;
}

/** Lado menor de la mesa más pequeña colocada, para que el tamaño en pantalla no baje de 44 px. */
export function smallestSide(tables: FloorViewTable[], placements: Map<string, FloorTableView>): number {
  const sides = tables
    .map((table) => placements.get(table.id))
    .filter((p) => p && p.x !== null)
    .map((p) => Math.min(p!.width, p!.height));
  return sides.length ? Math.min(...sides) : 0;
}

export function FloorPlan({
  zone,
  tables,
  placements,
  time,
  selectedId,
  showPhoto,
  hrefFor,
}: {
  zone: FloorZoneView;
  tables: FloorViewTable[];
  placements: Map<string, FloorTableView>;
  time: string;
  selectedId: string | null;
  /** La foto del local de fondo ("Ver la foto"); por defecto, el dibujo como en la web. */
  showPhoto: boolean;
  hrefFor: (tableId: string) => string;
}) {
  const { canvas } = zone;
  const wall = 3;
  return (
    <svg viewBox={`0 0 ${canvas.width} ${canvas.height}`} className="block h-full w-full" role="group" aria-label={t.planLabel(zone.name, time)}>
      {/* El local: suelo claro y muro oscuro, como en la web. */}
      <rect x={wall / 2} y={wall / 2} width={canvas.width - wall} height={canvas.height - wall} rx={18} className="fill-paper stroke-ink" strokeWidth={wall} />
      {showPhoto && zone.photo ? (
        <>
          <image href={zone.photo.url} x={0} y={0} width={canvas.width} height={canvas.height} preserveAspectRatio="none" />
          {/* Atenuada: lo que importa son las mesas. */}
          <rect x={0} y={0} width={canvas.width} height={canvas.height} className="fill-paper" opacity={0.45} />
        </>
      ) : null}
      <text x={28} y={44} fontSize={24} fontWeight={700} className="fill-mute" aria-hidden="true">
        {zone.name}
      </text>
      {tables.map((table) => {
        const p = placements.get(table.id);
        if (!p || p.x === null || p.y === null) return null;
        const state = table.status.state;
        const booking = table.status.booking;
        const selected = table.id === selectedId;
        const side = Math.min(p.width, p.height);
        // Nombre corto si lo hay; si aun así no cabe, letra más pequeña y "…" (el completo en el título y la ficha).
        const name = fitTableLabel(floorName(table), p, Math.max(15, Math.min(28, side / 2.9)));
        const font = name.fontSize;
        const small = Math.max(12, Math.min(19, side / 4.6));
        const caption = state === "free" ? t.states.free : (booking?.time ?? "");
        const shapeClass = `shape ${TOP[state]} ${selected ? "stroke-ink!" : ""}`;
        const shapeProps = { strokeWidth: selected ? 6 : 2.5, strokeDasharray: state === "later" ? "9 6" : undefined };
        return (
          <a
            key={table.id}
            href={hrefFor(table.id)}
            aria-label={t.tableName(table.label, table.maxSeats, t.states[state].toLowerCase(), stateDetail(table))}
            aria-current={selected ? "true" : undefined}
            className="outline-none [&:focus-visible_.shape]:stroke-saffron! [&:focus-visible_.shape]:[stroke-width:8] [&:hover_.shape]:stroke-ink!"
          >
            {name.text !== table.label ? <title>{t.tableTitle(table.label)}</title> : null}
            <g transform={`translate(${p.x} ${p.y}) rotate(${p.rotation})`}>
              <TableChairs table={p} seats={table.maxSeats} className={CHAIRS[state]} />
              {p.shape === "ROUND" ? (
                <ellipse cx={0} cy={0} rx={p.width / 2} ry={p.height / 2} className={shapeClass} {...shapeProps} />
              ) : (
                <rect x={-p.width / 2} y={-p.height / 2} width={p.width} height={p.height} rx={8} className={shapeClass} {...shapeProps} />
              )}
              <g transform={`rotate(${-p.rotation})`} className={TEXT[state]}>
                <text textAnchor="middle" dominantBaseline="central" y={-small * 0.5} fontSize={font} fontWeight={750}>
                  {name.text}
                </text>
                <text textAnchor="middle" dominantBaseline="central" y={font * 0.62} fontSize={small} fontWeight={600} opacity={state === "free" ? 0.7 : 1}>
                  {caption}
                </text>
              </g>
            </g>
          </a>
        );
      })}
    </svg>
  );
}

/** Leyenda: el mismo dibujo que en el plano, con su nombre. */
export function FloorLegend() {
  const states: TableState[] = ["free", "later", "arriving", "occupied"];
  return (
    <ul aria-label={t.legendLabel} className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {states.map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <rect x="2" y="2" width="16" height="16" rx="4" className={TOP[state]} strokeWidth="2" strokeDasharray={state === "later" ? "4 2" : undefined} />
          </svg>
          {t.states[state]}
        </li>
      ))}
    </ul>
  );
}
