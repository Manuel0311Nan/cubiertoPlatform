/** PLT-13 · textos de Hoy, la portada del panel. `es.ts` los reexporta en `es.today`. */

const people = (n: number) => (n === 1 ? "1 persona" : `${n} personas`);
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** "Comidas de 13:00 a 15:30 y Cenas de 20:30 a 22:30" */
function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;
}

export const today = {
  metaTitle: "Hoy · Cubierto",
  people,
  /** Cabecera: el horario del día. */
  schedule: (shifts: { name: string; from: string; to: string }[]) => joinList(shifts.map((s) => `${s.name} de ${s.from} a ${s.to}`)),
  closedAllDay: "Hoy el local está cerrado para reservas.",
  noShiftsToday: "Hoy no abre ningún turno de reservas.",
  noShifts: "Aún no hay turnos de reservas. Créalos en Ajustes → Reservas para empezar a recibir reservas.",
  noShiftsLink: "Crear turnos",
  /** De madrugada, Hoy sigue enseñando el servicio de la víspera. */
  lateNight: (day: string) => `Servicio del ${day}, que sigue abierto pasada la medianoche.`,
  newReservation: "Nueva reserva",
  walkIn: "Entra sin reserva",

  shifts: {
    title: "Turnos de hoy",
    closed: "Cerrado hoy",
    open: (shift: string) => `Ver las reservas de ${shift}`,
    covers: (n: number) => (n === 1 ? "cubierto" : "cubiertos"),
    reservations: (n: number) => count(n, "reserva", "reservas"),
    seated: (n: number) => (n === 1 ? "1 persona ya ha llegado" : `${n} personas ya han llegado`),
    withoutTable: (n: number) => (n === 1 ? "1 sin mesa asignada" : `${n} sin mesa asignada`),
    waitlist: (n: number) => (n === 1 ? "1 en lista de espera" : `${n} en lista de espera`),
    peak: (covers: number, max: number, time: string | null) =>
      time ? `Hora punta a las ${time}: ${covers} de ${max} personas a la vez` : `Aforo: ${max} personas a la vez`,
    peakLabel: (shift: string, percent: number) => `Ocupación de ${shift} en la hora punta: ${percent} %`,
  },

  arriving: {
    title: "Llegan en la próxima hora",
    floorLink: "Ver la sala",
    reservationsLink: "Ver todas",
    empty: "Nadie llega en la próxima hora.",
    detail: (partySize: number, tables: string[]) =>
      `${people(partySize)}, ${tables.length ? `mesa ${tables.join(" + ")}` : "sin mesa asignada"}`,
    late: "Con retraso",
    pending: "Sin confirmar",
    dietary: "Alergias",
    comment: "Comentario",
    notes: "Notas",
  },

  pending: {
    title: "Pendiente de ti",
    empty: "Nada pendiente.",
    reservations: (n: number) => (n === 1 ? "1 reserva espera tu confirmación" : `${n} reservas esperan tu confirmación`),
    item: (day: string, time: string, name: string, partySize: number) => `${day}, ${time}: ${name || "Sin nombre"}, ${people(partySize)}`,
    more: (n: number) => (n === 1 ? "Y 1 más" : `Y ${n} más`),
    review: "Revisar solicitudes",
    todayLabel: "Hoy",
    tomorrowLabel: "Mañana",
  },

  soldOut: {
    title: "Agotado hoy",
    empty: "Todo disponible.",
    badge: "Agotado",
    restock: "Reponer",
    restockLabel: (dish: string) => `Reponer ${dish}`,
    manage: "Agotados en servicio",
    fromMenu: (menu: string) => `en ${menu}`,
  },

  menu: {
    title: "Tu carta",
    none: "Aún no tienes carta. Créala desde una foto o un PDF de la que ya tienes en papel.",
    create: "Crear la carta",
    live: "Ahora la ven tus clientes",
    liveNone: "Ahora mismo ninguna carta está a la vista de tus clientes.",
    dishes: (n: number) => count(n, "plato", "platos"),
    later: (names: string) => `Publicada, fuera de su horario ahora: ${names}`,
    drafts: (names: string) => `Sin publicar: ${names}`,
    view: "Ver como cliente",
    qr: "Códigos QR",
    edit: "Editar la carta",
  },

};
