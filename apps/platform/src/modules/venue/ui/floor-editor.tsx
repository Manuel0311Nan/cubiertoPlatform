"use client";

import { useActionState, useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import Link from "next/link";
import { floorSettings } from "@/i18n/es-plano";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import {
  clampCenter,
  clampSide,
  defaultSize,
  fitTableLabel,
  MOVE_STEP,
  MOVE_STEP_LARGE,
  rotate,
  ROTATION_STEP,
  SIZE_STEP,
  TABLE_SHAPES,
  type Canvas,
  type PlacedTable,
  type TableShapeValue,
} from "../domain/floor";
import { floorName, TABLES_PATH } from "../domain/tables";
import { saveLayoutAction, type LayoutState } from "../floor-actions";
import { TableChairs } from "./floor-chairs";
import { FloorZoom } from "./floor-zoom";

const t = floorSettings.editor;

export interface EditorTable {
  id: string;
  label: string;
  /** Nombre corto para el plano (Ajustes → Mesas); null = se pinta `label`. */
  floorLabel: string | null;
  maxSeats: number;
  /** Zona en la que está guardada ahora (null = sin colocar). */
  floorZoneId: string | null;
  floorZoneName: string | null;
  placement: Omit<PlacedTable, "id"> | null;
}

type Layout = Record<string, Omit<PlacedTable, "id">>;

interface History {
  past: Layout[];
  present: Layout;
  future: Layout[];
  /** Última versión guardada, para saber si hay cambios. */
  saved: Layout;
}

type Action =
  | { type: "commit"; layout: Layout }
  /** Mientras se arrastra: cambia sin apuntar un paso por cada píxel. */
  | { type: "preview"; layout: Layout }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "saved" };

const HISTORY_LIMIT = 50;

function reducer(state: History, action: Action): History {
  switch (action.type) {
    case "commit":
      return { ...state, past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: action.layout, future: [] };
    case "preview":
      return { ...state, present: action.layout };
    case "undo":
      return state.past.length ? { ...state, past: state.past.slice(0, -1), present: state.past.at(-1)!, future: [state.present, ...state.future] } : state;
    case "redo":
      return state.future.length ? { ...state, past: [...state.past, state.present], present: state.future[0]!, future: state.future.slice(1) } : state;
    case "saved":
      return { ...state, saved: state.present };
  }
}

const sameLayout = (a: Layout, b: Layout) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

function TableShape({ p, label, seats, selected }: { p: Omit<PlacedTable, "id">; label: string; seats: number; selected: boolean }) {
  const common = {
    className: selected ? "shape fill-[color-mix(in_srgb,var(--saffron)_35%,white)] stroke-ink" : "shape fill-white stroke-mute",
    strokeWidth: selected ? 4 : 2.5,
  };
  const side = Math.min(p.width, p.height);
  const small = Math.max(11, Math.min(20, side / 4.2));
  // Un nombre largo se achica y, si aun así no cabe, se corta con "…": nunca se monta sobre otra mesa.
  const name = fitTableLabel(label, p, Math.max(14, Math.min(28, side / 2.8)));
  const font = name.fontSize;
  return (
    <>
      <TableChairs table={p} seats={seats} className="fill-line" />
      {p.shape === "ROUND" ? (
        <ellipse cx={0} cy={0} rx={p.width / 2} ry={p.height / 2} {...common} />
      ) : (
        <rect x={-p.width / 2} y={-p.height / 2} width={p.width} height={p.height} rx={6} {...common} />
      )}
      {name.truncated ? <title>{label}</title> : null}
      <g transform={`rotate(${-p.rotation})`}>
        <text textAnchor="middle" dominantBaseline="central" y={-small * 0.45} fontSize={font} fontWeight={750} className="fill-ink">
          {name.text}
        </text>
        <text textAnchor="middle" dominantBaseline="central" y={font * 0.7} fontSize={small} className="fill-ink">
          {t.seatsShort(seats)}
        </text>
      </g>
    </>
  );
}

/**
 * RES-21 · colocar las mesas sobre la foto de una zona. SVG con eventos de puntero (sin Konva): arrastrar,
 * tocar una mesa sin colocar y luego la foto, flechas del teclado, y botones para forma, tamaño y giro.
 * Nada se guarda hasta "Guardar plano" (una transacción en el servidor).
 */
export function FloorEditor({ zone, tables }: { zone: { id: string; name: string; canvas: Canvas; photoUrl: string | null }; tables: EditorTable[] }) {
  const initial = useMemo<Layout>(() => {
    const layout: Layout = {};
    for (const table of tables) if (table.floorZoneId === zone.id && table.placement) layout[table.id] = table.placement;
    return layout;
  }, [tables, zone.id]);

  const [history, dispatch] = useReducer(reducer, { past: [], present: initial, future: [], saved: initial });
  const [selected, setSelected] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [state, saveAction] = useActionState<LayoutState, FormData>(saveLayoutAction, { status: "idle", at: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; start: Layout; moved: boolean } | null>(null);

  const layout = history.present;
  const dirty = !sameLayout(layout, history.saved);
  const byId = useMemo(() => new Map(tables.map((table) => [table.id, table])), [tables]);
  const selectedTable = selected ? byId.get(selected) : undefined;
  const selectedPlacement = selected ? layout[selected] : undefined;
  const { canvas } = zone;

  // Guardado: lo que hay en pantalla pasa a ser la versión guardada.
  const lastSaved = useRef(0);
  useEffect(() => {
    if (state.status === "saved" && state.at !== lastSaved.current) {
      lastSaved.current = state.at;
      dispatch({ type: "saved" });
    }
  }, [state]);

  // Avisar si se sale con cambios sin guardar.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Ctrl+Z / Ctrl+Mayús+Z (también Cmd en Mac), fuera de los campos de texto.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      event.preventDefault();
      dispatch({ type: event.shiftKey ? "redo" : "undo" });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const announce = (message: string) => {
    setAnnouncement(message);
    window.setTimeout(() => setAnnouncement((current) => (current === message ? "" : current)), 1500);
  };

  const label = (id: string) => byId.get(id)?.label ?? "";

  function update(id: string, change: (p: Omit<PlacedTable, "id">) => Omit<PlacedTable, "id">) {
    const current = layout[id];
    if (!current) return;
    const next = change(current);
    dispatch({ type: "commit", layout: { ...layout, [id]: { ...next, ...clampCenter(next, canvas) } } });
  }

  function place(id: string, at: { x: number; y: number }) {
    const table = byId.get(id);
    if (!table) return;
    const base = table.placement ?? { ...defaultSize(table.maxSeats, "SQUARE"), shape: "SQUARE" as TableShapeValue, rotation: 0, x: 0, y: 0 };
    dispatch({ type: "commit", layout: { ...layout, [id]: { ...base, ...clampCenter(at, canvas) } } });
    setSelected(id);
    announce(t.placed(table.label));
  }

  function unplace(id: string) {
    const next = { ...layout };
    delete next[id];
    dispatch({ type: "commit", layout: next });
    setSelected(null);
    announce(t.removed(label(id)));
  }

  /** De píxeles de pantalla a coordenadas del lienzo. */
  function toCanvas(clientX: number, clientY: number): { x: number; y: number } | null {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  }

  function onTablePointerDown(event: PointerEvent<SVGGElement>, id: string) {
    if (event.button !== 0) return;
    const point = toCanvas(event.clientX, event.clientY);
    const p = layout[id];
    if (!point || !p) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, dx: point.x - p.x, dy: point.y - p.y, start: layout, moved: false };
    setSelected(id);
  }

  function onTablePointerMove(event: PointerEvent<SVGGElement>) {
    const current = drag.current;
    if (!current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const point = toCanvas(event.clientX, event.clientY);
    const p = current.start[current.id];
    if (!point || !p) return;
    const next = clampCenter({ x: point.x - current.dx, y: point.y - current.dy }, canvas);
    // Unos píxeles de margen: un toque no cuenta como arrastre.
    if (!current.moved && Math.hypot(next.x - p.x, next.y - p.y) < 4) return;
    current.moved = true;
    dispatch({ type: "preview", layout: { ...current.start, [current.id]: { ...p, ...next } } });
  }

  function onTablePointerEnd() {
    const current = drag.current;
    drag.current = null;
    if (!current?.moved) return;
    // Un solo paso de deshacer por arrastre.
    dispatch({ type: "preview", layout: current.start });
    dispatch({ type: "commit", layout });
    announce(t.moved(label(current.id)));
  }

  function onCanvasClick(event: React.MouseEvent<SVGSVGElement>) {
    if (event.target !== event.currentTarget && !(event.target as Element).closest("[data-backdrop]")) return;
    if (selected && !layout[selected]) {
      const point = toCanvas(event.clientX, event.clientY);
      if (point) place(selected, point);
      return;
    }
    setSelected(null);
  }

  function onTableKeyDown(event: KeyboardEvent<SVGGElement>, id: string) {
    const step = event.shiftKey ? MOVE_STEP_LARGE : MOVE_STEP;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      update(id, (p) => ({ ...p, x: p.x + move[0], y: p.y + move[1] }));
      announce(t.moved(label(id)));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setSelected(id);
    } else if (event.key === "Escape") {
      setSelected(null);
    }
  }

  const resize = (id: string, delta: number) =>
    update(id, (p) => {
      const scale = (p.height + delta) / p.height;
      return { ...p, width: clampSide(p.width * scale), height: clampSide(p.height + delta) };
    });

  const setShape = (id: string, shape: TableShapeValue) =>
    update(id, (p) => {
      if (shape === "RECT" && p.shape !== "RECT") return { ...p, shape, width: clampSide(p.height * 1.6) };
      if (shape !== "RECT" && p.shape === "RECT") return { ...p, shape, width: p.height };
      return { ...p, shape };
    });

  const unplaced = tables.filter((table) => !layout[table.id]);
  const placedHere = tables.filter((table) => layout[table.id]);
  const placing = Boolean(selected && !layout[selected]);
  const error = state.status === "error" ? t.errors[state.code] : null;
  const payload = JSON.stringify(Object.entries(layout).map(([id, p]) => ({ id, ...p })));

  return (
    <div className="flex flex-col gap-4">
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <p className="max-w-[62ch] text-sm text-mute">{t.help}</p>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <FloorZoom
            canvas={canvas}
            smallestTableSide={placedHere.length ? Math.min(...placedHere.map((table) => Math.min(layout[table.id]!.width, layout[table.id]!.height))) : 0}
            label={t.canvasLabel(zone.name)}
          >
            <svg
              ref={svgRef}
              viewBox={`0 0 ${canvas.width} ${canvas.height}`}
              className={`block h-full w-full rounded-2xl border border-line bg-paper select-none ${placing ? "cursor-crosshair" : ""}`}
              role="group"
              aria-label={t.canvasLabel(zone.name)}
              onClick={onCanvasClick}
            >
              <defs>
                <pattern id={`grid-${zone.id}`} width="50" height="50" patternUnits="userSpaceOnUse">
                  <path d="M 50 0 L 0 0 0 50" fill="none" className="stroke-line" strokeWidth="1.5" />
                </pattern>
              </defs>
              {zone.photoUrl ? (
                <image data-backdrop href={zone.photoUrl} x={0} y={0} width={canvas.width} height={canvas.height} preserveAspectRatio="none" />
              ) : (
                <rect data-backdrop x={0} y={0} width={canvas.width} height={canvas.height} fill={`url(#grid-${zone.id})`} />
              )}
              {placedHere.map((table) => {
                const p = layout[table.id]!;
                const isSelected = selected === table.id;
                return (
                  <g
                    key={table.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    aria-label={t.tableLabel(table.label, table.maxSeats)}
                    transform={`translate(${p.x} ${p.y}) rotate(${p.rotation})`}
                    className="cursor-grab touch-none outline-none [&:focus-visible_.shape]:stroke-bottle [&:focus-visible_.shape]:[stroke-width:8]"
                    onPointerDown={(event) => onTablePointerDown(event, table.id)}
                    onPointerMove={onTablePointerMove}
                    onPointerUp={onTablePointerEnd}
                    onPointerCancel={onTablePointerEnd}
                    onLostPointerCapture={onTablePointerEnd}
                    onKeyDown={(event) => onTableKeyDown(event, table.id)}
                    onFocus={() => setSelected(table.id)}
                  >
                    <TableShape p={p} label={floorName(table)} seats={table.maxSeats} selected={isSelected} />
                  </g>
                );
              })}
            </svg>
          </FloorZoom>
          {placing && selectedTable ? (
            <p role="status" className="mt-2 rounded-xl border-2 border-saffron bg-saffron/20 p-3 text-sm font-[650]">
              {t.placingHint(selectedTable.label)}{" "}
              <button type="button" className="link" onClick={() => place(selectedTable.id, { x: canvas.width / 2, y: canvas.height / 2 })}>
                {t.placeCenter}
              </button>
            </p>
          ) : null}
        </div>

        <aside aria-label={t.toolsLabel} className="flex w-full flex-col gap-4 lg:w-[19rem]">
          <section aria-labelledby="selected-title" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-4">
            <h3 id="selected-title" className="font-[750]">
              {selectedTable && selectedPlacement ? t.selectedTitle(selectedTable.label) : t.noneSelected}
            </h3>
            {selectedTable && selectedPlacement ? (
              <>
                <fieldset className="flex flex-col gap-1.5">
                  <legend className="text-sm font-[650]">{t.shape}</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {TABLE_SHAPES.map((shape) => (
                      <button
                        key={shape}
                        type="button"
                        aria-pressed={selectedPlacement.shape === shape}
                        className="btn min-h-11 px-3 text-sm aria-pressed:border-bottle aria-pressed:bg-bottle aria-pressed:text-bottle-ink"
                        onClick={() => setShape(selectedTable.id, shape)}
                      >
                        {t.shapes[shape]}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className="btn min-h-11 px-3 text-sm" onClick={() => resize(selectedTable.id, -SIZE_STEP)}>
                    {t.smaller}
                  </button>
                  <button type="button" className="btn min-h-11 px-3 text-sm" onClick={() => resize(selectedTable.id, SIZE_STEP)}>
                    {t.bigger}
                  </button>
                  <button
                    type="button"
                    className="btn min-h-11 px-3 text-sm"
                    onClick={() => {
                      update(selectedTable.id, (p) => ({ ...p, rotation: rotate(p.rotation, ROTATION_STEP) }));
                      announce(t.rotated(selectedTable.label));
                    }}
                  >
                    {t.rotate}
                  </button>
                </div>
                <button type="button" className="btn min-h-11 self-start px-3 text-sm" onClick={() => unplace(selectedTable.id)}>
                  {t.unplace}
                </button>
                {fitTableLabel(floorName(selectedTable), selectedPlacement, 28).truncated ? (
                  <p className="text-[0.8125rem] text-mute">
                    {t.nameTooLong}{" "}
                    <Link href={`${TABLES_PATH}?editar=${selectedTable.id}`} className="link">
                      {t.nameTooLongLink}
                    </Link>
                  </p>
                ) : null}
                <p className="text-[0.8125rem] text-mute">{t.keyboardHelp}</p>
              </>
            ) : (
              <p className="text-sm text-mute">{t.selectHelp}</p>
            )}
          </section>

          <section aria-labelledby="unplaced-title" className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-4">
            <h3 id="unplaced-title" className="font-[750]">
              {t.unplacedTitle}
            </h3>
            {unplaced.length === 0 ? (
              <p className="text-sm text-mute">{tables.length === 0 ? t.noTables : t.allPlaced}</p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {unplaced.map((table) => (
                  <li key={table.id}>
                    <button
                      type="button"
                      aria-pressed={selected === table.id}
                      className="btn min-h-11 px-3 text-sm aria-pressed:border-saffron aria-pressed:bg-saffron/25"
                      onClick={() => {
                        setSelected(selected === table.id ? null : table.id);
                        if (selected !== table.id) announce(t.placingHint(table.label));
                      }}
                      aria-label={t.unplacedLabel(table.label, table.maxSeats, table.floorZoneId && table.floorZoneId !== zone.id ? table.floorZoneName : null)}
                    >
                      {table.label}
                      {table.floorZoneId && table.floorZoneId !== zone.id ? <span className="font-normal text-mute"> · {table.floorZoneName}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <form action={saveAction} className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-4">
            <input type="hidden" name="zoneId" value={zone.id} />
            <input type="hidden" name="layout" value={payload} />
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className="btn min-h-11 px-3 text-sm" disabled={history.past.length === 0} onClick={() => dispatch({ type: "undo" })}>
                {t.undo}
              </button>
              <button type="button" className="btn min-h-11 px-3 text-sm" disabled={history.future.length === 0} onClick={() => dispatch({ type: "redo" })}>
                {t.redo}
              </button>
            </div>
            {error ? <Alert>{error}</Alert> : null}
            <p role="status" className="text-sm font-[650]">
              {dirty ? t.unsaved : state.status === "saved" ? t.saved : ""}
            </p>
            <SubmitButton className="btn btn-primary" pendingLabel={floorSettings.saving}>
              {t.save}
            </SubmitButton>
          </form>
        </aside>
      </div>
    </div>
  );
}
