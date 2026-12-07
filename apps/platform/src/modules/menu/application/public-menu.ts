import { getSystemDb, getTenantDb } from "@cubierto/db";
import { usableModules } from "@/modules/tenancy/domain/modules";
import { readAvailability } from "../domain/availability";
import { readPrices } from "../domain/price";
import type { PublicMenuData } from "../domain/public";
import { DISH_PHOTO_SMALL } from "../domain/menu";
import { imageUrl } from "@/modules/media/application/images";
import { getPublishedTranslations } from "./translations";

/**
 * MENU-01: la carta de un local para el comensal, sin sesión. El slug se resuelve con systemDb
 * (CLAUDE.md §6.1, "resolver el slug"); todo lo demás, con getTenantDb de ese local.
 */

/** El local del slug si existe, está activo y tiene la carta contratada (CLAUDE.md §6.4); si no, null (404). */
export async function resolvePublicMenuTenant(slug: string): Promise<{ tenantId: string; name: string } | null> {
  const tenant = await getSystemDb().tenant.findFirst({
    where: { slug, deletedAt: null, status: "ACTIVE" },
    select: { id: true, name: true, modules: { select: { module: true, status: true } } },
  });
  if (!tenant || !usableModules(tenant.modules).includes("MENU")) return null;
  return { tenantId: tenant.id, name: tenant.name };
}

const alive = { deletedAt: null } as const;
const byPosition = [{ position: "asc" as const }, { createdAt: "asc" as const }];

/** MENU-03: las dos versiones de la foto del plato, o null si no tiene (o las fotos están desactivadas). */
function photoOf(tenantId: string, key: string | null): { small: string; large: string } | null {
  if (!key) return null;
  const small = imageUrl(key, tenantId, DISH_PHOTO_SMALL);
  const large = imageUrl(key, tenantId);
  return small && large ? { small, large } : null;
}

/** Cartas publicadas con sus secciones y platos, en orden. */
export async function getPublicMenuData(tenantId: string): Promise<PublicMenuData> {
  const db = getTenantDb(tenantId);
  const [venue, settings, menus, translations] = await Promise.all([
    db.venue.findFirst({ orderBy: { createdAt: "asc" }, select: { name: true, timezone: true } }),
    db.menuSettings.findUnique({ where: { tenantId }, select: { allergenNoticeExtra: true } }),
    db.menu.findMany({
      where: { ...alive, isPublished: true },
      orderBy: byPosition,
      select: { id: true, name: true, description: true, type: true, setPriceCents: true, availability: true },
    }),
    getPublishedTranslations(tenantId),
  ]);
  const sections = await db.menuSection.findMany({
    where: { ...alive, menuId: { in: menus.map((m) => m.id) } },
    orderBy: byPosition,
    select: { id: true, menuId: true, name: true, description: true },
  });
  const items = await db.menuItem.findMany({
    where: { ...alive, sectionId: { in: sections.map((s) => s.id) } },
    orderBy: byPosition,
    select: {
      id: true,
      sectionId: true,
      name: true,
      description: true,
      prices: true,
      priceNote: true,
      allergens: true,
      mayContain: true,
      tags: true,
      isAvailable: true,
      imageKey: true,
      keepName: true,
    },
  });

  return {
    venueName: venue?.name ?? "",
    timezone: venue?.timezone ?? "Europe/Madrid",
    allergenNoticeExtra: settings?.allergenNoticeExtra ?? null,
    translations,
    menus: menus.map((menu) => ({
      ...menu,
      availability: readAvailability(menu.availability),
      sections: sections
        .filter((s) => s.menuId === menu.id)
        .map((section) => ({
          id: section.id,
          name: section.name,
          description: section.description,
          items: items
            .filter((i) => i.sectionId === section.id)
            .map((i) => ({
              id: i.id,
              name: i.name,
              description: i.description,
              prices: readPrices(i.prices),
              priceNote: i.priceNote,
              allergens: i.allergens,
              mayContain: i.mayContain,
              tags: i.tags,
              isAvailable: i.isAvailable,
              photo: photoOf(tenantId, i.imageKey),
              keepName: i.keepName,
            })),
        })),
    })),
  };
}

/** Tokens de mesa: 16 bytes en base64url (PLT-05). Cualquier otra cosa no se busca. */
const QR_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * MENU-01: la mesa del QR, solo si es de este local y está activa. Un token inexistente, de otro
 * local o de una mesa desactivada no da error: la carta se ve igual, sin mesa.
 */
export async function getTableForToken(tenantId: string, token: string | undefined): Promise<string | null> {
  if (!token || !QR_TOKEN.test(token)) return null;
  const table = await getTenantDb(tenantId).table.findFirst({ where: { qrToken: token, active: true }, select: { label: true } });
  return table?.label ?? null;
}
