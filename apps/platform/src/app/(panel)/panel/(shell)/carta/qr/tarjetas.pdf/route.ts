import { es } from "@/i18n/es";
import { allQrCodes } from "@/modules/menu/application/qr-codes";
import { displayUrl, slugifyFileName } from "@/modules/menu/domain/qr";
import { download, requireQrCodes } from "@/modules/menu/downloads";
import { appBaseUrl } from "@/modules/menu/infra/app-url";
import { renderQrCardsPdf } from "@/modules/menu/infra/print/qr-cards-document";

const t = es.menu.qr;

/** MENU-08: PDF A4 con una tarjeta A6 por QR (el general y uno por mesa activa). */
export async function GET() {
  const access = await requireQrCodes();
  if (!access.ok) return access.response;
  const { codes } = access;
  const pdf = await renderQrCardsPdf({
    venueName: codes.venueName,
    shortUrl: displayUrl(appBaseUrl(), codes.slug),
    codes: allQrCodes(codes),
    texts: { ...t.card, table: t.table },
  });
  return download(pdf, "application/pdf", `${slugifyFileName(codes.slug)}-qr-mesas.pdf`);
}
