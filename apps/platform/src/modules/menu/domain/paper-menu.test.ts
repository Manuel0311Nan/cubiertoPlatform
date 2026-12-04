import { describe, expect, test } from "vitest";
import { itemPricesChanged, joinList, paperMenuFileName, paperMenuPath, printedOn } from "./paper-menu";

describe("MENU-10 · carta en papel", () => {
  test("MENU-10: la fecha del pie va en la zona del local", () => {
    // 23:30 UTC del 31/12 ya es 1 de enero en Madrid.
    expect(printedOn(new Date(Date.UTC(2026, 11, 31, 23, 30)), "Europe/Madrid")).toBe("1 de enero de 2027");
    expect(printedOn(new Date(Date.UTC(2026, 11, 31, 23, 30)), "Atlantic/Canary")).toBe("31 de diciembre de 2026");
  });

  test("MENU-10: listas de alérgenos con «y» al final", () => {
    expect(joinList([])).toBe("");
    expect(joinList(["Gluten"])).toBe("Gluten");
    expect(joinList(["Gluten", "Huevo", "Leche"])).toBe("Gluten, Huevo y Leche");
  });

  test("MENU-10: nombre del archivo y dirección de descarga", () => {
    expect(paperMenuFileName("casa-brezo", "Menú del día", "a5")).toBe("casa-brezo-carta-menu-del-dia-a5.pdf");
    expect(paperMenuPath("m1", "a4")).toBe("/panel/carta/m1/imprimir?formato=a4");
  });

  test("MENU-10: aviso de reimprimir solo si cambia lo que el papel dice del precio", () => {
    const base = { prices: [{ label: "Copa", priceCents: 350 }], priceNote: null };
    expect(itemPricesChanged(base, { prices: [{ label: "Copa", priceCents: 350 }], priceNote: null })).toBe(false);
    expect(itemPricesChanged(base, { prices: [{ label: "Copa", priceCents: 400 }], priceNote: null })).toBe(true);
    expect(itemPricesChanged(base, { prices: [{ label: "Vaso", priceCents: 350 }], priceNote: null })).toBe(true);
    expect(itemPricesChanged(base, { prices: [...base.prices, { label: "Botella", priceCents: 1800 }], priceNote: null })).toBe(true);
    expect(itemPricesChanged(base, { ...base, priceNote: "según mercado" })).toBe(true);
  });
});
