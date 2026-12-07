import { describe, expect, test } from "vitest";
import { checkImageFile, imageKey, isTenantImageKey, targetSize, variantKey } from "./image";

describe("fotos: reglas puras", () => {
  test("MENU-03: solo JPEG, PNG o WebP de hasta 4 MB", () => {
    expect(checkImageFile({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(checkImageFile({ type: "image/gif", size: 1000 })).toBe("IMAGE_TYPE");
    expect(checkImageFile({ type: "image/png", size: 5 * 1024 * 1024 })).toBe("IMAGE_TOO_LARGE");
  });

  test("MENU-03: la clave lleva el local y no sirve para otro", () => {
    const key = imageKey("tenantA", "dish", "abc_123");
    expect(key).toBe("t/tenantA/dish/abc_123.webp");
    expect(variantKey(key, 480)).toBe("t/tenantA/dish/abc_123-480.webp");
    expect(isTenantImageKey(key, "tenantA")).toBe(true);
    expect(isTenantImageKey(key, "tenantB")).toBe(false);
    expect(isTenantImageKey("t/tenantA/dish/../../x.webp", "tenantA")).toBe(false);
    expect(isTenantImageKey("https://otro.com/x.webp", "tenantA")).toBe(false);
  });

  test("MENU-03: recorta al centro en 4:3 y no agranda", () => {
    expect(targetSize(4000, 3000, 1200, 4 / 3)).toEqual({ crop: { left: 0, top: 0, width: 4000, height: 3000 }, width: 1200, height: 900 });
    expect(targetSize(3000, 4000, 1200, 4 / 3)).toEqual({ crop: { left: 0, top: 875, width: 3000, height: 2250 }, width: 1200, height: 900 });
    expect(targetSize(800, 600, 1200, 4 / 3)).toEqual({ crop: { left: 0, top: 0, width: 800, height: 600 }, width: 800, height: 600 });
    expect(targetSize(3000, 1000, 2000)).toEqual({ crop: { left: 0, top: 0, width: 3000, height: 1000 }, width: 2000, height: 667 });
  });
});
