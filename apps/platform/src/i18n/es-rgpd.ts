/**
 * PLT-10 · RGPD. Dos bloques:
 * - `venuePrivacy`: política de privacidad de las reservas de cada local (`/r/<slug>/privacidad`).
 *   **Borrador legal, texto 3: pendiente de revisión del abogado.** Describe solo lo que hace la
 *   plataforma; lo que no está decidido va entre corchetes y se ve así en la página hasta que el
 *   abogado lo complete (CLAUDE.md §11: no inventar textos legales).
 * - `adminPrivacy`: la pantalla del superadmin (exportar y anonimizar a petición).
 */

export const venuePrivacy = {
  metaTitle: (venue: string) => `Privacidad de las reservas · ${venue}`,
  metaDescription: (venue: string) => `Cómo trata ${venue} los datos de quien reserva mesa online.`,
  title: "Privacidad de las reservas",
  intro: (venue: string) => `Qué datos usa ${venue} cuando reservas una mesa aquí, para qué y cómo puedes pedir que los corrijan o los borren.`,
  who: {
    title: "Quién trata tus datos",
    controller: (venue: string, address: string | null) =>
      `${venue}${address ? `, ${address}` : ""}, es responsable de tus datos: es quien decide para qué se usan.`,
    controllerId: "[Razón social y NIF del local: pendiente]",
    processor:
      "Cubierto presta al local el sistema de reservas y trata tus datos solo por su cuenta y siguiendo sus instrucciones, como encargado del tratamiento.",
  },
  what: {
    title: "Qué datos",
    items: [
      "Nombre, teléfono y email.",
      "Día, hora y número de personas de cada reserva, y si viniste o no.",
      "Lo que escribes en el comentario de la reserva.",
    ],
    health: "Si le cuentas al local una alergia o intolerancia, solo la apunta con tu permiso expreso.",
  },
  why: {
    title: "Para qué y con qué base",
    booking: "Gestionar tu reserva: guardarla, confirmártela, recordártela y dejarte cancelarla. Base: atender lo que pides al reservar.",
    reminder: "Recordatorio el día antes por email, con el enlace para cancelar. Base: atender lo que pides al reservar.",
    whatsapp: "Recordatorio por WhatsApp, solo si marcas la casilla. Base: tu consentimiento, que puedes retirar cuando quieras.",
    review:
      "Un único email al día siguiente de tu visita para que, si quieres, dejes tu opinión en Google, como mucho uno cada 90 días. Base: interés legítimo del local. Puedes darte de baja en ese email o al reservar.",
    marketing: "Novedades del local, solo si marcas la casilla. Base: tu consentimiento, que puedes retirar cuando quieras.",
  },
  recipients: {
    title: "Quién más los ve",
    body: "Nadie fuera del local y de Cubierto, salvo los proveedores que Cubierto usa para guardar los datos y enviar los avisos.",
    list: "[Lista de subencargados y transferencias internacionales: pendiente]",
  },
  retention: {
    title: "Cuánto tiempo",
    body: "[Plazo de conservación de los datos de reservas: pendiente]",
    end: "Si el local deja de usar Cubierto, sus datos de comensales se anonimizan a los 90 días.",
  },
  rights: {
    title: "Tus derechos",
    body: "Puedes pedir ver tus datos, corregirlos, borrarlos, oponerte a un uso, limitarlo o llevártelos.",
    contact: (email: string | null, phone: string | null) => (email ? `Escribe a ${email}.` : `Llama o escribe al ${phone}.`),
    noContact: "Pídeselo al local.",
    authority: "Si crees que no se respetan tus derechos, puedes reclamar ante la Agencia Española de Protección de Datos (aepd.es).",
  },
  updated: "[Fecha de la última revisión: pendiente]",
  back: "Volver a reservar",
};

export const adminPrivacy = {
  metaTitle: "RGPD · Superadmin · Cubierto",
  nav: "RGPD",
  title: "RGPD",
  intro:
    "Peticiones de comensales y usuarios: busca por email o teléfono, descarga sus datos o anonimiza al comensal. Todo queda en la auditoría.",
  legalPending:
    "Pendiente del abogado antes del piloto: la política de privacidad de las reservas, el aviso del formulario y el contrato de encargo de tratamiento (specs/anexos/encargo-tratamiento.md).",
  search: {
    label: "Email o teléfono",
    hint: "El email completo, o el teléfono con o sin prefijo.",
    submit: "Buscar",
    tooShort: "Escribe un email completo o un teléfono de al menos 6 cifras.",
  },
  customers: {
    title: "Comensales",
    none: "Ningún comensal con ese email o teléfono.",
    columns: { tenant: "Local", name: "Nombre", contact: "Contacto", reservations: "Reservas", actions: "Acciones" },
    anonymized: "Anonimizado",
    noName: "Sin nombre",
    export: "Descargar datos",
    exportLabel: (tenant: string) => `Descargar los datos del comensal en ${tenant} (JSON)`,
    anonymize: "Anonimizar",
    anonymizeLabel: (tenant: string) => `Anonimizar al comensal en ${tenant}`,
    anonymizeConfirm:
      "Se vacían nombre, teléfono, email, notas, alergias, consentimientos y los comentarios de sus reservas. Las reservas se quedan para las estadísticas. No se puede deshacer.",
    reference: "Referencia de la petición",
    referenceHint: "Por ejemplo: email del 3/1/2027 al local. Sin datos personales.",
    referenceError: "Escribe de dónde viene la petición (3 a 120 caracteres).",
    confirm: "Sí, anonimizar",
    done: "Comensal anonimizado. Queda en la auditoría.",
    notFound: "Ese comensal ya estaba anonimizado o no existe.",
    error: "No se ha podido anonimizar. Inténtalo de nuevo en un momento.",
  },
  users: {
    title: "Usuarios del panel",
    none: "Ningún usuario con ese email.",
    tenants: (names: string) => (names ? `Locales: ${names}` : "Sin locales"),
    export: "Descargar datos",
    exportLabel: (email: string) => `Descargar los datos de ${email} (JSON)`,
  },
  scheduled: {
    title: "Locales dados de baja",
    intro: "Sus datos de comensales se anonimizan solos a los 90 días de la baja de todos sus módulos (cada mañana, con el resto de tareas).",
    none: "Ningún local dado de baja.",
    due: (date: string) => `Se anonimiza el ${date}`,
    done: (date: string) => `Anonimizado el ${date}`,
  },
};
