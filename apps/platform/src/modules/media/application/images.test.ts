import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { memoryImages, mediaMode } from "../infra/store";
import { imageUrl, uploadImage } from "./images";

async function photo(width: number, height: number, withGps = false): Promise<Uint8Array> {
  const image = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } }).jpeg();
  if (withGps) image.withExif({ IFD0: { Make: "Phone", Artist: "Dueño" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 29/1 0/1" } });
  return new Uint8Array(await image.toBuffer());
}

describe("fotos: subir", () => {
  test("MENU-03: guarda una foto de plato en WebP 4:3 con su versión pequeña y sin EXIF", async () => {
    const result = await uploadImage({ tenantId: "tenantA", kind: "dish", bytes: await photo(3000, 4000, true), maxSide: 1200, aspect: 4 / 3, variants: [480] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result).toMatchObject({ width: 1200, height: 900 });
    expect(result.key).toMatch(/^t\/tenantA\/dish\/[A-Za-z0-9_-]+\.webp$/);

    const main = memoryImages.get(result.key)!;
    expect(main.contentType).toBe("image/webp");
    const meta = await sharp(main.body).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 1200, height: 900 });
    expect(meta.exif).toBeUndefined();

    const small = memoryImages.get(result.key.replace(".webp", "-480.webp"))!;
    expect(await sharp(small.body).metadata()).toMatchObject({ width: 480, height: 360 });
  });

  test("RES-16: la foto del plano mantiene su proporción y no se agranda", async () => {
    const result = await uploadImage({ tenantId: "tenantA", kind: "floor", bytes: await photo(900, 600), maxSide: 2000 });
    expect(result).toMatchObject({ ok: true, width: 900, height: 600 });
  });

  test("MENU-03: un archivo que no es una foto no se guarda", async () => {
    const before = memoryImages.size;
    const result = await uploadImage({ tenantId: "tenantA", kind: "dish", bytes: new TextEncoder().encode("no soy una foto"), maxSide: 1200 });
    expect(result).toEqual({ ok: false, code: "IMAGE_UNREADABLE" });
    expect(memoryImages.size).toBe(before);
  });

  test("MENU-03: sin almacén (preview sin claves) las fotos se desactivan", async () => {
    expect(await uploadImage({ tenantId: "tenantA", kind: "dish", bytes: await photo(10, 10), maxSide: 1200 }, null)).toEqual({ ok: false, code: "MEDIA_DISABLED" });
    expect(mediaMode({ VERCEL_ENV: "preview", VERCEL: "1", NODE_ENV: "production" })).toBe("off");
    expect(mediaMode({ NODE_ENV: "development" })).toBe("local");
    expect(
      mediaMode({ R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "b", R2_SECRET_ACCESS_KEY: "c", R2_BUCKET: "d", R2_PUBLIC_URL: "https://img.cubierto.site", NODE_ENV: "production" }),
    ).toBe("r2");
  });

  test("MENU-03: la URL de una foto de otro local no se da", () => {
    expect(imageUrl("t/tenantA/dish/x.webp", "tenantA", 480)).toBe("https://img.test/t/tenantA/dish/x-480.webp");
    expect(imageUrl("t/tenantA/dish/x.webp", "tenantB")).toBeNull();
  });
});
