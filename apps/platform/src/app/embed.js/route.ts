import { es } from "@/i18n/es";
import { widgetScript } from "@/modules/reservations/domain/widget";
import { appBaseUrl } from "@/modules/reservations/infra/app-url";

/**
 * RES-07 · `app.<dominio>/embed.js`: el script del widget de reservas que se pega en la web del
 * local. El origen es el de `app.` (BETTER_AUTH_URL, como los enlaces de los emails y el snippet de
 * Ajustes), no el de la petición: en `next dev` la petición llega como `localhost` y el iframe
 * acabaría fuera de `app.`. Lo mismo para todos los locales: se cachea una hora en el navegador y
 * un día en la CDN.
 */
export function GET() {
  const origin = new URL(appBaseUrl()).origin;
  return new Response(widgetScript(origin, es.publicReservations.widget.iframeTitle), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
