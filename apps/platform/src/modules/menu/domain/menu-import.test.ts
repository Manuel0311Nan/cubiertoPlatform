import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { checkUpload, countPdfPages, effectiveImportStatus, IMPORT_LIMITS, mergeImportedParts, planParts, type ReadPart } from "./menu-import";

const names = { menu: "Carta", section: "Platos" };
const MB = 1024 * 1024;
const photo = (size = 300_000) => ({ name: "carta.jpg", type: "image/jpeg", size });
const pdf = (size = 500_000) => ({ name: "carta.pdf", type: "application/pdf", size });

type ReadItem = ReadPart["menus"][number]["sections"][number]["items"][number];
const item = (name: string, overrides: Partial<ReadItem> = {}): ReadItem => ({
  name,
  description: null,
  prices: [{ label: null, price: "9,50" }],
  priceNote: null,
  tags: [],
  suggestedAllergens: [],
  ...overrides,
});
const part = (menus: ReadPart["menus"]): ReadPart => ({ nothingFound: false, menus });

describe("MENU-11 · lo que se puede subir", () => {
  test("MENU-11: hasta 8 fotos o un PDF, sin mezclar y sin pasar de 4 MB", () => {
    expect(checkUpload([])).toBe("NO_FILES");
    expect(checkUpload([{ name: "", type: "application/octet-stream", size: 0 }])).toBe("NO_FILES");
    expect(checkUpload([photo(), photo()])).toBeNull();
    expect(checkUpload(Array.from({ length: IMPORT_LIMITS.images }, () => photo(100_000)))).toBeNull();
    expect(checkUpload(Array.from({ length: IMPORT_LIMITS.images + 1 }, () => photo(100_000)))).toBe("TOO_MANY_IMAGES");
    expect(checkUpload([photo(), pdf()])).toBe("MIXED");
    expect(checkUpload([pdf(), pdf()])).toBe("TOO_MANY_PDFS");
    expect(checkUpload([{ name: "carta.heic", type: "image/heic", size: 100 }])).toBe("UNSUPPORTED_TYPE");
    expect(checkUpload([photo(3 * MB), photo(2 * MB)])).toBe("TOO_LARGE");
  });

  test("MENU-11: un PDF se lee de 2 en 2 páginas; las fotos, de una en una", () => {
    const bytes = new Uint8Array(readFileSync(new URL("../../ai/tasks/menu-import/fixtures/carta-3-paginas.pdf", import.meta.url)));
    expect(countPdfPages(bytes)).toBe(3);
    expect(planParts(1, 3)).toEqual([
      { fileIndex: 0, pages: { from: 1, to: 2 } },
      { fileIndex: 0, pages: { from: 3, to: 3 } },
    ]);
    expect(planParts(1, 0)).toEqual([{ fileIndex: 0 }]);
    expect(planParts(3, null)).toEqual([{ fileIndex: 0 }, { fileIndex: 1 }, { fileIndex: 2 }]);
  });

  test("MENU-11: una importación colgada más de 10 minutos cuenta como fallida", () => {
    const started = new Date("2026-12-04T20:00:00Z");
    expect(effectiveImportStatus("RUNNING", started, new Date("2026-12-04T20:05:00Z"))).toBe("RUNNING");
    expect(effectiveImportStatus("RUNNING", started, new Date("2026-12-04T20:11:00Z"))).toBe("FAILED");
    expect(effectiveImportStatus("DONE", started, new Date("2026-12-05T20:00:00Z"))).toBe("DONE");
  });
});

describe("MENU-11 · juntar lo leído", () => {
  test("MENU-11: una página sin títulos continúa la carta y la sección anteriores", () => {
    const menus = mergeImportedParts(
      [
        part([{ name: "Carta", kind: "A_LA_CARTE", setPrice: null, sections: [{ name: "Entrantes", note: null, items: [item("Croquetas")] }] }]),
        part([
          {
            name: null,
            kind: "A_LA_CARTE",
            setPrice: null,
            sections: [
              { name: null, note: null, items: [item("Pimientos de padrón")] },
              { name: "Carnes", note: null, items: [item("Secreto ibérico")] },
            ],
          },
        ]),
      ],
      names,
    );
    expect(menus).toHaveLength(1);
    expect(menus[0]!.sections.map((s) => [s.name, s.items.map((i) => i.name)])).toEqual([
      ["Entrantes", ["Croquetas", "Pimientos de padrón"]],
      ["Carnes", ["Secreto ibérico"]],
    ]);
  });

  test("MENU-11: la misma carta o sección en otra foto se junta aunque cambien tildes o mayúsculas", () => {
    const menus = mergeImportedParts(
      [
        part([{ name: "Bebidas", kind: "A_LA_CARTE", setPrice: null, sections: [{ name: "Cafés", note: null, items: [item("Solo")] }] }]),
        part([{ name: "BEBIDAS", kind: "A_LA_CARTE", setPrice: null, sections: [{ name: "cafes", note: null, items: [item("Cortado")] }] }]),
      ],
      names,
    );
    expect(menus).toHaveLength(1);
    expect(menus[0]!.sections).toHaveLength(1);
    expect(menus[0]!.sections[0]!.items.map((i) => i.name)).toEqual(["Solo", "Cortado"]);
  });

  test("MENU-03 y MENU-11: precios a céntimos, varios precios con etiqueta, S/M como nota y lo ilegible como nota", () => {
    const [menu] = mergeImportedParts(
      [
        part([
          {
            name: null,
            kind: "A_LA_CARTE",
            setPrice: null,
            sections: [
              {
                name: "Vinos",
                note: null,
                items: [
                  item("Rioja", { prices: [{ label: "Copa", price: "3,50" }, { label: "Botella", price: "19.00 €" }] }),
                  item("Pulpo", { prices: [], priceNote: "S/M" }),
                  item("Percebes", { prices: [{ label: null, price: "consultar" }] }),
                ],
              },
            ],
          },
        ]),
      ],
      names,
    );
    const [rioja, pulpo, percebes] = menu!.sections[0]!.items;
    expect(menu!.name).toBe("Carta");
    expect(rioja!.prices).toEqual([
      { label: "Copa", priceCents: 350 },
      { label: "Botella", priceCents: 1900 },
    ]);
    expect(pulpo).toMatchObject({ prices: [], priceNote: "S/M" });
    expect(percebes).toMatchObject({ prices: [], priceNote: "consultar" });
  });

  test("MENU-06 y MENU-11: el menú del día con precio legible es SET_MENU; sin precio, carta normal", () => {
    const menus = mergeImportedParts(
      [
        part([
          { name: "Menú del día", kind: "SET_MENU", setPrice: "14,50", sections: [{ name: "Primeros", note: "A elegir", items: [item("Lentejas", { prices: [] })] }] },
          { name: "Menú de grupo", kind: "SET_MENU", setPrice: null, sections: [{ name: "Entrantes", note: null, items: [item("Ibéricos", { prices: [] })] }] },
        ]),
      ],
      names,
    );
    expect(menus.map((m) => [m.name, m.type, m.setPriceCents])).toEqual([
      ["Menú del día", "SET_MENU", 1450],
      ["Menú de grupo", "A_LA_CARTE", null],
    ]);
    expect(menus[0]!.sections[0]!.description).toBe("A elegir");
  });

  test("MENU-11: sin nada legible no sale ninguna carta; los alérgenos sugeridos salen ordenados y sin repetir", () => {
    expect(mergeImportedParts([{ nothingFound: true, menus: [] }], names)).toEqual([]);
    expect(mergeImportedParts([part([{ name: "Carta", kind: "A_LA_CARTE", setPrice: null, sections: [{ name: "Vacía", note: null, items: [] }] }])], names)).toEqual([]);
    const [menu] = mergeImportedParts(
      [part([{ name: null, kind: "A_LA_CARTE", setPrice: null, sections: [{ name: null, note: null, items: [item("Croquetas", { suggestedAllergens: ["MILK", "GLUTEN", "MILK"] })] }] }])],
      names,
    );
    expect(menu!.sections[0]!.name).toBe("Platos");
    expect(menu!.sections[0]!.items[0]!.suggestedAllergens).toEqual(["GLUTEN", "MILK"]);
  });
});
