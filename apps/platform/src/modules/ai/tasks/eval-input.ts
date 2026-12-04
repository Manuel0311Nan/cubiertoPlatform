import { readFileSync } from "node:fs";

/**
 * AI-08: en `evals.json`, una entrada con `"file": "fixtures/carta.jpg"` (MENU-11) se carga como
 * `{ data, mediaType }`: el JSON no puede llevar binarios. El resto de la entrada va tal cual.
 */
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

export function resolveEvalInput(folder: URL, input: unknown): unknown {
  if (input === null || typeof input !== "object" || !("file" in input) || typeof input.file !== "string") return input;
  const path = input.file;
  const mediaType = MEDIA_TYPES[path.split(".").pop()?.toLowerCase() ?? ""];
  if (!mediaType) throw new Error(`Tipo de archivo desconocido en los evals: ${path}`);
  return { ...input, file: { data: new Uint8Array(readFileSync(new URL(path, folder))), mediaType } };
}
