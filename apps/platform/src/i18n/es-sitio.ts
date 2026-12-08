/** WEB-16: textos de la página mínima del local (`<slug>.<PLATFORM_DOMAIN>`). */
const days: Record<number, string> = { 1: "Lunes", 2: "Martes", 3: "Miércoles", 4: "Jueves", 5: "Viernes", 6: "Sábado", 7: "Domingo" };
const lower: Record<number, string> = { 1: "lunes", 2: "martes", 3: "miércoles", 4: "jueves", 5: "viernes", 6: "sábado", 7: "domingo" };

export const venueSite = {
  metaDescription: (name: string, city: string | null) =>
    `${name}${city ? ` en ${city}` : ""}: dirección, teléfono, horario, carta y reservas.`,
  menu: "Ver la carta",
  reserve: "Reservar mesa",
  whatsapp: "Reservar por WhatsApp",
  call: (phone: string) => `Llamar al ${phone}`,
  actions: "Qué quieres hacer",
  where: "Dónde estamos",
  map: "Ver en el mapa",
  hours: "Horario",
  closed: "Cerrado",
  /** "Lunes", "Martes y miércoles", "Martes a jueves". */
  dayRange: (first: number, last: number, count: number) =>
    count === 1 ? days[first]! : count === 2 ? `${days[first]} y ${lower[last]}` : `${days[first]} a ${lower[last]}`,
  hoursNote: "Los festivos y cierres puntuales pueden cambiar el horario.",
  poweredBy: "Página de",
  teamAccess: "Acceso del equipo",
};

const dateFormat = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Madrid" });

/** WEB-16: tarjeta "Web del local" en la ficha del superadmin (D21). */
export const venueSiteAdmin = {
  title: "Web del local",
  subdomain: "Su subdominio",
  redirectsTo: (domain: string) => `redirige a ${domain}.`,
  showsMinimal: "enseña la página mínima del local (nombre, dirección, horario y botones).",
  liveSince: (date: Date) => `Publicada desde el ${dateFormat.format(date)}.`,
  domainLabel: "Dominio de su web",
  domainHint: "El que sirve la web en su proyecto de Vercel, p. ej. casabrezo.es o www.casabrezo.es. Vacío mientras use la URL de Vercel.",
  statusLegend: "Estado de la web",
  status: { IN_PROGRESS: "En construcción", LIVE: "Publicada", PAUSED: "En pausa" } as Record<string, string>,
  statusHint: {
    IN_PROGRESS: "El subdominio enseña la página mínima.",
    LIVE: "El subdominio redirige a su dominio (hace falta el dominio y el módulo Web).",
    PAUSED: "Vuelve la página mínima, p. ej. si la web deja de estar en línea.",
  } as Record<string, string>,
  save: "Guardar web",
  saved: "Guardado. El subdominio ya lleva a donde dice arriba.",
  errors: {
    INVALID_DOMAIN: "Ese dominio no es válido. Escríbelo sin https:// ni rutas, p. ej. casabrezo.es. No puede ser de cubierto.site.",
    DOMAIN_REQUIRED: "Para marcarla como publicada hace falta el dominio de su web.",
    DOMAIN_TAKEN: "Ese dominio ya lo tiene otro local.",
  } as Record<string, string>,
};
