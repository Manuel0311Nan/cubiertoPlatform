import { requirePanel } from "@/modules/tenancy/panel";
import { getQrCodes, type QrCodes } from "./application/qr-codes";
import { appBaseUrl } from "./infra/app-url";

/**
 * Descargas del panel (MENU-08): rutas GET que devuelven archivos. Mismo permiso que la pantalla
 * de los QR: OWNER con el módulo MENU (CLAUDE.md §6.4). El local sale de la sesión (§6.2).
 * Sin sesión, requirePanel lleva a la entrada.
 */
export async function requireQrCodes(): Promise<{ ok: true; codes: QrCodes } | { ok: false; response: Response }> {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU") || panel.membership.role !== "OWNER") return { ok: false, response: notFound() };
  const codes = await getQrCodes(panel.membership.tenantId, appBaseUrl());
  return codes ? { ok: true, codes } : { ok: false, response: notFound() };
}

export const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/** Archivo para descargar: privado (va con la sesión) y con su nombre. */
export function download(body: Buffer | string, type: string, fileName: string): Response {
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
