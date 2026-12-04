import { es } from "@/i18n/es";
import { allQrCodes } from "@/modules/menu/application/qr-codes";
import { qrFileName, qrSvg, slugifyFileName } from "@/modules/menu/domain/qr";
import { download, requireQrCodes } from "@/modules/menu/downloads";
import { qrPng } from "@/modules/menu/infra/print/qr-png";
import { createZip, type ZipEntry } from "@/modules/menu/infra/print/zip";

const t = es.menu.qr;

/** MENU-08: todos los QR (general y mesas activas) en PNG y SVG dentro de un ZIP. */
export async function GET() {
  const access = await requireQrCodes();
  if (!access.ok) return access.response;
  const { codes } = access;
  const entries: ZipEntry[] = [];
  for (const code of allQrCodes(codes)) {
    const title = `${codes.venueName} · ${code.table === null ? t.generalTitle : t.table(code.table)}`;
    entries.push({ name: qrFileName(codes.slug, code.table, "png"), data: await qrPng(code.url) });
    entries.push({ name: qrFileName(codes.slug, code.table, "svg"), data: Buffer.from(qrSvg(code.url, title), "utf8") });
  }
  return download(createZip(entries, new Date()), "application/zip", `${slugifyFileName(codes.slug)}-codigos-qr.zip`);
}
