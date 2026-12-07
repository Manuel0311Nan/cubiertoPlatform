/**
 * Fotos de la plataforma (MENU-03: platos; RES-16: plano de la sala). Se guardan en Cloudflare R2
 * (00-necesidades §4, decidido el 29/11/2026). En la base de datos va la clave de cada foto, nunca la
 * URL: así se puede cambiar de almacén o de dominio sin tocar datos.
 *
 * Funciones puras: claves, tipos admitidos y tamaños.
 */

export const IMAGE_KINDS = ["dish", "floor"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** Lo que admite el servidor. HEIC (iPhone) lo convierte a JPEG el navegador antes de subirlo (`shrinkImage`). */
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** Tamaño máximo de una foto subida: el cuerpo de una función de Vercel admite 4,5 MB. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** Más píxeles que esto no se abre (una foto de móvil de 50 Mpx cabe; una bomba de descompresión, no). */
export const MAX_INPUT_PIXELS = 60_000_000;

export type ImageUploadError = "IMAGE_TOO_LARGE" | "IMAGE_TYPE" | "IMAGE_UNREADABLE" | "MEDIA_DISABLED";

/** Comprueba lo que se puede saber sin abrir la foto. null = bien. */
export function checkImageFile(file: { type: string; size: number }): ImageUploadError | null {
  if (file.size > MAX_IMAGE_BYTES) return "IMAGE_TOO_LARGE";
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) return "IMAGE_TYPE";
  return null;
}

/** `t/<tenantId>/<kind>/<id>.webp`. El id es aleatorio: una foto nueva es siempre otra clave (caché inmutable). */
export function imageKey(tenantId: string, kind: ImageKind, id: string): string {
  return `t/${tenantId}/${kind}/${id}.webp`;
}

/** Versión más pequeña de la misma foto: `…/<id>-480.webp`. */
export function variantKey(key: string, width: number): string {
  return key.replace(/\.webp$/, `-${width}.webp`);
}

const KEY = /^t\/([A-Za-z0-9_-]+)\/(dish|floor)\/[A-Za-z0-9_-]+\.webp$/;

/** La clave es de una foto de este local (nunca se sirve ni se guarda una de otro). */
export function isTenantImageKey(key: string, tenantId: string): boolean {
  const match = KEY.exec(key);
  return match !== null && match[1] === tenantId;
}

/**
 * Tamaño final: el lado mayor no pasa de `maxSide` y, con `aspect` (ancho / alto), se recorta al
 * centro con esa proporción. Nunca se agranda una foto pequeña.
 */
export function targetSize(width: number, height: number, maxSide: number, aspect?: number) {
  let crop = { left: 0, top: 0, width, height };
  if (aspect) {
    const current = width / height;
    if (current > aspect) {
      const w = Math.round(height * aspect);
      crop = { left: Math.floor((width - w) / 2), top: 0, width: w, height };
    } else if (current < aspect) {
      const h = Math.round(width / aspect);
      crop = { left: 0, top: Math.floor((height - h) / 2), width, height: h };
    }
  }
  const scale = Math.min(1, maxSide / Math.max(crop.width, crop.height));
  return { crop, width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)) };
}
