import { describe, expect, test } from "vitest";
import { splitByAvailability } from "./availability";
import { filterSections, matchesSearch, parseAvoid, type PublicItem, type PublicSection } from "./public";

const item = (name: string, overrides: Partial<PublicItem> = {}): PublicItem => ({
  id: name,
  name,
  description: null,
  prices: [{ label: null, priceCents: 900 }],
  priceNote: null,
  allergens: [],
  mayContain: [],
  tags: [],
  isAvailable: true,
  photo: null,
  keepName: false,
  ...overrides,
});

const sections: PublicSection[] = [
  {
    id: "s1",
    name: "Para compartir",
    description: null,
    items: [item("Croquetas de jamón", { allergens: ["GLUTEN", "MILK", "EGGS"] }), item("Torreznos"), item("Patatas bravas", { mayContain: ["GLUTEN"] })],
  },
  { id: "s2", name: "Postres", description: null, items: [item("Tarta de queso", { allergens: ["MILK", "EGGS", "GLUTEN"] })] },
];

describe("MENU-01, MENU-05 · carta pública", () => {
  test("MENU-05: el filtro \"sin gluten\" oculta platos con GLUTEN en allergens o en mayContain", () => {
    const { sections: visible, hidden } = filterSections(sections, ["GLUTEN"], "");
    expect(visible.map((s) => [s.name, s.items.map((i) => i.name)])).toEqual([["Para compartir", ["Torreznos"]]]);
    expect(hidden).toBe(3);
  });

  test("MENU-05: sin filtros se ve todo", () => {
    expect(filterSections(sections, [], "").hidden).toBe(0);
  });

  test("MENU-01: el buscador no distingue mayúsculas ni tildes y busca todas las palabras", () => {
    expect(matchesSearch({ name: "Croquetas de jamón", description: null }, "JAMON croq")).toBe(true);
    expect(matchesSearch({ name: "Tarta", description: "de queso al horno" }, "queso")).toBe(true);
    expect(matchesSearch({ name: "Tarta", description: null }, "pulpo")).toBe(false);
    expect(filterSections(sections, [], "tarta").sections.map((s) => s.name)).toEqual(["Postres"]);
  });

  test("MENU-05: solo se aceptan alérgenos de la lista oficial", () => {
    expect(parseAvoid(["milk,GLUTEN", "chocolate", "GLUTEN"])).toEqual(["GLUTEN", "MILK"]);
  });

  test("MENU-06: las cartas fuera de su horario van aparte, en su orden", () => {
    const menus = [
      { id: "carta", availability: null },
      { id: "dia", availability: [{ days: [1, 2, 3, 4, 5], from: "13:00", to: "16:00" }] },
    ];
    const saturday = new Date("2026-12-05T13:00:00Z");
    expect(splitByAvailability(menus, saturday, "Europe/Madrid")).toEqual({ now: [menus[0]], later: [menus[1]] });
    const tuesday = new Date("2026-12-01T13:00:00Z");
    expect(splitByAvailability(menus, tuesday, "Europe/Madrid").now.map((m) => m.id)).toEqual(["carta", "dia"]);
  });
});
