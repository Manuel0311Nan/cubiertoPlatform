import { publicReservations as t } from "@/i18n/es-reservas";
import { getReservationConfig, resolvePublicReservationsTenant } from "@/modules/reservations/application/config";
import { reservationIcs } from "@/modules/reservations/domain/ics";

/**
 * RES-02 · "Añadir al calendario": archivo .ics de una reserva. Sin datos del comensal: la hora,
 * las personas y el código llegan en la dirección; el nombre y la dirección del local, del slug.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const tenant = await resolvePublicReservationsTenant(slug);
  if (!tenant) return new Response(null, { status: 404 });

  const url = new URL(request.url);
  const startsAt = new Date(url.searchParams.get("inicio") ?? "");
  const minutes = Number(url.searchParams.get("min"));
  const people = Number(url.searchParams.get("p"));
  const code = (url.searchParams.get("c") ?? "").toUpperCase();
  if (Number.isNaN(startsAt.getTime()) || !Number.isInteger(minutes) || minutes < 15 || minutes > 480 || !Number.isInteger(people) || people < 1 || people > 99 || !/^[A-Z0-9]{6}$/.test(code)) {
    return new Response(null, { status: 400 });
  }

  const { venue } = await getReservationConfig(tenant.tenantId);
  const location = [venue.addressLine, venue.city].filter(Boolean).join(", ") || null;
  const body = reservationIcs({
    uid: `${code}-${slug}@cubierto`,
    title: t.calendarTitle(venue.name),
    description: t.calendarDescription(people, code),
    location,
    startsAt,
    durationMinutes: minutes,
    now: new Date(),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="reserva-${code}.ics"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
