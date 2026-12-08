import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { GET } from "./route";

describe("PLT-12 · panel instalable", () => {
  test("PLT-12: el manifest se llama Cubierto, abre /panel y trae los iconos de la marca", async () => {
    const response = GET();
    expect(response.headers.get("content-type")).toContain("application/manifest+json");
    const manifest = await response.json();
    expect(manifest).toMatchObject({ name: "Cubierto", short_name: "Cubierto", start_url: "/panel", display: "standalone", lang: "es" });
    const pngs = manifest.icons.filter((icon: { type: string }) => icon.type === "image/png");
    expect(pngs.map((icon: { sizes: string }) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === "maskable")).toBe(true);
    // Cada icono existe en public/ (si se renombra uno, el manifest no puede quedarse apuntando al viejo).
    for (const icon of manifest.icons as { src: string }[]) {
      expect(() => readFileSync(new URL(`../../../public${icon.src}`, import.meta.url))).not.toThrow();
    }
  });

  test("PLT-12: el service worker solo responde a navegaciones y guarda en caché la pantalla Sin conexión", () => {
    const sw = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");
    expect(sw).toContain('const OFFLINE_URL = "/sin-conexion.html"');
    expect(sw).toContain('request.mode !== "navigate"');
    // Nada de cachear páginas ni datos (00-plataforma PLT-12: sin funcionamiento sin conexión en el MVP).
    expect(sw).not.toMatch(/cache\.put\(/);
    const offline = readFileSync(new URL("../../../public/sin-conexion.html", import.meta.url), "utf8");
    expect(offline).toContain("<h1>Sin conexión</h1>");
    expect(offline).toContain('lang="es"');
  });
});
