import { describe, expect, test } from "vitest";
import { guestReservationEmail, reviewRequestEmail, venueReservationEmail, type ReservationEmailData } from "./reservation-emails";

const data: ReservationEmailData = {
  venue: { name: "Casa <Brezo> & Co", phone: "+34600123456", address: "Calle Mayor 3, 28801 Alcalá de Henares", email: "hola@casabrezo.test" },
  dayLabel: "viernes, 18 de diciembre",
  time: "14:00",
  partySize: 4,
  code: "K7M2QX",
  policyText: "Te guardamos la mesa 15 minutos.",
  cancelUrl: "https://app.cubierto.site/r/casa-brezo/cancelar/abc",
  bookUrl: "https://app.cubierto.site/r/casa-brezo",
};

describe("RES-03 · email al comensal", () => {
  test("RES-03: lleva local, fecha y hora, personas, código, política, mapa y enlace para cancelar", () => {
    const email = guestReservationEmail("confirmed", "ana@correo.test", data);
    expect(email.to).toBe("ana@correo.test");
    expect(email.subject).toBe("Reserva confirmada en Casa <Brezo> & Co");
    for (const part of ["viernes, 18 de diciembre", "14:00", "4 personas", "K7M2QX", "Te guardamos la mesa 15 minutos.", data.cancelUrl!, "google.com/maps"]) {
      expect(email.text).toContain(part);
    }
    // El nombre del local se escapa en el HTML.
    expect(email.html).toContain("Casa &lt;Brezo&gt; &amp; Co");
    expect(email.html).not.toContain("Casa <Brezo>");
  });

  test("RES-03: una PENDING dice que se ha recibido la solicitud, no que está confirmada", () => {
    const email = guestReservationEmail("pending", "ana@correo.test", data);
    expect(email.subject).toBe("Hemos recibido tu solicitud en Casa <Brezo> & Co");
    expect(email.text).toContain("Aún no está confirmada");
  });

  test("RES-03: rechazada lleva a buscar otra hora y no ofrece cancelar", () => {
    const email = guestReservationEmail("rejected", "ana@correo.test", { ...data, cancelUrl: null });
    expect(email.text).toContain(data.bookUrl);
    expect(email.text).not.toContain("/cancelar/");
  });

  test("RES-05: el recordatorio tiene como botón el enlace para cancelar", () => {
    const email = guestReservationEmail("reminder", "ana@correo.test", data);
    expect(email.subject).toBe("Mañana te esperamos en Casa <Brezo> & Co");
    expect(email.html).toContain(`href="${data.cancelUrl}"`);
  });
});

describe("RES-04 · aviso al local", () => {
  test("RES-04: lleva los datos del comensal y el enlace al panel", () => {
    const email = venueReservationEmail("pending", "hola@casabrezo.test", {
      ...data,
      customer: { name: "Ana Ruiz", phone: "+34612345678", email: "ana@correo.test", comment: "Una trona" },
      source: "WIDGET",
      panelUrl: "https://app.cubierto.site/panel/reservas",
    });
    expect(email.subject).toBe("Reserva por confirmar: Ana Ruiz, 4 personas, viernes, 18 de diciembre, 14:00");
    for (const part of ["+34612345678", "ana@correo.test", "Una trona", "Web del local", "https://app.cubierto.site/panel/reservas"]) expect(email.text).toContain(part);
  });
});

describe("RES-19 · email de reseña", () => {
  test("RES-19: botón a Google, enlace de baja y el mismo texto para todos", () => {
    const input = {
      venue: data.venue,
      firstName: "Ana",
      visitDayLabel: "jueves, 17 de diciembre",
      reviewUrl: "https://g.page/r/CasaBrezo/review",
      optOutUrl: "https://app.cubierto.site/r/casa-brezo/baja-resenas/x.y",
    };
    const email = reviewRequestEmail("ana@correo.test", input);
    expect(email.subject).toBe("Gracias por venir a Casa <Brezo> & Co");
    expect(email.html).toContain('href="https://g.page/r/CasaBrezo/review"');
    expect(email.text).toContain("No quiero recibir más emails como este");
    expect(email.text).toContain(input.optOutUrl);
    expect(email.text).toContain("jueves, 17 de diciembre");
    // Sin filtrar: no pregunta si le gustó antes de mandar a Google.
    expect(email.text).not.toMatch(/¿te gustó|estrellas/i);
    const other = reviewRequestEmail("luis@correo.test", { ...input, firstName: "Luis" });
    expect(other.text.replace("Luis", "Ana")).toBe(email.text);
  });
});
