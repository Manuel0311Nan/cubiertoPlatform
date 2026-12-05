import { describe, expect, test } from "vitest";
import { isValidSpanishTaxId, normalizeTaxId } from "./tax-id";

describe("BILL-02 · formato del NIF antes de enviarlo a Stripe", () => {
  test("BILL-02: acepta DNI, NIE y NIF de sociedad con su control", () => {
    expect(isValidSpanishTaxId("12345678Z")).toBe(true);
    expect(isValidSpanishTaxId("x1234567l")).toBe(true);
    expect(isValidSpanishTaxId("B12345674")).toBe(true);
    expect(isValidSpanishTaxId("Q2826000H")).toBe(true);
  });

  test("BILL-02: rechaza una letra o un dígito de control equivocados y formatos raros", () => {
    expect(isValidSpanishTaxId("12345678A")).toBe(false);
    expect(isValidSpanishTaxId("B12345675")).toBe(false);
    expect(isValidSpanishTaxId("ESB12345674")).toBe(false);
    expect(isValidSpanishTaxId("")).toBe(false);
  });

  test("BILL-02: quita espacios, puntos y guiones y pasa a mayúsculas", () => {
    expect(normalizeTaxId(" b-12.345.674 ")).toBe("B12345674");
    expect(isValidSpanishTaxId(" b-12.345.674 ")).toBe(true);
  });
});
