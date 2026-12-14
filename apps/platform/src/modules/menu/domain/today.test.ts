import { describe, expect, test } from "vitest";
import { summarizeMenus } from "./today";

describe("PLT-13 · Hoy, carta (dominio)", () => {
  test("PLT-13: separa lo que ve ahora el comensal, lo publicado fuera de horario y los borradores; agotados de lo publicado primero", () => {
    const summary = summarizeMenus([
      { id: "draft", name: "Carta de Navidad", isPublished: false, availableNow: true, items: [{ id: "d1", name: "Cordero", isAvailable: false }] },
      {
        id: "main",
        name: "Carta",
        isPublished: true,
        availableNow: true,
        items: [
          { id: "m1", name: "Croquetas", isAvailable: false },
          { id: "m2", name: "Ensalada", isAvailable: true },
        ],
      },
      { id: "daily", name: "Menú del día", isPublished: true, availableNow: false, items: [{ id: "x1", name: "Lentejas", isAvailable: true }] },
    ]);
    expect(summary).toEqual({
      total: 3,
      live: [{ id: "main", name: "Carta", dishes: 2 }],
      later: [{ id: "daily", name: "Menú del día" }],
      drafts: [{ id: "draft", name: "Carta de Navidad" }],
      soldOut: [
        { id: "m1", name: "Croquetas", menuName: "Carta" },
        { id: "d1", name: "Cordero", menuName: "Carta de Navidad" },
      ],
    });
  });

  test("PLT-13: sin cartas, todo vacío", () => {
    expect(summarizeMenus([])).toEqual({ total: 0, live: [], later: [], drafts: [], soldOut: [] });
  });
});
