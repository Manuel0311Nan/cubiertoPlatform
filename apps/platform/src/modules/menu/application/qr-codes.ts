import { getTenantDb } from "@cubierto/db";
import { getTenantSlug } from "@/modules/tenancy/application/panel-data";
import { listTables } from "@/modules/venue/application/tables";
import { GENERAL_CODE, qrTargetUrl, type QrCode } from "../domain/qr";

/**
 * MENU-08: los QR del local, el general y uno por mesa activa. Las mesas salen de `venue`
 * (su `application/`, CLAUDE.md §6.9) y todo pasa por getTenantDb del local de la sesión.
 */

export interface QrCodes {
  venueName: string;
  slug: string;
  general: QrCode;
  tables: QrCode[];
  /** Mesas desactivadas: sin QR, solo para avisar. */
  inactiveTables: number;
}

export async function getQrCodes(tenantId: string, baseUrl: string): Promise<QrCodes | null> {
  const [slug, venue, tables] = await Promise.all([
    getTenantSlug(tenantId),
    getTenantDb(tenantId).venue.findFirst({ orderBy: { createdAt: "asc" }, select: { name: true } }),
    listTables(tenantId),
  ]);
  if (!slug || !venue) return null;
  return {
    venueName: venue.name,
    slug,
    general: { code: GENERAL_CODE, table: null, zone: null, url: qrTargetUrl(baseUrl, slug) },
    // Una mesa desactivada no tiene QR: su token abre la carta sin mesa (MENU-01).
    tables: tables
      .filter((table) => table.active)
      .map((table) => ({ code: table.id, table: table.label, zone: table.zone, url: qrTargetUrl(baseUrl, slug, table.qrToken) })),
    inactiveTables: tables.filter((table) => !table.active).length,
  };
}

/** Un QR por su código (`general` o id de mesa); null si no es de este local o la mesa está desactivada. */
export function findQrCode(codes: QrCodes, code: string): QrCode | null {
  if (code === GENERAL_CODE) return codes.general;
  return codes.tables.find((table) => table.code === code) ?? null;
}

/** Todos, el general primero: el orden de las tarjetas y del ZIP. */
export const allQrCodes = (codes: QrCodes): QrCode[] => [codes.general, ...codes.tables];
