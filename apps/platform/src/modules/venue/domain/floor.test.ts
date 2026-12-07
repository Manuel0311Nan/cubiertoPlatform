import { describe, expect, test } from "vitest";
import { canvasFor, clampCenter, defaultSize, insideCanvas, layoutSchema, rotate } from "./floor";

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
