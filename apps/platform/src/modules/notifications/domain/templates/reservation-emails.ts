import { reservationNotices as t } from "@/i18n/es-avisos";
import type { EmailMessage } from "../email";
import { noticeEmailHtml, noticeEmailText, type NoticeEmailContent } from "./layout";

/**
 * Emails de reservas (RES-03 a RES-06 y RES-19). Reciben los datos ya preparados (fecha del local
 * escrita, enlaces absolutos); no leen la base de datos.
 */

export interface ReservationEmailVenue {
  name: string;
  phone: string | null;
  /** "Calle Mayor 3, Alcalá de Henares" */
  address: string | null;
  email: string | null;
}

export interface ReservationEmailData {
  venue: ReservationEmailVenue;
  /** "viernes, 18 de diciembre" en la zona del local. */
  dayLabel: string;
  time: string;
  partySize: number;
  code: string;
  policyText: string | null;
  /** Enlace para cancelar (RES-06); null si ya no aplica. */
  cancelUrl: string | null;
  /** Página pública de reservas del local, para buscar otra hora. */
  bookUrl: string;
}

export type GuestEmailKind = "confirmed" | "pending" | "rejected" | "cancelled" | "cancelledByCustomer" | "reminder";

function mapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

function message(to: string, subject: string, content: NoticeEmailContent): EmailMessage {
  return { to, subject, text: noticeEmailText(content), html: noticeEmailHtml(content) };
}

function bookingRows(data: ReservationEmailData): [string, string][] {
  const rows: [string, string][] = [
    [t.details.day, data.dayLabel],
    [t.details.time, data.time],
    [t.details.people, t.people(data.partySize)],
    [t.details.code, data.code],
  ];
  if (data.venue.address) rows.push([t.details.where, data.venue.address]);
  return rows;
}

/** RES-03, RES-05 y RES-06: emails al comensal. */
export function guestReservationEmail(kind: GuestEmailKind, to: string, data: ReservationEmailData): EmailMessage {
  const venue = data.venue.name;
  const copy = t.guest[kind];
  const active = kind === "confirmed" || kind === "pending" || kind === "reminder";
  const links: NoticeEmailContent["links"] = [];
  if (active && data.venue.address) links.push({ intro: "", label: t.directions, url: mapsUrl(data.venue.address) });
  if (active && data.cancelUrl && kind !== "reminder") links.push({ intro: t.cancelLink, label: t.guest.reminder.cta, url: data.cancelUrl });

  const paragraphs = [copy.body(venue)];
  if (active && data.policyText) paragraphs.push(data.policyText);

  let cta: NoticeEmailContent["cta"];
  if (kind === "reminder" && data.cancelUrl) cta = { label: t.guest.reminder.cta, url: data.cancelUrl, fallback: t.fallback };
  if (kind === "rejected") cta = { label: t.guest.rejected.cta, url: data.bookUrl, fallback: t.fallback };
  if (kind === "cancelledByCustomer") cta = { label: t.guest.cancelledByCustomer.cta, url: data.bookUrl, fallback: t.fallback };
  if (kind === "reminder" && cta) paragraphs.push(t.cancelLink);

  return message(to, copy.subject(venue), {
    brand: venue,
    title: copy.title,
    paragraphs,
    rows: bookingRows(data),
    cta,
    links,
    footer: [...(data.venue.phone ? [t.callVenue(data.venue.phone)] : []), t.automatic(venue)],
  });
}

export interface VenueNoticeData extends ReservationEmailData {
  customer: { name: string; phone: string | null; email: string | null; comment: string | null };
  source: string;
  panelUrl: string;
}

export type VenueEmailKind = "created" | "pending" | "cancelledByCustomer";

/** RES-04 y RES-06: aviso al local, con los datos del comensal y el enlace al panel. */
export function venueReservationEmail(kind: VenueEmailKind, to: string, data: VenueNoticeData): EmailMessage {
  const copy = t.venue[kind];
  const when = `${data.dayLabel}, ${data.time}`;
  const rows: [string, string][] = [
    [t.details.day, data.dayLabel],
    [t.details.time, data.time],
    [t.details.people, t.people(data.partySize)],
    [t.details.name, data.customer.name],
  ];
  if (data.customer.phone) rows.push([t.details.phone, data.customer.phone]);
  if (data.customer.email) rows.push([t.details.email, data.customer.email]);
  if (data.customer.comment) rows.push([t.details.comment, data.customer.comment]);
  rows.push([t.details.code, data.code], [t.details.source, t.sources[data.source] ?? data.source]);
  return message(to, copy.subject(data.customer.name, t.people(data.partySize), when), {
    brand: "cubierto",
    title: copy.title,
    paragraphs: [copy.body],
    rows,
    cta: { label: t.venue.cta, url: data.panelUrl, fallback: t.fallback },
    links: [],
    footer: [t.venue.footer],
  });
}

export interface ReviewRequestData {
  venue: ReservationEmailVenue;
  /** Nombre de pila del comensal. */
  firstName: string;
  /** "jueves, 17 de diciembre": día de la visita. */
  visitDayLabel: string;
  reviewUrl: string;
  optOutUrl: string;
}

/** RES-19: el mismo email para todos los que vinieron, sin filtrar por si les gustó. */
export function reviewRequestEmail(to: string, data: ReviewRequestData): EmailMessage {
  const r = t.guest.review;
  const venue = data.venue.name;
  return message(to, r.subject(venue), {
    brand: venue,
    title: r.subject(venue),
    paragraphs: [r.greeting(data.firstName), r.body(venue)],
    rows: [],
    cta: { label: r.cta, url: data.reviewUrl, fallback: t.fallback },
    links: [{ intro: r.why(venue, data.visitDayLabel), label: r.optOut, url: data.optOutUrl }],
    footer: [r.signature(venue), r.privacy(venue, data.venue.email)],
  });
}
