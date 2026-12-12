"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { floorZoom as t } from "@/i18n/es-plano";
import { canZoomOut, MIN_TABLE_PX, nextZoom, ZOOM_MAX } from "../domain/floor";

/** Preferencia de pantalla de este dispositivo, no un dato del local: por eso vale localStorage. */
const STORAGE_KEY = "cubierto.plano.zoom";

function readZoom(): number {
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : 1;
  } catch {
    return 1;
  }
}

function writeZoom(zoom: number) {
  try {
    if (zoom === 1) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, String(zoom));
  } catch {
    // Sin almacenamiento (modo privado): el tamaño dura lo que la página.
  }
}

/**
 * RES-21 · el plano cabe en la pantalla al abrirlo ("Ajustar") y se agranda o achica en pasos del 20 %.
 * Sin JavaScript se queda en "Ajustar" (el CSS de `.floor-frame` hace el cálculo). Nunca deja que la
 * mesa más pequeña se vea por debajo de 44 px.
 */
export function FloorZoom({
  canvas,
  smallestTableSide,
  label,
  toolbar,
  children,
}: {
  canvas: { width: number; height: number };
  /** Lado menor de la mesa más pequeña del plano, en unidades del lienzo (0 = sin mesas). */
  smallestTableSide: number;
  /** Nombre del plano para lectores de pantalla ("Plano de Sala"). */
  label: string;
  /** Lo que va a la izquierda de los botones de tamaño (la leyenda en la Sala). */
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [room, setRoom] = useState<number | null>(null);
  const [overflows, setOverflows] = useState(false);
  const inner = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => setZoom(readZoom()), []);

  useEffect(() => {
    const element = inner.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry?.contentRect.width ?? 0);
      const box = frame.current;
      if (box) setOverflows(box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // "Ajustar" de verdad: el alto que queda en la ventana desde donde empieza el plano (el CSS solo puede
  // suponerlo). Nunca menos de 20 rem, para que en ventanas bajas no se quede en nada.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      setRoom(Math.max(320, window.innerHeight - Math.min(top, window.innerHeight * 0.45) - 24));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const change = (value: number) => {
    setZoom(value);
    writeZoom(value);
  };

  const shrinkable = canZoomOut(zoom, width, canvas.width, smallestTableSide);
  const percent = Math.round(zoom * 100);
  // Ancho mínimo para que la mesa más pequeña mida 44 px: en un móvil estrecho el plano se desplaza en vez de encogerse.
  const minFit = smallestTableSide > 0 ? `${Math.ceil((MIN_TABLE_PX * canvas.width) / smallestTableSide)}px` : "0px";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {toolbar ?? <span />}
        <div role="group" aria-label={t.label} className="flex flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            className="btn min-h-11 min-w-11 px-3 text-lg leading-none"
            aria-label={t.smaller}
            disabled={!shrinkable}
            onClick={() => change(nextZoom(zoom, -1))}
          >
            −
          </button>
          <button type="button" className="btn min-h-11 px-3.5 text-sm" aria-pressed={zoom === 1} onClick={() => change(1)}>
            {t.fit}
          </button>
          <button
            type="button"
            className="btn min-h-11 min-w-11 px-3 text-lg leading-none"
            aria-label={t.bigger}
            disabled={zoom >= ZOOM_MAX}
            onClick={() => change(nextZoom(zoom, 1))}
          >
            +
          </button>
          <span role="status" className="min-w-[3.5rem] text-right text-sm tabular-nums text-mute">
            {t.value(percent)}
          </span>
        </div>
      </div>
      {/* Con el plano más grande que su caja, la caja se desplaza: se puede recorrer con el teclado. */}
      <div
        ref={frame}
        className="floor-frame rounded-2xl"
        style={{ "--ratio": canvas.width / canvas.height, "--min-fit": minFit, ...(room ? { "--room": `${room}px` } : {}) } as CSSProperties}
        tabIndex={zoom > 1 ? 0 : undefined}
        role={zoom > 1 ? "region" : undefined}
        aria-label={zoom > 1 ? label : undefined}
      >
        <div ref={inner} className="floor-canvas" style={{ "--zoom": zoom } as CSSProperties}>
          {children}
        </div>
      </div>
      {overflows ? <p className="text-sm text-mute">{t.swipe}</p> : null}
    </div>
  );
}
