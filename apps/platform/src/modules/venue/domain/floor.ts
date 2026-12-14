import { z } from "zod";

/**
 * RES-21 · plano sobre una foto del local. Reglas puras del lienzo: coordenadas lógicas (el lado mayor
 * mide 1000), independientes de la pantalla y de la resolución de la foto.
 */

export const FLOOR_PATH = "/panel/ajustes/plano";
export const CANVAS_SIDE = 1000;
/** Lienzo sin foto: apaisado, como casi todas las salas. */
export const DEFAULT_CANVAS = { width: CANVAS_SIDE, height: 625 } as const;
export const MIN_TABLE_SIDE = 30;
export const MAX_TABLE_SIDE = 300;
export const ROTATION_STEP = 15;
export const SIZE_STEP = 10;
export const MOVE_STEP = 10;
export const MOVE_STEP_LARGE = 50;
export const MAX_ZONE_NAME = 40;
export const MAX_ZONES = 10;
/** La foto se guarda con 2000 px de lado mayor (tipos y peso: `checkImageFile` de media). */
export const PHOTO_MAX_SIDE = 2000;

export type TableShapeValue = "ROUND" | "SQUARE" | "RECT";
export const TABLE_SHAPES: readonly TableShapeValue[] = ["ROUND", "SQUARE", "RECT"];

export interface Canvas {
  width: number;
  height: number;
}

/** La foto se encaja sin deformarse: su lado mayor mide 1000 y el otro, en proporción. */
export function canvasFor(photo: { width: number | null; height: number | null } | null): Canvas {
  if (!photo?.width || !photo.height) return { ...DEFAULT_CANVAS };
  if (photo.width >= photo.height) return { width: CANVAS_SIDE, height: Math.max(1, Math.round((CANVAS_SIDE * photo.height) / photo.width)) };
  return { width: Math.max(1, Math.round((CANVAS_SIDE * photo.width) / photo.height)), height: CANVAS_SIDE };
}

export interface PlacedTable {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  shape: TableShapeValue;
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const clampSide = (value: number) => clamp(Math.round(value), MIN_TABLE_SIDE, MAX_TABLE_SIDE);

/** Gira en pasos de 15°, siempre entre 0 y 345. */
export const rotate = (rotation: number, delta: number) => (((rotation + delta) % 360) + 360) % 360;

/** El centro siempre dentro del lienzo, así una mesa nunca se pierde fuera de la foto. */
export function clampCenter(table: Pick<PlacedTable, "x" | "y">, canvas: Canvas): { x: number; y: number } {
  return { x: clamp(Math.round(table.x), 0, canvas.width), y: clamp(Math.round(table.y), 0, canvas.height) };
}

/** Tamaño por defecto al colocar una mesa: crece un poco con las plazas. */
export function defaultSize(maxSeats: number, shape: TableShapeValue): { width: number; height: number } {
  const side = clampSide(64 + Math.min(maxSeats, 10) * 4);
  return shape === "RECT" ? { width: clampSide(side * 1.6), height: side } : { width: side, height: side };
}

/** Lo que manda el editor al guardar una zona: todas sus mesas colocadas. */
export const layoutSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(40),
      x: z.number().int().min(0).max(CANVAS_SIDE),
      y: z.number().int().min(0).max(CANVAS_SIDE),
      width: z.number().int().min(MIN_TABLE_SIDE).max(MAX_TABLE_SIDE),
      height: z.number().int().min(MIN_TABLE_SIDE).max(MAX_TABLE_SIDE),
      rotation: z
        .number()
        .int()
        .min(0)
        .max(360 - ROTATION_STEP)
        .refine((value) => value % ROTATION_STEP === 0, "ROTATION_STEP"),
      shape: z.enum(["ROUND", "SQUARE", "RECT"]),
    }),
  )
  .max(300)
  .refine((tables) => new Set(tables.map((t) => t.id)).size === tables.length, "DUPLICATE_TABLE");

export type LayoutInput = z.infer<typeof layoutSchema>;

/** Además del esquema: cada centro dentro del lienzo de esta zona (depende de su foto). */
export function insideCanvas(tables: readonly Pick<PlacedTable, "x" | "y">[], canvas: Canvas): boolean {
  return tables.every((t) => t.x <= canvas.width && t.y <= canvas.height);
}

export const zoneNameSchema = z.string().trim().min(1).max(MAX_ZONE_NAME);

/** Ancho medio de un carácter del nombre (Bricolage en negrita), en em; algo por lo alto para no quedarse corto. */
export const LABEL_CHAR_EM = 0.56;
/** Por debajo de esta letra (en unidades del lienzo) el nombre ya no se lee en un móvil: se corta con "…". */
export const MIN_LABEL_FONT = 13;

/** Ancho horizontal disponible en el centro de la mesa, con su giro (el nombre siempre se escribe en horizontal). */
export function labelRoom(table: Pick<PlacedTable, "width" | "height" | "rotation" | "shape">): number {
  const angle = (table.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  if (table.shape === "ROUND") {
    const a = table.width / 2;
    const b = table.height / 2;
    // Cuerda horizontal de la elipse girada, por su centro; con margen porque la elipse se estrecha arriba y abajo.
    return (2 / Math.sqrt((cos * cos) / (a * a) + (sin * sin) / (b * b))) * 0.78;
  }
  const along = cos < 1e-9 ? Infinity : table.width / cos;
  const across = sin < 1e-9 ? Infinity : table.height / sin;
  return Math.min(along, across) * 0.86;
}

export interface FittedLabel {
  text: string;
  fontSize: number;
  /** No cabe entero: el completo sale como título (tooltip), en la ficha y en la lista. */
  truncated: boolean;
}

/**
 * RES-21 · que el nombre quepa dentro de su mesa: primero se achica la letra (hasta MIN_LABEL_FONT) y,
 * si aun así no cabe, se corta con "…". Así un nombre largo nunca se monta sobre la mesa de al lado.
 */
export function fitTableLabel(text: string, table: Pick<PlacedTable, "width" | "height" | "rotation" | "shape">, maxFont: number): FittedLabel {
  const chars = Array.from(text.trim());
  const room = labelRoom(table);
  const wanted = room / (Math.max(chars.length, 1) * LABEL_CHAR_EM);
  if (wanted >= MIN_LABEL_FONT || chars.length <= 1) {
    return { text: chars.join(""), fontSize: Math.max(MIN_LABEL_FONT, Math.min(maxFont, wanted)), truncated: false };
  }
  // Uno menos para el "…".
  const fits = Math.max(1, Math.floor(room / (MIN_LABEL_FONT * LABEL_CHAR_EM)) - 1);
  return { text: `${chars.slice(0, fits).join("").trimEnd()}…`, fontSize: MIN_LABEL_FONT, truncated: true };
}

/** Una silla alrededor de la mesa, en coordenadas de la mesa (centro 0,0, sin girar). */
export interface ChairSpot {
  /** Centro de la silla. */
  x: number;
  y: number;
  /** 0 = pegada arriba o abajo (alargada en horizontal); 90 = a un lado. */
  rotation: 0 | 90;
}

export interface ChairSize {
  /** Lado largo de la silla. */
  long: number;
  /** Fondo de la silla. */
  deep: number;
  /** Separación entre la silla y la mesa. */
  gap: number;
}

/** Más de 16 sillas ya no aportan nada al dibujo. */
export const MAX_CHAIRS = 16;

/** Las sillas crecen un poco con la mesa, dentro de unos límites, para que se lean igual en todas. */
export function chairSize(table: Pick<PlacedTable, "width" | "height">): ChairSize {
  const long = clamp(Math.min(table.width, table.height) * 0.3, 14, 28);
  return { long, deep: long * 0.42, gap: long * 0.25 };
}

type Side = "top" | "bottom" | "left" | "right";

/**
 * RES-21 · sillas alrededor de cada mesa según sus plazas, como en la demo de la web: redonda, repartidas
 * por el borde (con 2, una a cada lado); cuadrada, una por lado y luego más; rectangular, por los lados
 * largos y solo en las cabeceras si no caben.
 */
export function chairSpots(table: Pick<PlacedTable, "width" | "height" | "shape">, seats: number): ChairSpot[] {
  const n = Math.max(0, Math.min(MAX_CHAIRS, Math.floor(seats)));
  if (n === 0) return [];
  const { long, deep, gap } = chairSize(table);
  const halfW = table.width / 2;
  const halfH = table.height / 2;

  if (table.shape === "ROUND") {
    const start = n === 2 ? 0 : -Math.PI / 2;
    return Array.from({ length: n }, (_, i) => {
      const angle = start + (i * 2 * Math.PI) / n;
      const x = Math.cos(angle) * (halfW + gap + deep / 2);
      const y = Math.sin(angle) * (halfH + gap + deep / 2);
      // Cada silla mira a la mesa: alargada en horizontal arriba y abajo, en vertical a los lados.
      return { x, y, rotation: Math.abs(Math.cos(angle)) > Math.abs(Math.sin(angle)) ? 90 : 0 };
    });
  }

  const sideLength: Record<Side, number> = { top: table.width, bottom: table.width, left: table.height, right: table.height };
  const room = (side: Side) => Math.max(1, Math.floor(sideLength[side] / (long * 1.2)));
  const count: Record<Side, number> = { top: 0, bottom: 0, left: 0, right: 0 };
  const longSides: Side[] = table.width >= table.height ? ["top", "bottom"] : ["left", "right"];
  const ends: Side[] = table.width >= table.height ? ["left", "right"] : ["top", "bottom"];
  // Cuadrada: primero a los lados, luego arriba y abajo. Rectangular: lados largos y, si no caben, cabeceras.
  const order: Side[] = table.shape === "SQUARE" ? ["left", "right", "top", "bottom"] : [...longSides];
  let left = n;
  while (left > 0) {
    const free = order.filter((side) => count[side] < room(side));
    const pool = free.length ? free : ends.filter((side) => count[side] < room(side));
    if (!pool.length) break;
    for (const side of pool) {
      if (left === 0) break;
      count[side] += 1;
      left -= 1;
    }
    if (!free.length) order.push(...ends.filter((side) => !order.includes(side)));
  }

  const spots: ChairSpot[] = [];
  const along = (side: Side) => {
    const total = count[side];
    const length = sideLength[side];
    for (let i = 0; i < total; i++) {
      const offset = -length / 2 + (length / total) * (i + 0.5);
      if (side === "top") spots.push({ x: offset, y: -(halfH + gap + deep / 2), rotation: 0 });
      if (side === "bottom") spots.push({ x: offset, y: halfH + gap + deep / 2, rotation: 0 });
      if (side === "left") spots.push({ x: -(halfW + gap + deep / 2), y: offset, rotation: 90 });
      if (side === "right") spots.push({ x: halfW + gap + deep / 2, y: offset, rotation: 90 });
    }
  };
  (["top", "bottom", "left", "right"] as const).forEach(along);
  return spots;
}

/** Tamaño del plano en pantalla (RES-21): de 60 % a 200 % del tamaño que cabe en la ventana. */
export const ZOOM_MIN = 0.6;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 0.2;
/** Ninguna mesa se ve más pequeña que esto en pantalla (objetivo táctil mínimo). */
export const MIN_TABLE_PX = 44;

/** El siguiente tamaño, siempre dentro de los límites y redondeado a pasos de 0,2. */
export function nextZoom(zoom: number, direction: 1 | -1): number {
  return clamp(Math.round((zoom + direction * ZOOM_STEP) * 10) / 10, ZOOM_MIN, ZOOM_MAX);
}

/** ¿Se puede achicar sin que la mesa más pequeña baje de 44 px? */
export function canZoomOut(zoom: number, renderedWidthPx: number, canvasWidth: number, smallestTableSide: number): boolean {
  if (zoom <= ZOOM_MIN) return false;
  if (!renderedWidthPx || !smallestTableSide) return true;
  const next = nextZoom(zoom, -1);
  const pxPerUnit = ((renderedWidthPx / zoom) * next) / canvasWidth;
  return smallestTableSide * pxPerUnit >= MIN_TABLE_PX;
}
