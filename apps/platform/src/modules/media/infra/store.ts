import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { AwsClient } from "aws4fetch";

/**
 * Dónde se guardan las fotos. Producción: Cloudflare R2 por su API compatible con S3 (firma con
 * `aws4fetch`, 2 kB y sin dependencias, en lugar del SDK de AWS). En `pnpm dev` sin claves, en
 * `public/media-local/` (Next las sirve); en tests, en memoria. Las previews de Vercel tienen el
 * disco de solo lectura: sin claves de R2, las fotos se desactivan y el panel lo dice.
 */

export interface ImageStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
  publicUrl(key: string): string;
}

export type MediaMode = "r2" | "local" | "memory" | "off";

type Env = Record<string, string | undefined>;

export function mediaMode(env: Env = process.env): MediaMode {
  if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET && env.R2_PUBLIC_URL) return "r2";
  if (env.NODE_ENV === "test") return "memory";
  if (env.NODE_ENV === "development" && !env.VERCEL) return "local";
  return "off";
}

/** Un año e inmutable: una foto nueva tiene siempre una clave nueva. */
const CACHE_CONTROL = "public, max-age=31536000, immutable";

function r2Store(env: Env): ImageStore {
  const client = new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID!, secretAccessKey: env.R2_SECRET_ACCESS_KEY!, service: "s3", region: "auto" });
  const base = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET}`;
  const publicBase = env.R2_PUBLIC_URL!.replace(/\/$/, "");
  return {
    async put(key, body, contentType) {
      const response = await client.fetch(`${base}/${key}`, {
        method: "PUT",
        body: body as unknown as BodyInit,
        headers: { "Content-Type": contentType, "Cache-Control": CACHE_CONTROL },
      });
      if (!response.ok) throw new Error(`R2 PUT ${response.status}`);
    },
    async remove(key) {
      const response = await client.fetch(`${base}/${key}`, { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error(`R2 DELETE ${response.status}`);
    },
    publicUrl: (key) => `${publicBase}/${key}`,
  };
}

const LOCAL_DIR = "media-local";

function localStore(): ImageStore {
  const root = join(process.cwd(), "public", LOCAL_DIR);
  return {
    async put(key, body) {
      const path = join(root, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    },
    async remove(key) {
      await unlink(join(root, key)).catch(() => undefined);
    },
    publicUrl: (key) => `/${LOCAL_DIR}/${key}`,
  };
}

/** Tests: lo guardado se puede mirar con `memoryImages`. */
export const memoryImages = new Map<string, { body: Uint8Array; contentType: string }>();

function memoryStore(): ImageStore {
  return {
    async put(key, body, contentType) {
      memoryImages.set(key, { body, contentType });
    },
    async remove(key) {
      memoryImages.delete(key);
    },
    publicUrl: (key) => `https://img.test/${key}`,
  };
}

/** El almacén según el entorno, o null si las fotos están desactivadas. */
export function getImageStore(env: Env = process.env): ImageStore | null {
  switch (mediaMode(env)) {
    case "r2":
      return r2Store(env);
    case "local":
      return localStore();
    case "memory":
      return memoryStore();
    case "off":
      return null;
  }
}
