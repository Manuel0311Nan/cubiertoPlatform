import { describe, expect, test } from "vitest";
import { countSoldOut, searchService, withAvailability, type ServiceMenu } from "./service";

const menus: ServiceMenu[] = [
  {
    id: "m1",
    name: "Carta",
    isPublished: true,
    sections: [
      { id: "s1", name: "Para compartir", items: [{ id: "i1", name: "Croquetas de jamón", isAvailable: true }, { id: "i2", name: "Patatas bravas", isAvailable: false }] },
      { id: "s2", name: "Postres", items: [{ id: "i3", name: "Tarta de queso", isAvailable: true }] },
    ],
  },
];

describe("MENU-04 · pantalla de agotados", () => {
  test("MENU-04: cuenta los agotados", () => {
    expect(countSoldOut(menus)).toBe(1);
  });

  test("MENU-04: un toque se ve al momento sobre lo que llegó del servidor", () => {
    const next = withAvailability(menus, new Map([["i1", false], ["i2", true]]));
    expect(countSoldOut(next)).toBe(1);
    expect(next[0]!.sections[0]!.items.map((i) => i.isAvailable)).toEqual([false, true]);
    expect(menus[0]!.sections[0]!.items[0]!.isAvailable).toBe(true);
  });

  test("MENU-04: la búsqueda ignora tildes y mayúsculas y quita secciones vacías", () => {
    expect(searchService(menus, "PATATAS")[0]!.sections.map((s) => s.name)).toEqual(["Para compartir"]);
    expect(searchService(menus, "tárta")[0]!.sections[0]!.items.map((i) => i.name)).toEqual(["Tarta de queso"]);
    expect(searchService(menus, "pulpo")).toEqual([]);
    expect(searchService(menus, "  ")).toEqual(menus);
  });
});
