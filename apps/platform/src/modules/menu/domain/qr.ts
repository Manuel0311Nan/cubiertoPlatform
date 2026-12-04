import QRCode from "qrcode";
import { QR_PATH } from "./menu";
import { publicMenuPath } from "./public";

/**
 * MENU-08 · QR general y por mesa. Funciones puras: qué dirección lleva cada QR, su dibujo y el
 * reparto en hojas. El QR apunta siempre a la plataforma (`app.<dominio>/c/<slug>`), así que
 * cambiar la carta no obliga a reimprimir.
 */

export const QR_PDF_PATH = `${QR_PATH}/tarjetas.pdf`;
export const QR_ZIP_PATH = `${QR_PATH}/codigos.zip`;
export const qrFilePath = (code: string, format: QrImageFormat) => `${QR_PATH}/archivo?codigo=${encodeURIComponent(code)}&formato=${format}`;

export const QR_IMAGE_FORMATS = ["png", "svg"] as const;
export type QrImageFormat = (typeof QR_IMAGE_FORMATS)[number];

/** El QR del local, sin mesa: barra, escaparate, redes. */
export const GENERAL_CODE = "general";

/**
 * Nivel M (15 % de redundancia): aguanta una mancha o un doblez sin hacer el código más denso de
 * lo necesario para una dirección de ~70 caracteres.
 */
const ERROR_CORRECTION = "M" as const;
/** Margen blanco alrededor, en módulos: el mínimo que piden los lectores (ISO/IEC 18004). */
export const QUIET_ZONE = 4;

export interface QrCode {
  /** `general` o el id de la mesa. */
  code: string;
  /** Etiqueta de la mesa ("7", "Terraza 2"); null en el general. */
  table: string | null;
  zone: string | null;
  url: string;
}

/** `https://app.cubierto.site/c/casa-brezo` o, con mesa, `…?t=<qrToken>`. */
export function qrTargetUrl(baseUrl: string, slug: string, qrToken?: string | null): string {
  const url = new URL(publicMenuPath(slug), baseUrl);
  if (qrToken) url.searchParams.set("t", qrToken);
  return url.toString();
}

/** Lo que se lee bajo el QR para quien no puede escanearlo: sin `https://` ni el token de la mesa. */
export function displayUrl(baseUrl: string, slug: string): string {
  const url = new URL(publicMenuPath(slug), baseUrl);
  return `${url.host}${url.pathname}`;
}

/** Módulos del QR: `true` = negro. Cuadrado, sin el margen. */
export function qrMatrix(text: string): boolean[][] {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: ERROR_CORRECTION });
  const size = modules.size;
  return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => modules.get(y, x) === 1));
}

/**
 * Trazado SVG de los módulos negros, una franja por cada racha horizontal, ya desplazado por el
 * margen. Se dibuja en un `viewBox` de `size + 2 · QUIET_ZONE` unidades.
 */
export function qrPath(matrix: readonly (readonly boolean[])[]): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x += 1;
      parts.push(`M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1h-${x - start}z`);
    }
  });
  return parts.join("");
}

export const qrViewBoxSize = (matrix: readonly unknown[]) => matrix.length + 2 * QUIET_ZONE;

/** SVG autónomo (negro sobre blanco, con margen) para descargar. */
export function qrSvg(text: string, title: string): string {
  const matrix = qrMatrix(text);
  const size = qrViewBoxSize(matrix);
  const escaped = title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 10}" height="${size * 10}" shape-rendering="crispEdges" role="img">` +
    `<title>${escaped}</title><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${qrPath(matrix)}"/></svg>\n`
  );
}

/** "casa-brezo-mesa-terraza-2": solo minúsculas sin tildes, números y guiones. */
export function slugifyFileName(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `casa-brezo-qr-general.svg`, `casa-brezo-qr-mesa-7.png`. */
export function qrFileName(slug: string, table: string | null, format: QrImageFormat): string {
  const which = table === null ? "general" : `mesa-${slugifyFileName(table) || "sin-nombre"}`;
  return `${slugifyFileName(slug)}-qr-${which}.${format}`;
}

/** Tarjetas A6 en un A4: 2 × 2 por hoja. */
export const CARDS_PER_SHEET = 4;

export function toSheets<T>(cards: readonly T[], perSheet = CARDS_PER_SHEET): T[][] {
  const sheets: T[][] = [];
  for (let i = 0; i < cards.length; i += perSheet) sheets.push(cards.slice(i, i + perSheet));
  return sheets;
}
