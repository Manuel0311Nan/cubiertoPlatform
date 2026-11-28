/**
 * Los 14 alérgenos de declaración obligatoria (Reglamento UE 1169/2011, 02-carta-qr §4), en el
 * orden en que se muestran. La lista es cerrada: el local no la edita. Los nombres en cada idioma
 * están en el diccionario (`es.menu.allergens`).
 */
export const ALLERGENS = [
  "GLUTEN",
  "CRUSTACEANS",
  "EGGS",
  "FISH",
  "PEANUTS",
  "SOY",
  "MILK",
  "TREE_NUTS",
  "CELERY",
  "MUSTARD",
  "SESAME",
  "SULPHITES",
  "LUPIN",
  "MOLLUSCS",
] as const;

export type AllergenKey = (typeof ALLERGENS)[number];

export const MENU_TAGS = ["VEGETARIAN", "VEGAN", "SPICY", "HOUSE_SPECIAL", "NEW"] as const;
export type MenuTagKey = (typeof MENU_TAGS)[number];

/** Ordena según la lista oficial y quita repetidos (lo que llega de un formulario puede venir en cualquier orden). */
export function sortAllergens<T extends AllergenKey>(values: readonly T[]): T[] {
  return [...new Set(values)].sort((a, b) => ALLERGENS.indexOf(a) - ALLERGENS.indexOf(b));
}

/**
 * MENU-05: ¿se ve este plato con el filtro "Sin <alérgeno>"? No, si lo lleva o puede llevar
 * trazas: ante la duda, se oculta.
 */
export function isSafeFor(item: { allergens: readonly AllergenKey[]; mayContain: readonly AllergenKey[] }, avoid: readonly AllergenKey[]): boolean {
  return avoid.every((allergen) => !item.allergens.includes(allergen) && !item.mayContain.includes(allergen));
}
