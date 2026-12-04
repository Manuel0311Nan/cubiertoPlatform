import { join } from "node:path";
import { Font } from "@react-pdf/renderer";

/**
 * Bricolage Grotesque (la única tipografía de Cubierto, diseno/README §2) para los PDF.
 * Archivos WOFF estáticos de @fontsource: react-pdf no lee fuentes variables. Van dos familias
 * por peso, latín y latín extendido; react-pdf pasa a la segunda si falta un carácter (ő, ł…).
 * En Vercel, `outputFileTracingIncludes` de next.config.ts mete estos archivos en la función.
 */
export const PDF_FONT_FAMILY = ["Bricolage", "BricolageExt"];

const FILES = join(process.cwd(), "node_modules/@fontsource/bricolage-grotesque/files");
const WEIGHTS = [400, 700] as const;

let registered = false;

export function registerPdfFonts(): void {
  if (registered) return;
  for (const [family, subset] of [
    ["Bricolage", "latin"],
    ["BricolageExt", "latin-ext"],
  ] as const) {
    Font.register({ family, fonts: WEIGHTS.map((fontWeight) => ({ src: join(FILES, `bricolage-grotesque-${subset}-${fontWeight}-normal.woff`), fontWeight })) });
  }
  // Sin guiones automáticos: un nombre de plato partido con guion se lee peor que en dos líneas.
  Font.registerHyphenationCallback((word) => [word]);
  registered = true;
}
