/**
 * Textos de los avisos de reservas (RES-03 a RES-06 y RES-19): emails al comensal y al local,
 * página para cancelar y página de baja del email de reseña. `es.ts` los reexporta en
 * `es.reservationNotices`. Aparte para que no viajen con el formulario público.
 */

const people = (n: number) => (n === 1 ? "1 persona" : `${n} personas`);

export const reservationNotices = {
  people,
  details: {
    day: "Día",
    time: "Hora",
    people: "Personas",
    code: "Código",
    where: "Dónde",
    name: "Nombre",
    phone: "Teléfono",
    email: "Email",
    comment: "Comentario",
    source: "Origen",
  },
  sources: { WEB: "Web", WIDGET: "Web del local", PHONE: "Teléfono", WHATSAPP: "WhatsApp", WALK_IN: "Sin reserva", STAFF: "Personal" } as Record<string, string>,
  directions: "Cómo llegar",
  fallback: "Si el botón no funciona, copia esta dirección en el navegador:",
  cancelLink: "¿No puedes venir?",
  callVenue: (phone: string) => `Si necesitas cambiar algo, llama al ${phone}.`,
  automatic: (venue: string) => `Email automático de ${venue}, enviado con Cubierto.`,

  guest: {
    confirmed: {
      subject: (venue: string) => `Reserva confirmada en ${venue}`,
      title: "Tu reserva está confirmada",
      body: (venue: string) => `Te esperamos en ${venue}. Guarda este email: lleva tu código de reserva.`,
    },
    pending: {
      subject: (venue: string) => `Hemos recibido tu solicitud en ${venue}`,
      title: "Hemos recibido tu solicitud",
      body: (venue: string) => `${venue} la revisa y te confirma por email. Aún no está confirmada.`,
    },
    rejected: {
      subject: (venue: string) => `No podemos confirmar tu reserva en ${venue}`,
      title: "No podemos confirmar tu reserva",
      body: (venue: string) => `Lo sentimos: ${venue} no puede atenderte a esa hora. Si quieres, prueba con otra hora o llama al local.`,
      cta: "Buscar otra hora",
    },
    cancelled: {
      subject: (venue: string) => `Tu reserva en ${venue} se ha cancelado`,
      title: "Tu reserva se ha cancelado",
      body: (venue: string) => `${venue} ha cancelado esta reserva. Si crees que es un error, llama al local.`,
    },
    cancelledByCustomer: {
      subject: (venue: string) => `Has cancelado tu reserva en ${venue}`,
      title: "Reserva cancelada",
      body: (venue: string) => `Has cancelado tu reserva en ${venue}. Gracias por avisar: así otra persona puede ocupar la mesa.`,
      cta: "Hacer otra reserva",
    },
    reminder: {
      subject: (venue: string) => `Mañana te esperamos en ${venue}`,
      title: "Te esperamos mañana",
      body: (venue: string) => `Te recordamos tu reserva en ${venue}.`,
      cta: "Cancelar reserva",
    },
    /** RES-19: textos del borrador legal (pendiente de validar por el abogado, 03-reservas §9). */
    review: {
      subject: (venue: string) => `Gracias por venir a ${venue}`,
      greeting: (name: string) => `Hola, ${name}:`,
      body: (venue: string) =>
        `Gracias por venir ayer a ${venue}. Si tienes un minuto, tu opinión en Google ayuda a otras personas a conocernos y a nosotros a mejorar.`,
      cta: "Dejar mi opinión en Google",
      signature: (venue: string) => `Un saludo, el equipo de ${venue}`,
      why: (venue: string, date: string) =>
        `Te escribimos porque reservaste en ${venue} el ${date}. Solo enviamos este email una vez por visita y como mucho cada 90 días.`,
      optOut: "No quiero recibir más emails como este",
      privacy: (venue: string, contact: string | null) =>
        `${venue} trata tus datos para gestionar tu reserva y, por interés legítimo, para pedirte tu opinión.${contact ? ` Puedes ejercer tus derechos en ${contact}.` : ""}`,
    },
  },

  venue: {
    created: {
      subject: (name: string, people: string, when: string) => `Nueva reserva: ${name}, ${people}, ${when}`,
      title: "Nueva reserva",
      body: "Ha entrado una reserva online. Ya está confirmada.",
    },
    pending: {
      subject: (name: string, people: string, when: string) => `Reserva por confirmar: ${name}, ${people}, ${when}`,
      title: "Reserva por confirmar",
      body: "Ha entrado una solicitud online. Confírmala o recházala en el panel: el comensal espera tu respuesta.",
    },
    cancelledByCustomer: {
      subject: (name: string, people: string, when: string) => `Reserva cancelada: ${name}, ${people}, ${when}`,
      title: "Reserva cancelada",
      body: "El comensal ha cancelado su reserva con el enlace del email. La mesa vuelve a estar libre.",
    },
    cta: "Ver en el panel",
    footer: "Aviso automático de Cubierto para tu local.",
  },

  /** RES-06: página del enlace para cancelar. */
  cancelPage: {
    metaTitle: "Cancelar reserva",
    title: (venue: string) => `Tu reserva en ${venue}`,
    intro: "Si no puedes venir, cancélala aquí y la mesa queda libre para otra persona.",
    submit: "Cancelar reserva",
    submitting: "Cancelando…",
    done: "Reserva cancelada. Te hemos mandado un email de confirmación.",
    tooLate: "Ya no se puede cancelar online. Llama al restaurante:",
    tooLateNoPhone: "Ya no se puede cancelar online. Ponte en contacto con el restaurante.",
    callUs: (phone: string) => `Llamar al ${phone}`,
    invalidTitle: "Este enlace ya no sirve",
    invalid: "Puede que la reserva ya esté cancelada o que el enlace esté incompleto. Si tienes dudas, llama al restaurante.",
    error: "No hemos podido cancelar la reserva. Inténtalo de nuevo en un momento.",
    newReservation: "Hacer otra reserva",
  },

  /** RES-19: página del enlace de baja del email de reseña. */
  reviewOptOutPage: {
    metaTitle: "Darte de baja",
    heading: (venue: string) => `Emails para dejar tu opinión sobre ${venue}`,
    intro: "Si no quieres que te volvamos a pedir tu opinión en Google, pulsa el botón. Tus reservas y sus avisos no cambian.",
    submit: "No quiero recibir más emails como este",
    submitting: "Guardando…",
    title: "No te enviaremos más emails para pedirte tu opinión",
    body: (venue: string) => `Hecho. ${venue} no te volverá a escribir para pedirte una reseña. Tus reservas y sus avisos siguen igual.`,
    invalidTitle: "Este enlace no funciona",
    invalid: "Puede que esté incompleto. Copia la dirección entera del email o escribe al restaurante.",
  },
};
