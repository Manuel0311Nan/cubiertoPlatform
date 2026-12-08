import { describe, expect, test } from "vitest";
import { emptyOpeningHours } from "@/modules/venue/domain/opening-hours";
import {
  displayPhone,
  groupOpeningHours,
  jsonLdScript,
  mapsHref,
  nextLiveAt,
  normalizeWebsiteDomain,
  restaurantJsonLd,
  validateWebsiteInput,
  venueSiteLinks,
  websiteRedirect,
} from "./venue-site";

describe("WEB-16 · redirigir o enseñar la página mínima", () => {
  test("WEB-16: local LIVE con dominio y SITE → redirección a su dominio", () => {
    expect(websiteRedirect({ status: "LIVE", primaryDomain: "casabrezo.es" }, ["SITE", "MENU"])).toBe("https://casabrezo.es/");
  });

  test("WEB-16: sin ficha, en construcción, en pausa o sin dominio → página mínima", () => {
    expect(websiteRedirect(null, ["SITE"])).toBeNull();
    expect(websiteRedirect({ status: "IN_PROGRESS", primaryDomain: "casabrezo.es" }, ["SITE"])).toBeNull();
    expect(websiteRedirect({ status: "PAUSED", primaryDomain: "casabrezo.es" }, ["SITE"])).toBeNull();
    expect(websiteRedirect({ status: "LIVE", primaryDomain: null }, ["SITE"])).toBeNull();
  });

  test("WEB-16: sin el módulo SITE en uso → página mínima aunque la ficha diga LIVE", () => {
    expect(websiteRedirect({ status: "LIVE", primaryDomain: "casabrezo.es" }, ["MENU", "RESERVATIONS"])).toBeNull();
  });
});

describe("WEB-16 · dominio de la web", () => {
  test("WEB-16: quita protocolo, ruta y mayúsculas; conserva www", () => {
    expect(normalizeWebsiteDomain(" https://www.CasaBrezo.es/carta/?x=1 ", "cubierto.site")).toBe("www.casabrezo.es");
    expect(normalizeWebsiteDomain("casabrezo.es.", "cubierto.site")).toBe("casabrezo.es");
  });

  test("WEB-16: rechaza lo que no es un dominio", () => {
    expect(normalizeWebsiteDomain("casa brezo", "cubierto.site")).toBeNull();
    expect(normalizeWebsiteDomain("localhost", "cubierto.site")).toBeNull();
    expect(normalizeWebsiteDomain("-mal.es", "cubierto.site")).toBeNull();
  });

  test("WEB-16: rechaza dominios de la plataforma (la redirección sería un bucle)", () => {
    expect(normalizeWebsiteDomain("cubierto.site", "cubierto.site")).toBeNull();
    expect(normalizeWebsiteDomain("casa-brezo.cubierto.site", "cubierto.site")).toBeNull();
  });

  test("WEB-16: publicar exige dominio; en construcción puede ir sin él", () => {
    expect(validateWebsiteInput({ status: "LIVE", primaryDomain: "" }, "cubierto.site")).toEqual({ ok: false, code: "DOMAIN_REQUIRED" });
    expect(validateWebsiteInput({ status: "IN_PROGRESS", primaryDomain: "" }, "cubierto.site")).toEqual({
      ok: true,
      value: { status: "IN_PROGRESS", primaryDomain: null },
    });
    expect(validateWebsiteInput({ status: "LIVE", primaryDomain: "no es" }, "cubierto.site")).toEqual({ ok: false, code: "INVALID_DOMAIN" });
  });

  test("WEB-17: liveAt se fija la primera vez que se publica y no cambia", () => {
    const first = new Date("2026-12-08T10:00:00Z");
    expect(nextLiveAt(null, "IN_PROGRESS", first)).toBeNull();
    expect(nextLiveAt(null, "LIVE", first)).toEqual(first);
    expect(nextLiveAt(first, "PAUSED", new Date("2027-01-01T00:00:00Z"))).toEqual(first);
  });
});

describe("WEB-16 · botones según los módulos (RES-18)", () => {
  const base = {
    appBaseUrl: "https://app.cubierto.site/",
    slug: "casa-brezo",
    venueName: "Casa Brezo",
    phone: "+34600123456",
    whatsappPhone: null,
    whatsappMessage: null,
  };

  test("WEB-16: carta y reservas solo con su módulo", () => {
    expect(venueSiteLinks({ ...base, modules: ["MENU", "RESERVATIONS"] })).toMatchObject({
      menu: "https://app.cubierto.site/c/casa-brezo",
      reserve: "https://app.cubierto.site/r/casa-brezo",
    });
    expect(venueSiteLinks({ ...base, modules: ["MENU"] })).toMatchObject({ menu: "https://app.cubierto.site/c/casa-brezo", reserve: null });
    expect(venueSiteLinks({ ...base, modules: [] })).toMatchObject({ menu: null, reserve: null, call: "tel:+34600123456" });
  });

  test("RES-18: WhatsApp solo con número, con el mensaje por defecto o el del local", () => {
    expect(venueSiteLinks({ ...base, modules: [] }).whatsapp).toBeNull();
    expect(venueSiteLinks({ ...base, modules: [], whatsappPhone: "+34611222333" }).whatsapp).toBe(
      `https://wa.me/34611222333?text=${encodeURIComponent("Hola, quiero reservar mesa en Casa Brezo.")}`,
    );
    expect(venueSiteLinks({ ...base, modules: [], whatsappPhone: "+34611222333", whatsappMessage: "¿Mesa para hoy?" }).whatsapp).toBe(
      `https://wa.me/34611222333?text=${encodeURIComponent("¿Mesa para hoy?")}`,
    );
  });
});

describe("WEB-16 · datos de la página", () => {
  test("WEB-16: junta los días seguidos con el mismo horario", () => {
    const hours = emptyOpeningHours();
    for (const day of [2, 3, 4] as const) hours[day] = [{ open: "13:00", close: "16:00" }];
    hours[5] = [{ open: "13:00", close: "16:00" }, { open: "20:00", close: "23:30" }];
    hours[6] = [...hours[5]];
    expect(groupOpeningHours(hours)).toEqual([
      { days: [1], ranges: [] },
      { days: [2, 3, 4], ranges: ["13:00–16:00"] },
      { days: [5, 6], ranges: ["13:00–16:00", "20:00–23:30"] },
      { days: [7], ranges: [] },
    ]);
  });

  test("teléfono legible y enlace al mapa", () => {
    expect(displayPhone("+34600123456")).toBe("600 12 34 56");
    expect(displayPhone("+447700900123")).toBe("+447700900123");
    expect(mapsHref(["Calle Mayor 12", null, "Alcalá de Henares"])).toBe(
      "https://www.google.com/maps/search/?api=1&query=Calle%20Mayor%2012%2C%20Alcal%C3%A1%20de%20Henares",
    );
    expect(mapsHref([null, null])).toBeNull();
  });

  test("WEB-16: JSON-LD Restaurant sin campos vacíos y sin cortar el <script>", () => {
    const hours = emptyOpeningHours();
    hours[2] = [{ open: "13:00", close: "16:00" }];
    const data = restaurantJsonLd({
      name: "Casa </script> Brezo",
      url: "https://casa-brezo.cubierto.site/",
      phone: null,
      addressLine: null,
      city: "Alcalá de Henares",
      postalCode: null,
      hours,
      menuUrl: "https://app.cubierto.site/c/casa-brezo",
      reserveUrl: null,
    });
    expect(data).toMatchObject({
      "@type": "Restaurant",
      address: { addressLocality: "Alcalá de Henares", addressCountry: "ES" },
      openingHoursSpecification: [{ dayOfWeek: "Tuesday", opens: "13:00", closes: "16:00" }],
      hasMenu: "https://app.cubierto.site/c/casa-brezo",
    });
    expect(data).not.toHaveProperty("telephone");
    expect(data).not.toHaveProperty("acceptsReservations");
    expect(jsonLdScript(data)).not.toContain("</script>");
  });
});
