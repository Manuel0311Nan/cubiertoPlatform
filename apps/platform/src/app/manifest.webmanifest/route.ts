import type { MetadataRoute } from "next";

/**
 * PLT-12 · manifest del panel instalable (`app.<PLATFORM_DOMAIN>/manifest.webmanifest`). Es una
 * ruta y no `app/manifest.ts` a propósito: Next enlazaría ese en todas las páginas, también en la
 * carta y las reservas del comensal, y no queremos ofrecerle instalar el panel. Lo enlazan solo la
 * entrada y el panel (`manifest` en sus metadatos).
 */
export const dynamic = "force-static";

const manifest: MetadataRoute.Manifest = {
  id: "/panel",
  name: "Cubierto",
  short_name: "Cubierto",
  description: "Reservas, sala y carta de tu local.",
  lang: "es",
  dir: "ltr",
  start_url: "/panel",
  scope: "/",
  display: "standalone",
  // Colores de marca (globals.css): fondo `--paper` y barra `--bottle`, el del icono.
  background_color: "#f7f8f5",
  theme_color: "#1d4a3a",
  icons: [
    { src: "/brand/cubierto-icono-app.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    { src: "/brand/cubierto-icono-app-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/brand/cubierto-icono-app-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    // El icono de app ocupa todo el cuadrado con el símbolo dentro de la zona segura: sirve recortado.
    { src: "/brand/cubierto-icono-app-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};

export function GET() {
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
