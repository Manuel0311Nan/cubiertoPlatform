import { describe, expect, test } from "vitest";
import { CARTA_DICTIONARIES } from "@/i18n/carta-locales";
import { describeAvailabilityIn } from "../ui/format";
import { localizeMenus, type PublicItem, type PublicMenuData } from "./public";
import { chunk, effectiveStatus, needsTranslation, parseEntityKey, pickLocale, readFields, sourceHash, translate } from "./translation";

const croquetas = { name: "Croquetas de jamón", description: "Seis unidades", priceNote: null, keepName: false };

describe("MENU-07 · reglas de la traducción", () => {
  test("MENU-07: la huella cambia si cambia el español o \"no traducir el nombre\", y no por espacios", () => {
    const hash = sourceHash(croquetas);
    expect(sourceHash({ ...croquetas, name: " Croquetas de jamón " })).toBe(hash);
    expect(sourceHash({ ...croquetas, name: "Croquetas de jamón ibérico" })).not.toBe(hash);
    expect(sourceHash({ ...croquetas, description: "Ocho unidades" })).not.toBe(hash);
    expect(sourceHash({ ...croquetas, keepName: true })).not.toBe(hash);
    expect(sourceHash({ name: "Carta", description: null })).toBe(sourceHash({ name: "Carta", description: null, priceNote: null, keepName: false }));
  });

  test("MENU-07: una traducción hecha sobre otro español cuenta como STALE y se vuelve a traducir", () => {
    const hash = sourceHash(croquetas);
    expect(effectiveStatus({ status: "REVIEWED", sourceHash: hash }, hash)).toBe("REVIEWED");
    expect(effectiveStatus({ status: "REVIEWED", sourceHash: "otra" }, hash)).toBe("STALE");
    expect(effectiveStatus(null, hash)).toBeNull();
    expect(needsTranslation({ status: "DRAFT_AI", sourceHash: hash }, hash)).toBe(false);
    expect(needsTranslation({ status: "REVIEWED", sourceHash: "otra" }, hash)).toBe(true);
    expect(needsTranslation(null, hash)).toBe(true);
  });

  test("MENU-07: con el español cambiado, la carta pública vuelve al español", () => {
    const translation = { fields: { name: "Ham croquettes", description: "Six pieces" }, sourceHash: sourceHash(croquetas) };
    expect(translate(croquetas, translation)).toMatchObject({ name: "Ham croquettes", description: "Six pieces" });
    const changed = { ...croquetas, name: "Croquetas de jamón ibérico" };
    expect(translate(changed, translation)).toBe(changed);
  });

  test("MENU-07: \"no traducir el nombre\" deja el nombre; un campo que falta sale en español", () => {
    const pulpo = { name: "Pulpo a feira", description: "Con cachelos", priceNote: "según mercado", keepName: true };
    const result = translate(pulpo, { fields: { name: "Octopus", description: "With potatoes" }, sourceHash: sourceHash(pulpo) });
    expect(result).toMatchObject({ name: "Pulpo a feira", description: "With potatoes", priceNote: "según mercado" });
  });

  test("MENU-07: claves y campos guardados se leen sin fiarse", () => {
    expect(parseEntityKey("MenuItem:abc")).toEqual({ type: "MenuItem", id: "abc" });
    expect(parseEntityKey("Tenant:abc")).toBeNull();
    expect(parseEntityKey("MenuItem:a:b")).toBeNull();
    expect(readFields({ name: "Ham", description: "" })).toEqual({ name: "Ham", description: undefined, priceNote: undefined });
    expect(readFields({ name: "" })).toBeNull();
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  test("MENU-07: idioma de la carta: el elegido, si no el del navegador, si no español", () => {
    expect(pickLocale("en", null, ["en", "fr"])).toBe("en");
    expect(pickLocale("de", "de-DE", ["en"])).toBe("es");
    expect(pickLocale(undefined, "fr-FR,fr;q=0.9,en;q=0.8", ["en", "fr"])).toBe("fr");
    expect(pickLocale(undefined, "de-DE,en;q=0.5", ["en"])).toBe("en");
    expect(pickLocale(undefined, "en;q=0.2,fr;q=0.8", ["en", "fr"])).toBe("fr");
    expect(pickLocale("es", "en", ["en"])).toBe("es");
    expect(pickLocale(undefined, "en", [])).toBe("es");
  });
});

describe("MENU-07 · carta pública en otro idioma", () => {
  const item = (id: string, name: string, keepName = false): PublicItem => ({
    id,
    name,
    description: null,
    prices: [{ label: null, priceCents: 900 }],
    priceNote: null,
    allergens: ["GLUTEN"],
    mayContain: [],
    tags: [],
    isAvailable: true,
    photo: null,
    keepName,
  });
  const data: Pick<PublicMenuData, "menus" | "translations"> = {
    menus: [
      {
        id: "m1",
        name: "Carta",
        description: null,
        type: "A_LA_CARTE",
        setPriceCents: null,
        availability: null,
        sections: [{ id: "s1", name: "Para compartir", description: null, items: [item("i1", "Croquetas"), item("i2", "Bravas"), item("i3", "Pulpo a feira", true)] }],
      },
    ],
    translations: {
      locales: ["en"],
      byLocale: {
        en: {
          "Menu:m1": { fields: { name: "Menu" }, sourceHash: sourceHash({ name: "Carta", description: null }) },
          "MenuSection:s1": { fields: { name: "To share" }, sourceHash: sourceHash({ name: "Para compartir", description: null }) },
          "MenuItem:i1": { fields: { name: "Croquettes" }, sourceHash: sourceHash({ name: "Croquetas", description: null, priceNote: null, keepName: false }) },
        },
      },
    },
  };

  test("MENU-07: lo revisado sale traducido; lo demás, en español, y se avisa", () => {
    const { menus, partial } = localizeMenus(data, "en");
    expect(menus[0]!.name).toBe("Menu");
    expect(menus[0]!.sections[0]!.name).toBe("To share");
    expect(menus[0]!.sections[0]!.items.map((i) => i.name)).toEqual(["Croquettes", "Bravas", "Pulpo a feira"]);
    expect(partial).toBe(true);
    expect(localizeMenus(data, "es")).toEqual({ menus: data.menus, partial: false });
  });

  test("MENU-07: los alérgenos usan los nombres oficiales de cada idioma, no la traducción automática", () => {
    expect(CARTA_DICTIONARIES.en.allergens.TREE_NUTS).toBe("Tree nuts");
    expect(CARTA_DICTIONARIES.de.allergens.MOLLUSCS).toBe("Weichtiere");
    expect(CARTA_DICTIONARIES.pt.allergens.LUPIN).toBe("Tremoço");
    for (const dictionary of Object.values(CARTA_DICTIONARIES)) expect(Object.keys(dictionary.allergens)).toHaveLength(14);
  });

  test("MENU-07: el horario de una carta en el idioma de la carta", () => {
    const window = [{ days: [1, 2, 3, 4, 5], from: "13:00", to: "16:00" }];
    expect(describeAvailabilityIn(window, CARTA_DICTIONARIES.es.grammar)).toBe("de lunes a viernes, de 13:00 a 16:00");
    expect(describeAvailabilityIn(window, CARTA_DICTIONARIES.en.grammar)).toBe("Monday to Friday, 13:00 to 16:00");
    expect(describeAvailabilityIn([{ days: [6, 7], from: "13:00", to: "15:30" }], CARTA_DICTIONARIES.fr.grammar)).toBe("samedi et dimanche, de 13:00 à 15:30");
  });
});
