/**
 * RES-07 · Widget de reservas para la web del local. Funciones puras: el script `embed.js`, el
 * color de marca que llega en la dirección del iframe y el snippet que se copia desde el panel.
 */

/** Mensaje que manda la página embebida a la web que la contiene con su altura. */
export const WIDGET_HEIGHT_MESSAGE = "cubierto:reservas:height";

/** Límites de la altura que acepta el script (px): ni un iframe aplastado ni uno infinito. */
export const WIDGET_MIN_HEIGHT = 320;
export const WIDGET_MAX_HEIGHT = 6000;

const HEX = /^#?([0-9a-f]{6})$/i;

/**
 * Color de marca del atributo `data-color` del snippet o del parámetro `color` del iframe. Solo
 * `#rrggbb` (o sin `#`); cualquier otra cosa se ignora y sale el tema por defecto.
 */
export function parseBrandColor(raw: string | null | undefined): string | null {
  const match = raw ? HEX.exec(raw.trim()) : null;
  return match ? `#${match[1]!.toLowerCase()}` : null;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Luminancia relativa de WCAG 2.1 de un `#rrggbb`. */
export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** Contraste de WCAG 2.1 entre dos colores (1 a 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Tinta y fondo del tema público de reservas (`ui/public-theme.ts`). */
export const THEME_INK = "#2b2118";
export const THEME_BG = "#fbfaf6";

export interface BrandTheme {
  /** Fondo del botón principal. */
  button: string;
  /** Texto del botón principal: tinta o blanco, el que más contraste dé. */
  buttonText: string;
  /** Contorno de foco y acentos: el color de marca solo si se ve sobre el fondo (3:1); si no, null. */
  accent: string | null;
}

/**
 * Tema del widget con el color de marca del local. El botón siempre se lee (AA para texto grande:
 * se elige tinta o blanco según el color); el contorno de foco solo toma el color si se distingue
 * del fondo, porque un amarillo claro dejaría el foco invisible.
 */
export function brandTheme(color: string): BrandTheme {
  const buttonText = contrast(color, "#ffffff") >= contrast(color, THEME_INK) ? "#ffffff" : THEME_INK;
  return { button: color, buttonText, accent: contrast(color, THEME_BG) >= 3 ? color : null };
}

/** Parámetros que el iframe arrastra en cada enlace y formulario para seguir embebido. */
export function embedParams(embed: boolean, color: string | null): Record<string, string> {
  if (!embed) return {};
  return color ? { embed: "1", color: color.slice(1) } : { embed: "1" };
}

/**
 * Snippet que el dueño pega en su web: el script y, sin JavaScript, un enlace normal a la página de
 * reservas (CLAUDE.md §7: lo básico funciona sin JavaScript).
 */
export function widgetSnippet(origin: string, slug: string, linkText: string, color?: string | null): string {
  const colorAttr = color ? ` data-color="${color}"` : "";
  return [
    `<script src="${origin}/embed.js" data-restaurant="${slug}"${colorAttr} async></script>`,
    `<noscript><a href="${origin}/r/${slug}">${linkText}</a></noscript>`,
  ].join("\n");
}

/**
 * `app.<dominio>/embed.js`: por cada `<script data-restaurant>` de la página inserta, justo detrás,
 * un iframe a `/r/<slug>?embed=1` y ajusta su altura con los mensajes de la página embebida. Solo
 * escucha mensajes de `origin` y de sus propios iframes. ES5 a propósito: se ejecuta en webs ajenas.
 */
export function widgetScript(origin: string, iframeTitle: string): string {
  const config = JSON.stringify({ origin, title: iframeTitle, type: WIDGET_HEIGHT_MESSAGE, min: WIDGET_MIN_HEIGHT, max: WIDGET_MAX_HEIGHT });
  return `/* Cubierto · widget de reservas (RES-07) */
(function () {
  var C = ${config};
  var w = window;
  var frames = w.__cubiertoReservas || (w.__cubiertoReservas = []);
  if (!frames.listening) {
    frames.listening = true;
    w.addEventListener("message", function (e) {
      var d = e.data;
      if (e.origin !== C.origin || !d || d.type !== C.type || typeof d.height !== "number") return;
      for (var i = 0; i < frames.length; i++) {
        if (frames[i].contentWindow === e.source) {
          frames[i].style.height = Math.min(Math.max(Math.ceil(d.height), C.min), C.max) + "px";
        }
      }
    });
  }
  var scripts = document.querySelectorAll("script[data-restaurant]");
  for (var i = 0; i < scripts.length; i++) {
    var s = scripts[i];
    if (s.getAttribute("data-cubierto-ready")) continue;
    var slug = s.getAttribute("data-restaurant") || "";
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) continue;
    s.setAttribute("data-cubierto-ready", "1");
    var color = (s.getAttribute("data-color") || "").replace("#", "");
    var src = C.origin + "/r/" + slug + "?embed=1" + (/^[0-9a-fA-F]{6}$/.test(color) ? "&color=" + color : "");
    var f = document.createElement("iframe");
    f.src = src;
    f.title = s.getAttribute("data-title") || C.title;
    f.loading = "lazy";
    f.style.cssText = "display:block;width:100%;max-width:40rem;height:760px;border:0;margin:0 auto;";
    s.parentNode.insertBefore(f, s.nextSibling);
    frames.push(f);
  }
})();
`;
}
