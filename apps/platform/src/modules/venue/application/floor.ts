import { getTenantDb } from "@cubierto/db";
import { deleteImage, imageUrl, uploadImage } from "@/modules/media/application/images";
import type { ImageUploadError } from "@/modules/media/domain/image";
import { canvasFor, insideCanvas, MAX_ZONES, PHOTO_MAX_SIDE, type Canvas, type LayoutInput, type TableShapeValue } from "../domain/floor";

/**
 * RES-21 · zonas del plano, su foto y la posición de las mesas. Todo por getTenantDb; el permiso
 * (OWNER para cambiar, OWNER y STAFF para ver) lo comprueban las acciones y las páginas.
 */

export interface FloorZoneView {
  id: string;
  name: string;
  photo: { url: string; width: number; height: number } | null;
  canvas: Canvas;
}

export interface FloorTableView {
  id: string;
  label: string;
  /** Nombre corto para el plano (Ajustes → Mesas); null = se pinta `label`. */
  floorLabel: string | null;
  /** Texto libre de Ajustes → Mesas ("Terraza"): ayuda a elegir zona, no la decide. */
  zone: string | null;
  minSeats: number;
  maxSeats: number;
  floorZoneId: string | null;
  x: number | null;
  y: number | null;
  width: number;
  height: number;
  rotation: number;
  shape: TableShapeValue;
}

export interface FloorPlan {
  zones: FloorZoneView[];
  /** Mesas activas; las que no tienen zona (o su zona se borró) están "Sin colocar". */
  tables: FloorTableView[];
}

const zoneSelect = { id: true, name: true, photoKey: true, photoWidth: true, photoHeight: true } as const;

type ZoneRow = { id: string; name: string; photoKey: string | null; photoWidth: number | null; photoHeight: number | null };

/** El lienzo sale del tamaño guardado aunque la foto no se pueda enseñar (fotos desactivadas): así las mesas no se mueven. */
function zoneView(tenantId: string, zone: ZoneRow): FloorZoneView {
  const url = zone.photoKey ? imageUrl(zone.photoKey, tenantId) : null;
  const size = zone.photoKey && zone.photoWidth && zone.photoHeight ? { width: zone.photoWidth, height: zone.photoHeight } : null;
  return { id: zone.id, name: zone.name, photo: url && size ? { url, ...size } : null, canvas: canvasFor(size) };
}

async function venueIdOf(tenantId: string): Promise<string> {
  const venue = await getTenantDb(tenantId).venue.findFirstOrThrow({ orderBy: { createdAt: "asc" }, select: { id: true } });
  return venue.id;
}

export async function getFloorPlan(tenantId: string): Promise<FloorPlan> {
  const db = getTenantDb(tenantId);
  const venueId = await venueIdOf(tenantId);
  const [zones, tables] = await Promise.all([
    db.floorZone.findMany({ where: { venueId, deletedAt: null }, orderBy: [{ position: "asc" }, { name: "asc" }], select: zoneSelect }),
    db.table.findMany({
      where: { venueId, active: true },
      select: {
        id: true,
        label: true,
        floorLabel: true,
        zone: true,
        minSeats: true,
        maxSeats: true,
        floorZoneId: true,
        x: true,
        y: true,
        width: true,
        height: true,
        rotation: true,
        shape: true,
      },
    }),
  ]);
  const live = new Set(zones.map((z) => z.id));
  return {
    zones: zones.map((zone) => zoneView(tenantId, zone)),
    tables: tables
      .map((t) => (t.floorZoneId && live.has(t.floorZoneId) && t.x !== null && t.y !== null ? t : { ...t, floorZoneId: null, x: null, y: null }))
      .sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true })),
  };
}

export type ZoneResult = { ok: true; id: string } | { ok: false; code: "NOT_FOUND" | "TOO_MANY_ZONES" | "NAME_TAKEN" };

export async function createZone(tenantId: string, name: string): Promise<ZoneResult> {
  const venueId = await venueIdOf(tenantId);
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const zones = await tx.floorZone.findMany({ where: { venueId, deletedAt: null }, select: { name: true, position: true } });
    if (zones.length >= MAX_ZONES) return { ok: false, code: "TOO_MANY_ZONES" };
    if (zones.some((z) => z.name.toLocaleLowerCase("es") === name.toLocaleLowerCase("es"))) return { ok: false, code: "NAME_TAKEN" };
    const position = zones.reduce((max, z) => Math.max(max, z.position + 1), 0);
    const zone = await tx.floorZone.create({ data: { tenantId, venueId, name, position }, select: { id: true } });
    return { ok: true, id: zone.id };
  });
}

export async function renameZone(tenantId: string, id: string, name: string): Promise<ZoneResult> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const zone = await tx.floorZone.findFirst({ where: { id, deletedAt: null }, select: { venueId: true } });
    if (!zone) return { ok: false, code: "NOT_FOUND" };
    const others = await tx.floorZone.findMany({ where: { venueId: zone.venueId, deletedAt: null, id: { not: id } }, select: { name: true } });
    if (others.some((z) => z.name.toLocaleLowerCase("es") === name.toLocaleLowerCase("es"))) return { ok: false, code: "NAME_TAKEN" };
    await tx.floorZone.update({ where: { id }, data: { name } });
    return { ok: true, id };
  });
}

/** Borrado lógico: sus mesas pasan a "Sin colocar" (ninguna mesa se borra) y la foto sale del almacén. */
export async function deleteZone(tenantId: string, id: string): Promise<boolean> {
  const photoKey = await getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const zone = await tx.floorZone.findFirst({ where: { id, deletedAt: null }, select: { photoKey: true } });
    if (!zone) return undefined;
    await tx.table.updateMany({ where: { floorZoneId: id }, data: { floorZoneId: null, x: null, y: null } });
    await tx.floorZone.update({ where: { id }, data: { deletedAt: new Date(), photoKey: null, photoWidth: null, photoHeight: null } });
    return zone.photoKey;
  });
  if (photoKey === undefined) return false;
  if (photoKey) await deleteImage(photoKey, tenantId);
  return true;
}

export type PhotoResult = { ok: true } | { ok: false; code: "NOT_FOUND" | ImageUploadError };

/**
 * Sube la foto (reducida a 2000 px, girada y en WebP sin metadatos, en `media`), la apunta en la zona y borra la anterior.
 * Las mesas no se mueven. La subida va fuera de la transacción: nunca se llama a un servicio externo dentro (§11).
 */
export async function setZonePhoto(tenantId: string, id: string, bytes: Uint8Array): Promise<PhotoResult> {
  const db = getTenantDb(tenantId);
  if (!(await db.floorZone.findFirst({ where: { id, deletedAt: null }, select: { id: true } }))) return { ok: false, code: "NOT_FOUND" };
  const uploaded = await uploadImage({ tenantId, kind: "floor", bytes, maxSide: PHOTO_MAX_SIDE });
  if (!uploaded.ok) return uploaded;
  const previous = await db.$tenantTransaction(async (tx) => {
    const zone = await tx.floorZone.findFirst({ where: { id, deletedAt: null }, select: { photoKey: true } });
    if (!zone) return undefined;
    await tx.floorZone.update({ where: { id }, data: { photoKey: uploaded.key, photoWidth: uploaded.width, photoHeight: uploaded.height } });
    return zone.photoKey;
  });
  if (previous === undefined) {
    await deleteImage(uploaded.key, tenantId);
    return { ok: false, code: "NOT_FOUND" };
  }
  if (previous) await deleteImage(previous, tenantId);
  return { ok: true };
}

export async function removeZonePhoto(tenantId: string, id: string): Promise<boolean> {
  const db = getTenantDb(tenantId);
  const zone = await db.floorZone.findFirst({ where: { id, deletedAt: null }, select: { photoKey: true } });
  if (!zone) return false;
  await db.floorZone.update({ where: { id }, data: { photoKey: null, photoWidth: null, photoHeight: null } });
  if (zone.photoKey) await deleteImage(zone.photoKey, tenantId);
  return true;
}

export type LayoutResult = { ok: true } | { ok: false; code: "NOT_FOUND" | "INVALID_TABLE" | "OUT_OF_CANVAS" };

/**
 * Guarda todas las mesas colocadas de una zona en una transacción. Las que estaban en la zona y ya no
 * vienen vuelven a "Sin colocar". Nada se guarda si alguna mesa no es del local, está desactivada o cae fuera.
 */
export async function saveZoneLayout(tenantId: string, zoneId: string, layout: LayoutInput): Promise<LayoutResult> {
  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    const zone = await tx.floorZone.findFirst({ where: { id: zoneId, deletedAt: null }, select: { venueId: true, photoWidth: true, photoHeight: true } });
    if (!zone) return { ok: false, code: "NOT_FOUND" };
    if (!insideCanvas(layout, canvasFor({ width: zone.photoWidth, height: zone.photoHeight }))) return { ok: false, code: "OUT_OF_CANVAS" };
    const ids = layout.map((t) => t.id);
    const found = await tx.table.count({ where: { id: { in: ids }, venueId: zone.venueId, active: true } });
    if (found !== ids.length) return { ok: false, code: "INVALID_TABLE" };

    await tx.table.updateMany({ where: { floorZoneId: zoneId, id: { notIn: ids } }, data: { floorZoneId: null, x: null, y: null } });
    for (const t of layout) {
      await tx.table.update({
        where: { id: t.id },
        data: { floorZoneId: zoneId, x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation, shape: t.shape },
      });
    }
    return { ok: true };
  });
}
