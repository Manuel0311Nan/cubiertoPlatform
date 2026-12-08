import { getSystemDb, getTenantDb, type Prisma, type TenantTransaction } from "@cubierto/db";
import { usableModules } from "@/modules/tenancy/domain/modules";
import { DEFAULT_RULES, readDurations, type ReservationRules } from "../domain/settings";
import type { ShiftRules } from "../domain/shifts";
import { appBaseUrl } from "../infra/app-url";

/** RES-18: dirección pública de reservas del local, para la ficha de Google y WhatsApp. */
export function publicReservationsUrl(slug: string): string {
  return `${appBaseUrl()}/r/${slug}`;
}

/**
 * Configuración de reservas de un local: datos del establecimiento, reglas (RES-11) y turnos.
 * MVP: un establecimiento por tenant, el primero que se creó (como PLT-04).
 */

export interface ReservationVenue {
  id: string;
  name: string;
  timezone: string;
  phone: string | null;
  /** PLT-10: contacto para ejercer los derechos de protección de datos (política del local). */
  email: string | null;
  whatsappPhone: string | null;
  addressLine: string | null;
  city: string | null;
  /** RES-19: enlace para dejar reseña en Google (Ajustes → El local). */
  googleReviewUrl: string | null;
}

/** Avisos del local (RES-05, RES-19, RES-20). */
export interface ReservationNoticeSettings {
  reminderEnabled: boolean;
  /** RES-20: ofrecer al comensal el recordatorio también por WhatsApp. */
  whatsappEnabled: boolean;
  /** Interruptor de Ajustes → Reservas; solo vale si además hay `googleReviewUrl`. */
  reviewRequestEnabled: boolean;
}

export interface ReservationConfig {
  venue: ReservationVenue;
  rules: ReservationRules;
  shifts: ShiftRules[];
  notices: ReservationNoticeSettings;
}

/** RES-19: el email de reseña está en marcha (interruptor y enlace de Google). */
export function reviewRequestActive(config: Pick<ReservationConfig, "venue" | "notices">): boolean {
  return config.notices.reviewRequestEnabled && Boolean(config.venue.googleReviewUrl);
}

/**
 * RES-20: ¿se guarda la casilla de WhatsApp que llega del formulario? Solo si el local lo ofrece.
 * El cupo y el canal se comprueban al pintar la casilla y otra vez en el cron, que nunca pasa del cupo.
 */
export function whatsAppOptInAllowed(config: Pick<ReservationConfig, "notices">): boolean {
  return config.notices.whatsappEnabled && config.notices.reminderEnabled;
}

type Reader = Pick<TenantTransaction, "venue" | "reservationSettings" | "shift">;

const shiftSelect = {
  id: true,
  name: true,
  daysOfWeek: true,
  firstSeating: true,
  lastSeating: true,
  slotIntervalMinutes: true,
  maxCoversPerSlot: true,
  maxConcurrentCovers: true,
  validFrom: true,
  validTo: true,
  active: true,
} satisfies Prisma.ShiftSelect;

export async function readReservationConfig(db: Reader, tenantId: string): Promise<ReservationConfig> {
  const venue = await db.venue.findFirstOrThrow({
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, timezone: true, phone: true, email: true, whatsappPhone: true, addressLine: true, city: true, googleReviewUrl: true },
  });
  const [settings, shifts] = await Promise.all([
    db.reservationSettings.findUnique({ where: { tenantId } }),
    db.shift.findMany({
      where: { venueId: venue.id, deletedAt: null },
      orderBy: [{ position: "asc" }, { firstSeating: "asc" }, { createdAt: "asc" }],
      select: shiftSelect,
    }),
  ]);
  const rules: ReservationRules = settings
    ? {
        autoConfirm: settings.autoConfirm,
        minAdvanceMinutes: settings.minAdvanceMinutes,
        maxAdvanceDays: settings.maxAdvanceDays,
        maxOnlinePartySize: settings.maxOnlinePartySize,
        durationByPartySize: readDurations(settings.durationByPartySize),
        cancellationCutoffMinutes: settings.cancellationCutoffMinutes,
        policyText: settings.policyText,
      }
    : DEFAULT_RULES;
  const notices: ReservationNoticeSettings = {
    reminderEnabled: settings?.reminderEnabled ?? true,
    whatsappEnabled: settings?.whatsappEnabled ?? false,
    reviewRequestEnabled: settings?.reviewRequestEnabled ?? false,
  };
  return { venue, rules, shifts, notices };
}

export function getReservationConfig(tenantId: string): Promise<ReservationConfig> {
  return readReservationConfig(getTenantDb(tenantId), tenantId);
}

/**
 * Página pública de reservas: el local del slug si existe, está activo y tiene reservas contratadas
 * (CLAUDE.md §6.4); si no, null (404). El slug se resuelve con systemDb (§6.1).
 */
export async function resolvePublicReservationsTenant(slug: string): Promise<{ tenantId: string; name: string } | null> {
  const tenant = await getSystemDb().tenant.findFirst({
    where: { slug, deletedAt: null, status: "ACTIVE" },
    select: { id: true, name: true, modules: { select: { module: true, status: true } } },
  });
  if (!tenant || !usableModules(tenant.modules).includes("RESERVATIONS")) return null;
  return { tenantId: tenant.id, name: tenant.name };
}
