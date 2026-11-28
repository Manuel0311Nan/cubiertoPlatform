import { describe, expect, test } from "vitest";
import { scrubEvent, scrubUrl } from "./scrub";

describe("Observabilidad · lo que llega a Sentry", () => {
  test("PLT §9: el token de una invitación no sale en la URL", () => {
    expect(scrubUrl("https://app.cubierto.site/invitacion/abc123XYZ")).toBe("https://app.cubierto.site/invitacion/[token]");
    expect(scrubUrl("/invitacion/abc123?x=1")).toBe("/invitacion/[token]?x=[Filtered]");
  });

  test("PLT §9: el valor de los parámetros (token del enlace de entrada, emails) no sale", () => {
    expect(scrubUrl("https://app.cubierto.site/api/auth/magic-link/verify?token=secreto&callbackURL=%2Fpanel#x")).toBe(
      "https://app.cubierto.site/api/auth/magic-link/verify?token=[Filtered]&callbackURL=[Filtered]",
    );
    expect(scrubUrl("/panel/ajustes/equipo")).toBe("/panel/ajustes/equipo");
  });

  test("PLT §9: limpia la petición, la transacción y las migas de un evento", () => {
    const event = scrubEvent({
      request: { url: "https://app.cubierto.site/invitacion/tok?email=a@b.c", query_string: "email=a@b.c", cookies: { s: "1" }, data: { email: "a@b.c" } },
      transaction: "/invitacion/tok",
      breadcrumbs: [{ data: { url: "/api/auth/magic-link/verify?token=t", method: "GET" } }, {}],
    });
    expect(event.request).toEqual({ url: "https://app.cubierto.site/invitacion/[token]?email=[Filtered]" });
    expect(event.transaction).toBe("/invitacion/[token]");
    expect(event.breadcrumbs[0]!.data).toEqual({ url: "/api/auth/magic-link/verify?token=[Filtered]", method: "GET" });
  });
});
