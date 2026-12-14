import { describe, expect, test } from "vitest";
import {
  canZoomOut,
  canvasFor,
  chairSize,
  chairSpots,
  clampCenter,
  defaultSize,
  fitTableLabel,
  insideCanvas,
  LABEL_CHAR_EM,
  labelRoom,
  layoutSchema,
  MIN_LABEL_FONT,
  nextZoom,
  rotate,
} from "./floor";

const table = { id: "t1", x: 500, y: 300, width: 60, height: 60, rotation: 0, shape: "SQUARE" as const };

describe("RES-21 · lienzo del plano", () => {
  test("RES-21: una foto de 2000 × 1500 da un lienzo de 1000 × 750; una vertical, de 750 × 1000", () => {
    expect(canvasFor({ width: 2000, height: 1500 })).toEqual({ width: 1000, height: 750 });
    expect(canvasFor({ width: 1500, height: 2000 })).toEqual({ width: 750, height: 1000 });
    expect(canvasFor(null)).toEqual({ width: 1000, height: 625 });
    expect(canvasFor({ width: null, height: 600 })).toEqual({ width: 1000, height: 625 });
  });

  test("RES-21: el centro de una mesa no sale del lienzo y el giro va de 0 a 345", () => {
    expect(clampCenter({ x: -20, y: 900.4 }, { width: 1000, height: 750 })).toEqual({ x: 0, y: 750 });
    expect(rotate(345, 15)).toBe(0);
    expect(rotate(0, -15)).toBe(345);
    expect(defaultSize(4, "RECT").width).toBeGreaterThan(defaultSize(4, "RECT").height);
  });

  test("RES-21: el servidor rechaza giros que no son de 15°, tamaños imposibles y mesas repetidas", () => {
    expect(layoutSchema.safeParse([table]).success).toBe(true);
    expect(layoutSchema.safeParse([{ ...table, rotation: 10 }]).success).toBe(false);
    expect(layoutSchema.safeParse([{ ...table, width: 10 }]).success).toBe(false);
    expect(layoutSchema.safeParse([{ ...table, x: 1001 }]).success).toBe(false);
    expect(layoutSchema.safeParse([table, table]).success).toBe(false);
    expect(insideCanvas([{ x: 500, y: 760 }], { width: 1000, height: 750 })).toBe(false);
  });
});

describe("RES-21 · el nombre cabe dentro de la mesa", () => {
  const square = { width: 80, height: 80, rotation: 0, shape: "SQUARE" as const };
  const width = (fitted: { text: string; fontSize: number }) => Array.from(fitted.text).length * fitted.fontSize * LABEL_CHAR_EM;

  test("RES-21: un nombre corto sale entero y con la letra de siempre", () => {
    expect(fitTableLabel("5", square, 28)).toEqual({ text: "5", fontSize: 28, truncated: false });
    expect(fitTableLabel("T12", square, 28)).toMatchObject({ text: "T12", truncated: false });
  });

  test("RES-21: uno algo largo achica la letra hasta caber, sin cortarse", () => {
    const fitted = fitTableLabel("Barra 3", square, 28);
    expect(fitted).toMatchObject({ text: "Barra 3", truncated: false });
    expect(fitted.fontSize).toBeLessThan(28);
    expect(fitted.fontSize).toBeGreaterThanOrEqual(MIN_LABEL_FONT);
    expect(width(fitted)).toBeLessThanOrEqual(labelRoom(square) + 0.001);
  });

  test("RES-21: uno muy largo se corta con … y nunca pasa del ancho de la mesa", () => {
    for (const shape of ["ROUND", "SQUARE", "RECT"] as const) {
      for (const rotation of [0, 45, 90]) {
        const table = { width: shape === "RECT" ? 110 : 70, height: 70, rotation, shape };
        const fitted = fitTableLabel("Terraza grande junto a la ventana", table, 28);
        expect(fitted.truncated).toBe(true);
        expect(fitted.text.endsWith("…")).toBe(true);
        expect(fitted.fontSize).toBe(MIN_LABEL_FONT);
        expect(width(fitted)).toBeLessThanOrEqual(labelRoom(table));
      }
    }
  });

  test("RES-21: una mesa rectangular girada 90° deja menos sitio a lo ancho", () => {
    const rect = { width: 160, height: 60, rotation: 0, shape: "RECT" as const };
    expect(labelRoom({ ...rect, rotation: 90 })).toBeLessThan(labelRoom(rect));
    expect(labelRoom({ ...rect, rotation: 90 })).toBeCloseTo(60 * 0.86);
  });
});

describe("RES-21 · sillas alrededor de la mesa, como en la web", () => {
  const sides = (spots: ReturnType<typeof chairSpots>, t: { width: number; height: number }) => ({
    top: spots.filter((s) => s.y < -t.height / 2).length,
    bottom: spots.filter((s) => s.y > t.height / 2).length,
    left: spots.filter((s) => s.x < -t.width / 2).length,
    right: spots.filter((s) => s.x > t.width / 2).length,
  });

  test("RES-21: una silla por plaza, fuera de la mesa", () => {
    for (const shape of ["ROUND", "SQUARE", "RECT"] as const) {
      const table = { width: shape === "RECT" ? 160 : 90, height: 90, shape };
      const spots = chairSpots(table, 4);
      expect(spots).toHaveLength(4);
      for (const s of spots) expect(Math.abs(s.x) > table.width / 2 || Math.abs(s.y) > table.height / 2).toBe(true);
    }
  });

  test("RES-21: redonda de 2, una a cada lado; cuadrada de 4, una por lado", () => {
    const round = chairSpots({ width: 70, height: 70, shape: "ROUND" }, 2);
    expect(round.map((s) => Math.sign(Math.round(s.x)))).toEqual([1, -1]);
    expect(round.every((s) => s.rotation === 90)).toBe(true);
    expect(sides(chairSpots({ width: 90, height: 90, shape: "SQUARE" }, 4), { width: 90, height: 90 })).toEqual({ top: 1, bottom: 1, left: 1, right: 1 });
  });

  test("RES-21: rectangular de 6, tres por cada lado largo y ninguna en las cabeceras", () => {
    const t = { width: 200, height: 80 };
    expect(sides(chairSpots({ ...t, shape: "RECT" }, 6), t)).toEqual({ top: 3, bottom: 3, left: 0, right: 0 });
  });

  test("RES-21: si no caben en los lados largos, pasan a las cabeceras; nunca más de 16", () => {
    const t = { width: 120, height: 80 };
    const s = sides(chairSpots({ ...t, shape: "RECT" }, 10), t);
    expect(s.left + s.right).toBeGreaterThan(0);
    expect(chairSpots({ width: 300, height: 300, shape: "ROUND" }, 40)).toHaveLength(16);
    expect(chairSpots({ width: 90, height: 90, shape: "SQUARE" }, 0)).toHaveLength(0);
  });

  test("RES-21: las sillas crecen con la mesa, entre 14 y 28", () => {
    expect(chairSize({ width: 30, height: 30 }).long).toBe(14);
    expect(chairSize({ width: 300, height: 300 }).long).toBe(28);
  });
});

describe("RES-21 · tamaño del plano en pantalla", () => {
  test("RES-21: pasos de 20 % entre 60 % y 200 %", () => {
    expect(nextZoom(1, 1)).toBe(1.2);
    expect(nextZoom(1, -1)).toBe(0.8);
    expect(nextZoom(2, 1)).toBe(2);
    expect(nextZoom(0.6, -1)).toBe(0.6);
  });

  test("RES-21: no deja achicar si la mesa más pequeña bajaría de 44 px", () => {
    // 1000 unidades en 1000 px: una mesa de 50 a 0,8 mide 40 px.
    expect(canZoomOut(1, 1000, 1000, 50)).toBe(false);
    expect(canZoomOut(1, 1000, 1000, 90)).toBe(true);
    expect(canZoomOut(0.6, 1000, 1000, 300)).toBe(false);
  });
});
