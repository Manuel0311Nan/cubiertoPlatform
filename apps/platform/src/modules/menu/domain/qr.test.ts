import { describe, expect, test } from "vitest";
import { displayUrl, qrFileName, qrMatrix, qrPath, qrSvg, qrTargetUrl, qrViewBoxSize, QUIET_ZONE, slugifyFileName, toSheets } from "./qr";

const BASE = "https://app.cubierto.site";

describe("MENU-08: dirección de cada QR", () => {
  test("MENU-08: el general apunta a /c/<slug> y el de mesa añade ?t=<qrToken>", () => {
    expect(qrTargetUrl(BASE, "casa-brezo")).toBe("https://app.cubierto.site/c/casa-brezo");
    expect(qrTargetUrl(BASE, "casa-brezo", "AbC_123-xyzAbC_123-xy")).toBe("https://app.cubierto.site/c/casa-brezo?t=AbC_123-xyzAbC_123-xy");
  });

  test("MENU-08: el QR apunta siempre a la plataforma, aunque la base lleve ruta o barra final", () => {
    expect(qrTargetUrl("https://app.cubierto.site/panel/", "casa-brezo")).toBe("https://app.cubierto.site/c/casa-brezo");
  });

  test("MENU-08: la dirección corta para leer no lleva https ni token", () => {
    expect(displayUrl(BASE, "casa-brezo")).toBe("app.cubierto.site/c/casa-brezo");
  });
});

describe("MENU-08: dibujo del QR", () => {
  const url = qrTargetUrl(BASE, "casa-brezo", "AbC_123-xyzAbC_123-xy");

  test("MENU-08: la matriz es cuadrada, con los tres patrones de posición", () => {
    const m = qrMatrix(url);
    const n = m.length;
    expect(m.every((row) => row.length === n)).toBe(true);
    // Esquinas de los patrones de posición: negras, con su anillo blanco dentro.
    for (const [y, x] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) {
      expect(m[y]![x]).toBe(true);
      expect(m[y + 1]![x + 1]).toBe(false);
      expect(m[y + 3]![x + 3]).toBe(true);
    }
  });

  test("MENU-08: el trazado cubre exactamente los módulos negros, desplazados por el margen", () => {
    const m = qrMatrix(url);
    const dark = m.flat().filter(Boolean).length;
    const path = qrPath(m);
    const covered = [...path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)].reduce((sum, match) => {
      expect(Number(match[1])).toBeGreaterThanOrEqual(QUIET_ZONE);
      expect(match[3]).toBe(match[4]);
      return sum + Number(match[3]);
    }, 0);
    expect(covered).toBe(dark);
    expect(qrViewBoxSize(m)).toBe(m.length + 2 * QUIET_ZONE);
  });

  test("MENU-08: el SVG es autónomo, con fondo blanco y el título escapado", () => {
    const svg = qrSvg(url, "Bar <Pepe> & Co · Mesa 7");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(svg).toContain('<rect width="');
    expect(svg).toContain("<title>Bar &lt;Pepe&gt; &amp; Co · Mesa 7</title>");
  });

  test("MENU-08: una dirección distinta da otro dibujo", () => {
    expect(qrPath(qrMatrix(qrTargetUrl(BASE, "casa-brezo")))).not.toBe(qrPath(qrMatrix(url)));
  });
});

describe("MENU-08: nombres de archivo y hojas", () => {
  test("MENU-08: nombres sin tildes ni espacios", () => {
    expect(slugifyFileName("Terraza Señorío 2")).toBe("terraza-senorio-2");
    expect(qrFileName("casa-brezo", null, "svg")).toBe("casa-brezo-qr-general.svg");
    expect(qrFileName("casa-brezo", "Terraza 2", "png")).toBe("casa-brezo-qr-mesa-terraza-2.png");
    expect(qrFileName("casa-brezo", "★", "png")).toBe("casa-brezo-qr-mesa-sin-nombre.png");
  });

  test("MENU-08: cuatro tarjetas A6 por hoja A4", () => {
    expect(toSheets([1, 2, 3, 4, 5, 6]).map((s) => s.length)).toEqual([4, 2]);
    expect(toSheets([])).toEqual([]);
  });
});
