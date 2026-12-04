import { defineTask } from "@cubierto/ai";
import { z } from "zod";
import { ALLERGENS, MENU_TAGS } from "@/modules/menu/domain/allergens";

/**
 * MENU-11 · `menu.import` v1: lee una foto de la carta (o unas páginas de un PDF) y devuelve sus
 * cartas, secciones y platos tal como están escritos. Nivel `standard`, sin datos personales (AI-07).
 *
 * - Una llamada por foto o grupo de páginas; el módulo de carta junta las partes (`menu/domain/menu-import.ts`).
 * - Los precios vuelven como texto ("12,50"): los convierte a céntimos el mismo validador del editor.
 * - Los alérgenos son solo sugerencias (`suggestedAllergens`): nunca se marcan solos (CLAUDE.md §11).
 * - Fuera del presupuesto mensual del local (`tenantBudget: false`): la paga Cubierto como parte del alta.
 *
 * Cambiar el prompt o los schemas obliga a crear v2 y a pasar `evals.json` (AI-08).
 */

export const IMPORT_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type ImportMediaType = (typeof IMPORT_MEDIA_TYPES)[number];

export const menuImportInput = z
  .object({
    file: z.object({ data: z.custom<Uint8Array>((value) => value instanceof Uint8Array, "no es un archivo"), mediaType: z.enum(IMPORT_MEDIA_TYPES) }),
    /** Solo con PDF: páginas que se leen en esta llamada (desde 1). */
    pages: z.object({ from: z.number().int().min(1), to: z.number().int().min(1) }).optional(),
    /** Parte que se lee y cuántas hay: el modelo sabe si continúa la anterior. */
    part: z.number().int().min(1),
    partsTotal: z.number().int().min(1),
  })
  .refine((input) => !input.pages || input.pages.to >= input.pages.from, "páginas al revés");

const nullableText = (max: number) => z.string().max(max).nullable();

const itemOutput = z.object({
  name: z.string().min(1).max(200),
  description: nullableText(600),
  /** Hasta 4 precios con su etiqueta ("Copa", "Botella", "Media"), como texto. */
  prices: z.array(z.object({ label: nullableText(60), price: z.string().max(40) })).max(4),
  /** "S/M", "según mercado", "por persona"… */
  priceNote: nullableText(120),
  tags: z.array(z.enum(MENU_TAGS)),
  suggestedAllergens: z.array(z.enum(ALLERGENS)),
});

const sectionOutput = z.object({
  /** null = la página empieza con platos sin título: continúan la sección anterior. */
  name: nullableText(120),
  note: nullableText(200),
  items: z.array(itemOutput).max(150),
});

const menuOutput = z.object({
  /** null = la página no dice qué carta es: continúa la anterior (o es la carta principal). */
  name: nullableText(120),
  kind: z.enum(["A_LA_CARTE", "SET_MENU"]),
  /** Solo menú del día o de grupo con precio cerrado, como texto. */
  setPrice: nullableText(40),
  sections: z.array(sectionOutput).max(60),
});

export const menuImportOutput = z.object({
  /** true si la imagen no es una carta o no se puede leer. */
  nothingFound: z.boolean(),
  menus: z.array(menuOutput).max(10),
});

export type MenuImportInput = z.infer<typeof menuImportInput>;
export type MenuImportOutput = z.infer<typeof menuImportOutput>;

const SYSTEM = `Lees cartas de restaurantes y bares de España a partir de fotos o PDF y las pasas a datos.
Copias lo que está escrito; no inventas nada.

Reglas:
- Devuelve las cartas que veas ("Carta", "Bebidas", "Menú del día", "Vinos"…), con sus secciones ("Entrantes", "Carnes", "Postres"…) y sus platos, en el orden en que aparecen.
- Nombres y descripciones tal como están escritos, con mayúsculas normales (si todo va en mayúsculas, pásalo a la forma habitual: "CROQUETAS DE JAMÓN" → "Croquetas de jamón"). Corrige solo erratas evidentes.
- "description" solo si la carta trae una descripción del plato; si no, null. No escribas descripciones tuyas.
- Precios tal como aparecen, como texto sin el símbolo €: "12,50". Si un plato tiene varios precios (copa y botella, ración y media, tapa y ración), un precio por cada uno con su etiqueta ("Copa", "Botella", "Media", "Ración", "Tapa"). Con un solo precio, etiqueta null.
- Si en vez de precio pone "S/M", "según mercado", "consultar" o similar, deja "prices" vacío y pon ese texto en "priceNote". Si el precio es por persona, por kilo o por unidad, ponlo también en "priceNote".
- Un menú con precio cerrado (menú del día, menú de grupo) es "SET_MENU" con su precio en "setPrice"; sus platos van sin precio salvo los suplementos. El resto es "A_LA_CARTE" con "setPrice" null.
- Si la página empieza con platos sin título de sección (continúan de la página anterior), pon esa sección con "name": null. Si la página no dice de qué carta es, pon la carta con "name": null.
- "tags": solo si la carta lo indica (símbolo o palabra): VEGETARIAN, VEGAN, SPICY, HOUSE_SPECIAL (de la casa, especialidad), NEW (novedad).
- "suggestedAllergens": los alérgenos que la carta indica para ese plato (iconos, números con leyenda o texto) y los que son evidentes por el nombre o la descripción (pan o rebozado → GLUTEN; queso, nata o bechamel → MILK; gambas → CRUSTACEANS; mejillones, pulpo o calamares → MOLLUSCS; huevo, tortilla o alioli → EGGS; pescado → FISH; frutos secos → TREE_NUTS). Son solo una sugerencia que el dueño revisará: ante la duda, no lo pongas.
- Si la imagen no es una carta o no se puede leer, "nothingFound": true y "menus" vacío.
- No añadas platos, precios ni información que no esté en la imagen.`;

function describePart(input: MenuImportInput): string {
  const lines = [
    input.partsTotal > 1 ? `Esta es la parte ${input.part} de ${input.partsTotal} de la misma carta.` : "La carta completa está en este archivo.",
  ];
  if (input.pages) lines.push(`Lee solo las páginas ${input.pages.from} a ${input.pages.to} del PDF.`);
  lines.push("Devuelve el JSON con lo que veas.");
  return lines.join("\n");
}

export const menuImportV1 = defineTask({
  id: "menu.import",
  version: 1,
  tier: "standard",
  input: menuImportInput,
  output: menuImportOutput,
  personalData: "none",
  maxOutputTokens: 8000,
  // Leer una foto con 40 platos lleva más que los 30 s generales (MENU-11).
  timeoutMs: 90_000,
  tenantBudget: false,
  buildPrompt: (input) => ({
    system: SYSTEM,
    prompt: describePart(input),
    files: [{ data: input.file.data, mediaType: input.file.mediaType }],
  }),
  check: (_input, output) => {
    if (!output.nothingFound && output.menus.every((menu) => menu.sections.every((section) => section.items.length === 0))) {
      return "sin platos y sin nothingFound";
    }
    return null;
  },
  // AI-08: la parte 1 abre la carta; las siguientes continúan su última sección y añaden otra.
  mock: (input) => ({
    nothingFound: false,
    menus: [
      {
        name: input.part === 1 ? "Carta" : null,
        kind: "A_LA_CARTE" as const,
        setPrice: null,
        sections: [
          {
            name: input.part === 1 ? "Entrantes" : null,
            note: null,
            items: [
              {
                name: input.part === 1 ? "Croquetas de jamón" : `Plato de la parte ${input.part}`,
                description: input.part === 1 ? "Seis unidades, hechas en casa." : null,
                prices: [{ label: "Media", price: "6,50" }, { label: "Ración", price: "11" }],
                priceNote: null,
                tags: [],
                suggestedAllergens: ["GLUTEN", "MILK", "EGGS"] as ("GLUTEN" | "MILK" | "EGGS")[],
              },
            ],
          },
          {
            name: input.part === 1 ? "Del mar" : `Sección de la parte ${input.part}`,
            note: null,
            items: [
              {
                name: input.part === 1 ? "Pulpo a la brasa" : `Otro plato de la parte ${input.part}`,
                description: null,
                prices: [],
                priceNote: "S/M",
                tags: [],
                suggestedAllergens: ["MOLLUSCS"] as "MOLLUSCS"[],
              },
            ],
          },
        ],
      },
    ],
  }),
});
