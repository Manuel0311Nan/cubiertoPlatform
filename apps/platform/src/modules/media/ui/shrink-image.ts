/**
 * Reduce una foto en el navegador antes de subirla (createImageBitmap respeta la orientación de la
 * cámara) y la pasa a JPEG, también una HEIC del iPhone si el navegador la abre. Si no puede, la
 * devuelve tal cual y el servidor dice qué pasa. Lo usan la carta desde foto (MENU-11), las fotos
 * de los platos (MENU-03) y la foto del plano (RES-16).
 */
export async function shrinkImage(file: File, maxSide: number, quality = 0.82): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.type !== "image/heic" && file.type !== "image/heif" && file.size < 1_000_000) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  }
}
