import { z } from "zod";
import { es } from "@/i18n/es";
import { findQrCode } from "@/modules/menu/application/qr-codes";
import { QR_IMAGE_FORMATS, qrFileName, qrSvg } from "@/modules/menu/domain/qr";
import { download, notFound, requireQrCodes } from "@/modules/menu/downloads";
import { qrPng } from "@/modules/menu/infra/print/qr-png";

const t = es.menu.qr;

const querySchema = z.object({ codigo: z.string().min(1).max(64), formato: z.enum(QR_IMAGE_FORMATS) });

/** MENU-08: un QR en PNG o SVG. `?codigo=general|<id de mesa>&formato=png|svg`. */
export async function GET(request: Request) {
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return notFound();
  const access = await requireQrCodes();
  if (!access.ok) return access.response;
  // Solo códigos de este local: una mesa de otro, o desactivada, no aparece en la lista.
  const code = findQrCode(access.codes, query.data.codigo);
  if (!code) return notFound();

  const name = qrFileName(access.codes.slug, code.table, query.data.formato);
  if (query.data.formato === "svg") {
    const title = `${access.codes.venueName} · ${code.table === null ? t.generalTitle : t.table(code.table)}`;
    return download(qrSvg(code.url, title), "image/svg+xml; charset=utf-8", name);
  }
  return download(await qrPng(code.url), "image/png", name);
}
