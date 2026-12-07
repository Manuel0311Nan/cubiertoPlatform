import { randomBytes } from "node:crypto";
import sharp, { type OutputInfo } from "sharp";
import { reportProblem } from "@/observability/report";
import { MAX_INPUT_PIXELS, imageKey, isTenantImageKey, targetSize, variantKey, type ImageKind, type ImageUploadError } from "../domain/image";
import { getImageStore, type ImageStore } from "../infra/store";

/**
 * Pieza común de fotos (MENU-03 platos, RES-16 plano de la sala). Cada foto se abre con sharp, se
 * gira según la cámara, se recorta si hace falta, se reduce y se guarda en WebP **sin metadatos**
 * (ni EXIF ni ubicación). No se toca la base de datos: quien sube guarda la clave donde la use.
 */

export interface UploadImageInput {
  /** El local (de la sesión). La clave lleva su id. */
  tenantId: string;
  kind: ImageKind;
  bytes: Uint8Array;
  /** Lado mayor de la foto guardada, en píxeles. */
  maxSide: number;
  /** Proporción ancho / alto: recorta al centro (platos: 4 / 3). Sin ella, se mantiene la de la foto. */
  aspect?: number;
  /** Anchos extra más pequeños (p. ej. [480] para la carta en el móvil). */
  variants?: readonly number[];
}

export type UploadImageResult = { ok: true; key: string; width: number; height: number } | { ok: false; code: ImageUploadError };

const WEBP_QUALITY = 80;

/** Las fotos están disponibles en este entorno (en una preview sin claves de R2, no). */
export function mediaEnabled(): boolean {
  return getImageStore() !== null;
}

export async function uploadImage(input: UploadImageInput, store: ImageStore | null = getImageStore()): Promise<UploadImageResult> {
  if (!store) return { ok: false, code: "MEDIA_DISABLED" };

  let oriented: { data: Buffer; info: OutputInfo };
  try {
    oriented = await sharp(input.bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate().toBuffer({ resolveWithObject: true });
  } catch {
    return { ok: false, code: "IMAGE_UNREADABLE" };
  }

  const size = targetSize(oriented.info.width, oriented.info.height, input.maxSide, input.aspect);
  const cropped = () => sharp(oriented.data).extract(size.crop);
  const main = await cropped().resize(size.width, size.height).webp({ quality: WEBP_QUALITY }).toBuffer();
  const extras = await Promise.all(
    (input.variants ?? [])
      .filter((width) => width < size.width)
      .map(async (width) => ({
        width,
        body: await cropped()
          .resize(width, Math.round((width * size.height) / size.width))
          .webp({ quality: WEBP_QUALITY })
          .toBuffer(),
      })),
  );

  const key = imageKey(input.tenantId, input.kind, randomBytes(12).toString("base64url"));
  try {
    await Promise.all([store.put(key, main, "image/webp"), ...extras.map((extra) => store.put(variantKey(key, extra.width), extra.body, "image/webp"))]);
  } catch (error) {
    reportProblem(`Fotos: no se ha podido guardar en el almacén (${error instanceof Error ? error.message : "error"})`, {
      tenantId: input.tenantId,
      tags: { media: input.kind },
    });
    return { ok: false, code: "MEDIA_DISABLED" };
  }
  return { ok: true, key, width: size.width, height: size.height };
}

/**
 * URL pública de una foto (o de su versión de `width` px, si se subió con ella). null si las fotos
 * están desactivadas o la clave no es de este local.
 */
export function imageUrl(key: string, tenantId: string, width?: number, store: ImageStore | null = getImageStore()): string | null {
  if (!store || !isTenantImageKey(key, tenantId)) return null;
  return store.publicUrl(width ? variantKey(key, width) : key);
}

/**
 * Borra una foto y sus versiones. Solo para fotos que ya no usa nadie: una carta duplicada comparte
 * las fotos de la original, así que los platos no borran al cambiar de foto (MENU-03).
 */
export async function deleteImage(key: string, tenantId: string, variants: readonly number[] = [], store: ImageStore | null = getImageStore()) {
  if (!store || !isTenantImageKey(key, tenantId)) return;
  await Promise.all([store.remove(key), ...variants.map((width) => store.remove(variantKey(key, width)))]);
}
