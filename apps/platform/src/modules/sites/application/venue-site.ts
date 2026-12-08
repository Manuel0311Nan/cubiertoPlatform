import { getSystemDb, getTenantDb } from "@cubierto/db";
import { usableModules, type ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { parseStoredOpeningHours, type OpeningHours } from "@/modules/venue/domain/opening-hours";
import { nextLiveAt, validateWebsiteInput, websiteRedirect, type WebsiteFormError, type WebsiteSnapshot, type WebsiteStatusValue } from "../domain/venue-site";

/**
 * WEB-16: datos de `<slug>.<PLATFORM_DOMAIN>`. El slug se resuelve con systemDb (CLAUDE.md §6.1,
 * "resolver el slug") y sale del host, nunca del navegador (§6.3); lo demás, con getTenantDb.
 */

export interface VenueSiteTenant {
  tenantId: string;
  name: string;
  modules: ModuleKeyValue[];
}

/** El local del slug si existe y está activo; si no, null (404). La página mínima no exige módulo. */
export async function resolveVenueSiteTenant(slug: string): Promise<VenueSiteTenant | null> {
  const tenant = await getSystemDb().tenant.findFirst({
    where: { slug, deletedAt: null, status: "ACTIVE" },
    select: { id: true, name: true, modules: { select: { module: true, status: true } } },
  });
  if (!tenant) return null;
  return { tenantId: tenant.id, name: tenant.name, modules: usableModules(tenant.modules) };
}

export interface VenueSiteData {
  /** Con la web publicada: su dirección, para la redirección permanente. */
  redirectTo: string | null;
  name: string;
  addressLine: string | null;
  city: string | null;
  postalCode: string | null;
  phone: string | null;
  whatsappPhone: string | null;
  whatsappMessage: string | null;
  openingHours: OpeningHours;
}

/** Lo que pinta la página mínima, o adónde redirige. Solo datos que el local ya hace públicos. */
export async function getVenueSiteData(tenant: VenueSiteTenant): Promise<VenueSiteData> {
  const db = getTenantDb(tenant.tenantId);
  const [venue, website, settings] = await Promise.all([
    db.venue.findFirst({
      orderBy: { createdAt: "asc" },
      select: { name: true, addressLine: true, city: true, postalCode: true, phone: true, whatsappPhone: true, openingHours: true },
    }),
    db.website.findFirst({ select: { status: true, primaryDomain: true } }),
    db.reservationSettings.findFirst({ select: { whatsappMessage: true } }),
  ]);
  return {
    redirectTo: websiteRedirect(website, tenant.modules),
    name: venue?.name || tenant.name,
    addressLine: venue?.addressLine ?? null,
    city: venue?.city ?? null,
    postalCode: venue?.postalCode ?? null,
    phone: venue?.phone ?? null,
    whatsappPhone: venue?.whatsappPhone ?? null,
    whatsappMessage: settings?.whatsappMessage ?? null,
    openingHours: parseStoredOpeningHours(venue?.openingHours),
  };
}

/** Ficha de la web para el superadmin (D21). Sin fila, "en construcción" y sin dominio. */
export async function getWebsiteAdmin(tenantId: string): Promise<WebsiteSnapshot & { liveAt: Date | null }> {
  const website = await getTenantDb(tenantId).website.findFirst({ select: { status: true, primaryDomain: true, liveAt: true } });
  return website ?? { status: "IN_PROGRESS", primaryDomain: null, liveAt: null };
}

/**
 * WEB-16, WEB-17 paso 5: el superadmin apunta el dominio de la web y su estado. Con `LIVE`,
 * `<slug>.<dominio>` pasa a redirigir. Queda en AuditLog.
 */
export async function saveWebsite(input: {
  tenantId: string;
  status: WebsiteStatusValue;
  primaryDomain: string;
  platformDomain: string;
  actorUserId: string | null;
  now?: Date;
}): Promise<{ ok: true; website: WebsiteSnapshot } | { ok: false; code: WebsiteFormError }> {
  const checked = validateWebsiteInput(input, input.platformDomain);
  if (!checked.ok) return checked;
  const { tenantId } = input;
  const now = input.now ?? new Date();
  const db = getTenantDb(tenantId);

  // El dominio es único entre todos los locales; RLS no deja ver los de otros, así que se mira con systemDb.
  if (checked.value.primaryDomain) {
    const owner = await getSystemDb().website.findUnique({ where: { primaryDomain: checked.value.primaryDomain }, select: { tenantId: true } });
    if (owner && owner.tenantId !== tenantId) return { ok: false, code: "DOMAIN_TAKEN" };
  }

  try {
    return await db.$tenantTransaction(async (tx) => {
      const previous = await tx.website.findFirst({ select: { liveAt: true, status: true, primaryDomain: true } });
      const data = { ...checked.value, liveAt: nextLiveAt(previous?.liveAt ?? null, checked.value.status, now) };
      await tx.website.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: input.actorUserId,
          action: "website.update",
          data: { from: previous ? { status: previous.status, primaryDomain: previous.primaryDomain } : null, to: { status: checked.value.status, primaryDomain: checked.value.primaryDomain } },
        },
      });
      return { ok: true as const, website: checked.value };
    });
  } catch (error) {
    // Dos altas a la vez con el mismo dominio: gana la primera.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return { ok: false, code: "DOMAIN_TAKEN" };
    throw error;
  }
}
