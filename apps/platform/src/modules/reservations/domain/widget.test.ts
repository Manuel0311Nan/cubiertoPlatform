import { describe, expect, test } from "vitest";
import { brandTheme, contrast, embedParams, parseBrandColor, WIDGET_HEIGHT_MESSAGE, widgetScript, widgetSnippet } from "./widget";

describe("RES-07 · widget de reservas", () => {
  test("RES-07: el color de marca solo admite #rrggbb (con o sin #)", () => {
    expect(parseBrandColor("#1F6F5C")).toBe("#1f6f5c");
    expect(parseBrandColor("1f6f5c")).toBe("#1f6f5c");
    expect(parseBrandColor("red")).toBeNull();
    expect(parseBrandColor("#fff")).toBeNull();
    expect(parseBrandColor("#1f6f5c;background:url(x)")).toBeNull();
    expect(parseBrandColor(undefined)).toBeNull();
  });

  test("RES-07: el texto del botón se lee sobre cualquier color de marca", () => {
    const dark = brandTheme("#1f3a5f");
    expect(dark.buttonText).toBe("#ffffff");
    expect(contrast(dark.button, dark.buttonText)).toBeGreaterThanOrEqual(4.5);
    const light = brandTheme("#f5d04c");
    expect(light.buttonText).toBe("#2b2118");
    expect(contrast(light.button, light.buttonText)).toBeGreaterThanOrEqual(4.5);
  });

  test("RES-07: un color claro no sirve de contorno de foco sobre el fondo", () => {
    expect(brandTheme("#f5d04c").accent).toBeNull();
    expect(brandTheme("#1f3a5f").accent).toBe("#1f3a5f");
  });

  test("RES-07: dentro del iframe los enlaces y formularios arrastran embed y color", () => {
    expect(embedParams(false, "#1f6f5c")).toEqual({});
    expect(embedParams(true, null)).toEqual({ embed: "1" });
    expect(embedParams(true, "#1f6f5c")).toEqual({ embed: "1", color: "1f6f5c" });
  });

  test("RES-07: el snippet del panel es el de la spec, con enlace normal sin JavaScript", () => {
    expect(widgetSnippet("https://app.cubierto.site", "casa-brezo", "Reservar mesa", "#1f6f5c")).toBe(
      '<script src="https://app.cubierto.site/embed.js" data-restaurant="casa-brezo" data-color="#1f6f5c" async></script>\n' +
        '<noscript><a href="https://app.cubierto.site/r/casa-brezo">Reservar mesa</a></noscript>',
    );
  });

  test("RES-07: embed.js apunta al origen de la plataforma y solo escucha sus mensajes", () => {
    const script = widgetScript("https://app.cubierto.site", 'Reservar "mesa"');
    expect(script).toContain('"origin":"https://app.cubierto.site"');
    expect(script).toContain('"title":"Reservar \\"mesa\\""');
    expect(script).toContain(WIDGET_HEIGHT_MESSAGE);
    expect(script).toContain("e.origin !== C.origin");
    expect(script).toContain("frames[i].contentWindow === e.source");
    expect(script).toContain('"/r/" + slug + "?embed=1"');
    // Se ejecuta en webs ajenas: sin sintaxis moderna que rompa en navegadores viejos.
    expect(script).not.toMatch(/=>|\bconst\b|\blet\b|`/);
  });
});
