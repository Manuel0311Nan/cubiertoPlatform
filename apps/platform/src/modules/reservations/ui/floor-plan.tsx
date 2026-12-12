import { floorView as t } from "@/i18n/es-plano";
import type { FloorZoneView, FloorTableView } from "@/modules/venue/application/floor";
import { fitTableLabel } from "@/modules/venue/domain/floor";
import { floorName } from "@/modules/venue/domain/tables";
import type { TableState } from "../domain/floor-status";
import type { FloorViewTable } from "../application/floor-view";

/**
 * RES-21 · la sala dibujada sobre la foto (SVG del servidor, sin JavaScript). Cada mesa es un enlace con
 * nombre completo ("Mesa 5, 4 plazas, ocupada, Marta 21:00, 4 personas") que abre su ficha. El estado se
 * ve por color y por texto.
 */

const FILL: Record<TableState, string> = {
  occupied: "fill-bottle",
  arriving: "fill-saffron",
  later: "fill-white",
  free: "fill-white",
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

export function FloorPlan({
  zone,
  tables,
  placements,
  time,
  selectedId,
  hrefFor,
}: {
  zone: FloorZoneView;
  tables: FloorViewTable[];
  placements: Map<string, FloorTableView>;
  time: string;
  selectedId: string | null;
  hrefFor: (tableId: string) => string;
}) {
  const { canvas } = zone;
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-paper">
      <svg viewBox={`0 0 ${canvas.width} ${canvas.height}`} className="block h-auto w-full" role="group" aria-label={t.planLabel(zone.name, time)}>
        <defs>
          <pattern id={`sala-grid-${zone.id}`} width="50" height="50" patternUnits="userSpaceOnUse">
            <path d="M 50 0 L 0 0 0 50" fill="none" className="stroke-line" strokeWidth="1.5" />
          </pattern>
        </defs>
        {zone.photo ? (
          <>
            <image href={zone.photo.url} x={0} y={0} width={canvas.width} height={canvas.height} preserveAspectRatio="none" />
            {/* Atenuada: lo que importa son las mesas. */}
            <rect x={0} y={0} width={canvas.width} height={canvas.height} className="fill-paper" opacity={0.55} />
          </>
        ) : (
          <rect x={0} y={0} width={canvas.width} height={canvas.height} fill={`url(#sala-grid-${zone.id})`} />
        )}
        {tables.map((table) => {
          const p = placements.get(table.id);
          if (!p || p.x === null || p.y === null) return null;
          const state = table.status.state;
          const booking = table.status.booking;
          const selected = table.id === selectedId;
          const side = Math.min(p.width, p.height);
          // Nombre corto si lo hay; si aun así no cabe, letra más pequeña y "…" (el completo en el título y la ficha).
          const name = fitTableLabel(floorName(table), p, Math.max(15, Math.min(30, side / 2.7)));
          const font = name.fontSize;
          const small = Math.max(12, Math.min(22, side / 4));
          const shapeProps = {
            className: `${FILL[state]} stroke-ink`,
            strokeWidth: selected ? 7 : 3,
            strokeDasharray: state === "later" ? "10 6" : undefined,
          };
          const caption = state === "free" ? t.states.free : (booking?.time ?? "");
          return (
            <a
              key={table.id}
              href={hrefFor(table.id)}
              aria-label={t.tableName(table.label, table.maxSeats, t.states[state].toLowerCase(), stateDetail(table))}
              aria-current={selected ? "true" : undefined}
              className="outline-none [&:focus-visible_.shape]:stroke-saffron [&:focus-visible_.shape]:[stroke-width:9]"
            >
              {name.text !== table.label ? <title>{t.tableTitle(table.label)}</title> : null}
              <g transform={`translate(${p.x} ${p.y}) rotate(${p.rotation})`}>
                {p.shape === "ROUND" ? (
                  <ellipse cx={0} cy={0} rx={p.width / 2} ry={p.height / 2} {...shapeProps} className={`shape ${shapeProps.className}`} />
                ) : (
                  <rect x={-p.width / 2} y={-p.height / 2} width={p.width} height={p.height} rx={6} {...shapeProps} className={`shape ${shapeProps.className}`} />
                )}
                <g transform={`rotate(${-p.rotation})`} className={TEXT[state]}>
                  <text textAnchor="middle" dominantBaseline="central" y={-small * 0.45} fontSize={font} fontWeight={750}>
                    {name.text}
                  </text>
                  <text textAnchor="middle" dominantBaseline="central" y={font * 0.7} fontSize={small} fontWeight={650}>
                    {caption}
                  </text>
                </g>
              </g>
            </a>
          );
        })}
      </svg>
    </div>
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
            <rect x="2" y="2" width="16" height="16" rx="3" className={`${FILL[state]} stroke-ink`} strokeWidth="2" strokeDasharray={state === "later" ? "4 2" : undefined} />
          </svg>
          {t.states[state]}
        </li>
      ))}
    </ul>
  );
}
