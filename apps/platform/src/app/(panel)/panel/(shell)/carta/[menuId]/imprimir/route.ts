import { z } from "zod";
import { es } from "@/i18n/es";
import { getPaperMenu } from "@/modules/menu/application/paper-menu";
import { PAPER_FORMATS, paperMenuFileName, printedOn } from "@/modules/menu/domain/paper-menu";
import { download, notFound } from "@/modules/menu/downloads";
import { appBaseUrl } from "@/modules/menu/infra/app-url";
import { renderPaperMenuPdf } from "@/modules/menu/infra/print/paper-menu-document";
import { describeAvailability } from "@/modules/menu/ui/format";
import { requirePanel } from "@/modules/tenancy/panel";

const querySchema = z.object({ formato: z.enum(PAPER_FORMATS).default("a4") });

/** MENU-10: la carta `menuId` en PDF A4 o A5 (`?formato=a5`). OWNER con el módulo MENU, como el editor. */
export async function GET(request: Request, { params }: { params: Promise<{ menuId: string }> }) {
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return notFound();
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU") || panel.membership.role !== "OWNER") return notFound();

  const { menuId } = await params;
  // El local sale de la sesión: una carta de otro local no se encuentra (getTenantDb).
  const paper = await getPaperMenu(panel.membership.tenantId, menuId, appBaseUrl());
  if (!paper) return notFound();

  const format = query.data.formato;
  const pdf = await renderPaperMenuPdf({
    format,
    venueName: paper.venueName,
    menu: paper.menu,
    availability: describeAvailability(paper.menu.availability),
    allergenNoticeExtra: paper.allergenNoticeExtra,
    qrUrl: paper.qrUrl,
    printedOn: printedOn(new Date(), paper.timezone),
    texts: { ...es.menu.paper.pdf, allergenNames: es.menu.allergens, tagNames: es.menu.tags },
  });
  return download(pdf, "application/pdf", paperMenuFileName(paper.slug, paper.menu.name, format));
}
