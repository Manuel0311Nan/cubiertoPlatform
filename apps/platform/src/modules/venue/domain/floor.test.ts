import { describe, expect, test } from "vitest";
import { canvasFor, clampCenter, defaultSize, fitTableLabel, insideCanvas, LABEL_CHAR_EM, labelRoom, layoutSchema, MIN_LABEL_FONT, rotate } from "./floor";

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
