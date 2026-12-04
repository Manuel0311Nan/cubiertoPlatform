/**
 * Limpieza de lo que se envía a Sentry (RGPD, 00-plataforma §9): nada de tokens de enlaces ni
 * datos de personas en las URLs. Sin dependencias, para usarlo en el navegador, el servidor y edge.
 */

/** Rutas con un secreto en el propio camino: /invitacion/<token>, /r/<slug>/cancelar/<token> (RES-06) y /r/<slug>/baja-resenas/<token> (RES-19). */
const SECRET_PATHS = [/(\/invitacion\/)[^/?#]+/g, /(\/cancelar\/)[^/?#]+/g, /(\/baja-resenas\/)[^/?#]+/g];

/**
 * Quita de una URL lo que no debe salir del servidor: el token de la invitación en la ruta y el
 * valor de todos los parámetros de la query (enlace de entrada `?token=`, emails…). Se quedan los
 * nombres de los parámetros, que sí ayudan a entender el error.
 */
export function scrubUrl(url: string): string {
  let result = url;
  for (const pattern of SECRET_PATHS) result = result.replace(pattern, "$1[token]");
  const queryStart = result.indexOf("?");
  if (queryStart === -1) return result;
  const hashStart = result.indexOf("#", queryStart);
  const query = result.slice(queryStart + 1, hashStart === -1 ? undefined : hashStart);
  const scrubbed = query
    .split("&")
    .filter(Boolean)
    .map((pair) => `${pair.split("=")[0]}=[Filtered]`)
    .join("&");
  return `${result.slice(0, queryStart)}?${scrubbed}`;
}

interface ScrubbableEvent {
  request?: { url?: string; query_string?: unknown; cookies?: unknown; data?: unknown };
  transaction?: string;
  breadcrumbs?: { data?: Record<string, unknown> }[];
}

/** `beforeSend` de Sentry: aplica `scrubUrl` a la petición, a la transacción y a las migas. */
export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  if (event.request) {
    if (event.request.url) event.request.url = scrubUrl(event.request.url);
    delete event.request.query_string;
    delete event.request.cookies;
    delete event.request.data;
  }
  if (event.transaction) event.transaction = scrubUrl(event.transaction);
  for (const crumb of event.breadcrumbs ?? []) {
    for (const key of ["url", "from", "to"]) {
      const value = crumb.data?.[key];
      if (typeof value === "string") crumb.data![key] = scrubUrl(value);
    }
  }
  return event;
}
