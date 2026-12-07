import { describe, expect, test } from "vitest";
import { isSafeFor } from "./allergens";
import { isAvailableAt, type Availability } from "./availability";
import { itemFormValues, menuFormValues, parseItemForm, parseMenuForm, type ItemFormValues } from "./menu";
import { formatPrice, parsePriceCents, priceInputValue } from "./price";

const item = (overrides: Partial<ItemFormValues> = {}): ItemFormValues => ({
  ...itemFormValues(),
  name: "Croquetas caseras",
  prices: [{ label: "", price: "9,50" }],
  allergens: ["MILK", "GLUTEN"],
  ...overrides,
});

describe("MENU-03 · precios", () => {
  test("MENU-03: \"12,5\" → 1250; \"12.50\" → 1250; \"abc\" → error", () => {
    expect(parsePriceCents("12,5")).toBe(1250);
    expect(parsePriceCents("12.50")).toBe(1250);
    expect(parsePriceCents("abc")).toBeNull();
    expect(parsePriceCents("12")).toBe(1200);
    expect(parsePriceCents(" 9,50 € ")).toBe(950);
    expect(parsePriceCents("1.250,00")).toBe(125000);
    expect(parsePriceCents("0")).toBe(0);
    // Tres cifras tras el separador son miles: 12.555 € pasa del máximo, casi seguro un error al escribir.
    expect(parsePriceCents("12,555")).toBeNull();
    expect(parsePriceCents("1.200")).toBe(120000);
    expect(parsePriceCents("-3")).toBeNull();
    expect(parsePriceCents("")).toBeNull();
    expect(parsePriceCents("99999999")).toBeNull();
  });

  test("MENU-01: formato español con IVA incluido", () => {
    expect(formatPrice(1250).replace(/ /g, " ")).toBe("12,50 €");
    expect(formatPrice(125000).replace(/ /g, " ")).toBe("1250,00 €");
    expect(priceInputValue(950)).toBe("9,50");
  });
});

describe("MENU-03 y MENU-05 · platos", () => {
  test("MENU-03: un plato con un precio se guarda en céntimos y con los alérgenos en orden oficial", () => {
    const result = parseItemForm(item(), "A_LA_CARTE");
    expect(result).toEqual({
      ok: true,
      data: {
        name: "Croquetas caseras",
        description: null,
        prices: [{ label: null, priceCents: 950 }],
        priceNote: null,
        allergens: ["GLUTEN", "MILK"],
        mayContain: [],
        tags: [],
        isAvailable: true,
        imageKey: null,
        keepName: false,
      },
    });
  });

  test("MENU-03: la foto y \"no traducir el nombre\" pasan del formulario", () => {
    const result = parseItemForm(item({ imageKey: " t/a/dish/x.webp ", keepName: true }), "A_LA_CARTE");
    expect(result.ok && { imageKey: result.data.imageKey, keepName: result.data.keepName }).toEqual({ imageKey: "t/a/dish/x.webp", keepName: true });
  });

  test("MENU-03: varios precios llevan etiqueta (copa / botella)", () => {
    const ok = parseItemForm(item({ prices: [{ label: "Copa", price: "3,5" }, { label: "Botella", price: "18" }] }), "A_LA_CARTE");
    expect(ok.ok && ok.data.prices).toEqual([
      { label: "Copa", priceCents: 350 },
      { label: "Botella", priceCents: 1800 },
    ]);
    const missing = parseItemForm(item({ prices: [{ label: "Copa", price: "3,5" }, { label: "", price: "18" }] }), "A_LA_CARTE");
    expect(missing).toEqual({ ok: false, errors: { prices: "INVALID", priceRows: { 1: "LABEL_REQUIRED" } } });
  });

  test("MENU-03: en la carta hace falta un precio o una nota; en el menú del día no", () => {
    expect(parseItemForm(item({ prices: [{ label: "", price: "" }] }), "A_LA_CARTE")).toMatchObject({ ok: false, errors: { prices: "REQUIRED" } });
    expect(parseItemForm(item({ prices: [{ label: "", price: "" }], priceNote: "Según mercado" }), "A_LA_CARTE")).toMatchObject({ ok: true, data: { prices: [], priceNote: "Según mercado" } });
    expect(parseItemForm(item({ prices: [{ label: "", price: "" }] }), "SET_MENU")).toMatchObject({ ok: true, data: { prices: [] } });
    expect(parseItemForm(item({ prices: [{ label: "", price: "doce" }] }), "SET_MENU")).toMatchObject({ ok: false, errors: { priceRows: { 0: "PRICE_INVALID" } } });
  });

  test("MENU-05: sin ningún alérgeno marcado hay que confirmarlo", () => {
    expect(parseItemForm(item({ allergens: [] }), "A_LA_CARTE")).toMatchObject({ ok: false, errors: { allergens: "CONFIRM_NONE" } });
    expect(parseItemForm(item({ allergens: [], noAllergensConfirmed: true }), "A_LA_CARTE")).toMatchObject({ ok: true, data: { allergens: [] } });
  });

  test("MENU-05: las trazas no repiten lo que ya lleva y se ignoran valores inventados", () => {
    const result = parseItemForm(item({ allergens: ["MILK"], mayContain: ["MILK", "TREE_NUTS", "CHOCOLATE"], tags: ["VEGAN", "X"] }), "A_LA_CARTE");
    expect(result).toMatchObject({ ok: true, data: { allergens: ["MILK"], mayContain: ["TREE_NUTS"], tags: ["VEGAN"] } });
  });

  test("MENU-04: marcar \"Agotado hoy\" guarda isAvailable = false", () => {
    expect(parseItemForm(item({ soldOut: true }), "A_LA_CARTE")).toMatchObject({ ok: true, data: { isAvailable: false } });
  });

  test("MENU-05: el filtro \"sin gluten\" oculta platos con GLUTEN en allergens o en mayContain", () => {
    expect(isSafeFor({ allergens: ["GLUTEN"], mayContain: [] }, ["GLUTEN"])).toBe(false);
    expect(isSafeFor({ allergens: [], mayContain: ["GLUTEN"] }, ["GLUTEN"])).toBe(false);
    expect(isSafeFor({ allergens: ["MILK"], mayContain: ["EGGS"] }, ["GLUTEN"])).toBe(true);
    expect(isSafeFor({ allergens: ["MILK"], mayContain: [] }, [])).toBe(true);
  });
});

describe("MENU-06 · cartas y disponibilidad", () => {
  const lunchWeekdays: Availability = [{ days: [1, 2, 3, 4, 5], from: "13:00", to: "16:00" }];

  test("MENU-06: carta L–V 13:00–16:00 está disponible un martes a las 14:00 en Madrid y no un sábado", () => {
    expect(isAvailableAt(lunchWeekdays, new Date("2026-12-01T13:00:00Z"), "Europe/Madrid")).toBe(true); // martes 14:00
    expect(isAvailableAt(lunchWeekdays, new Date("2026-12-05T13:00:00Z"), "Europe/Madrid")).toBe(false); // sábado 14:00
    expect(isAvailableAt(lunchWeekdays, new Date("2026-12-01T15:00:00Z"), "Europe/Madrid")).toBe(false); // martes 16:00
    expect(isAvailableAt(lunchWeekdays, new Date("2026-07-07T11:30:00Z"), "Europe/Madrid")).toBe(true); // martes 13:30 en verano
    expect(isAvailableAt(null, new Date(), "Europe/Madrid")).toBe(true);
  });

  test("MENU-06: un menú del día lleva precio cerrado y franjas válidas", () => {
    const values = { ...menuFormValues(), name: "Menú del día", type: "SET_MENU", setPrice: "14,5", schedule: "windows" };
    values.windows[0] = { days: ["5", "1", "2"], from: "13:00", to: "16:00" };
    expect(parseMenuForm(values)).toEqual({
      ok: true,
      data: { name: "Menú del día", description: null, type: "SET_MENU", setPriceCents: 1450, availability: [{ days: [1, 2, 5], from: "13:00", to: "16:00" }] },
    });
    expect(parseMenuForm({ ...values, setPrice: "" })).toMatchObject({ ok: false, errors: { setPrice: "REQUIRED" } });
    const backwards = { ...values, windows: [{ days: ["1"], from: "16:00", to: "13:00" }, ...values.windows.slice(1)] };
    expect(parseMenuForm(backwards)).toMatchObject({ ok: false, errors: { windows: "INVALID", windowRows: [0] } });
    expect(parseMenuForm({ ...values, windows: values.windows.map(() => ({ days: [], from: "", to: "" })) })).toMatchObject({ ok: false, errors: { windows: "REQUIRED" } });
  });

  test("MENU-02: una carta normal sin horario está siempre disponible", () => {
    expect(parseMenuForm({ ...menuFormValues(), name: "Carta" })).toEqual({
      ok: true,
      data: { name: "Carta", description: null, type: "A_LA_CARTE", setPriceCents: null, availability: null },
    });
  });
});
