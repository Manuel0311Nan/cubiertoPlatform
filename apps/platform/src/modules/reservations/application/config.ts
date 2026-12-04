import { getSystemDb, getTenantDb, type Prisma, type TenantTransaction } from "@cubierto/db";
import { usableModules } from "@/modules/tenancy/domain/modules";
import { DEFAULT_RULES, readDurations, type ReservationRules } from "../domain/settings";
import type { ShiftRules } from "../domain/shifts";

/**
 * Configuración de reservas de un local: datos del establecimiento, reglas (RES-11) y turnos.
 * MVP: un establecimiento por tenant, el primero que se creó (como PLT-04).
 */

export interface ReservationVenue {
  id: string;
  name: string;
  timezone: string;
  phone: string | null;
  whatsappPhone: string | null;
  addressLine: string | null;
  city: string | null;
}

export interface ReservationConfig {
  venue: ReservationVenue;
  rules: ReservationRules;
  shifts: ShiftRules[];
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
    select: { id: true, name: true, timezone: true, phone: true, whatsappPhone: true, addressLine: true, city: true },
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
  return { venue, rules, shifts };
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
