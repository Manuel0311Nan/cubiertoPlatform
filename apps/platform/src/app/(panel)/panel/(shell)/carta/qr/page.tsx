import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { es } from "@/i18n/es";
import { getQrCodes } from "@/modules/menu/application/qr-codes";
import { listMenus } from "@/modules/menu/application/editor";
import { SERVICE_PATH } from "@/modules/menu/domain/menu";
import { QR_IMAGE_FORMATS, QR_PDF_PATH, QR_ZIP_PATH, qrFilePath, qrMatrix, qrPath, qrViewBoxSize, type QrCode } from "@/modules/menu/domain/qr";
import { appBaseUrl } from "@/modules/menu/infra/app-url";
import { MenuTabs } from "@/modules/menu/ui/menu-tabs";
import { requirePanel } from "@/modules/tenancy/panel";
import { TABLES_PATH } from "@/modules/venue/domain/tables";
import { Alert } from "@/ui/forms/field-error";
import { SectionHeading, SectionPage } from "@/ui/panel/section-page";

const t = es.menu.qr;

export const metadata: Metadata = { title: t.metaTitle };

/** El QR dibujado en la página, igual que el que se descarga (mismo trazado). */
function QrPreview({ code, label }: { code: QrCode; label: string }) {
  const matrix = qrMatrix(code.url);
  const size = qrViewBoxSize(matrix);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" className="size-32 shrink-0 rounded-lg border border-line bg-white">
      <path d={qrPath(matrix)} fill="#000" />
    </svg>
  );
}

function QrCard({ code, title, subtitle, which }: { code: QrCode; title: string; subtitle: string | null; which: string }) {
  return (
    <li className="flex items-center gap-4 rounded-2xl border border-line bg-white p-4">
      <QrPreview code={code} label={`QR · ${title}`} />
      <div className="flex min-w-0 flex-col gap-2">
        <div>
          <h3 className="text-[1.125rem] leading-tight font-[750]">{title}</h3>
          {subtitle ? <p className="text-sm text-mute">{subtitle}</p> : null}
        </div>
        <p className="flex flex-wrap gap-2">
          {QR_IMAGE_FORMATS.map((format) => (
            <a key={format} href={qrFilePath(code.code, format)} download className="btn min-h-11 px-3 text-sm" aria-label={t.downloadLabel(t[format], which)}>
              {t[format]}
            </a>
          ))}
        </p>
      </div>
    </li>
  );
}

/** MENU-08 · Carta: códigos QR (vista D13). Solo OWNER, como el editor. */
export default async function QrCodesPage() {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  if (panel.membership.role !== "OWNER") redirect(SERVICE_PATH);
  const tenantId = panel.membership.tenantId;
  const [menus, codes] = await Promise.all([listMenus(tenantId), getQrCodes(tenantId, appBaseUrl())]);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading section="menu" />
      <MenuTabs menus={menus} currentId="qr" />
      {!codes ? (
        <Alert>{t.noSlug}</Alert>
      ) : (
        <>
          <div className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-4 md:p-5">
            <div className="flex flex-col gap-1">
              <h2 className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">{t.title}</h2>
              <p className="max-w-[60ch] text-mute">{t.intro}</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col items-start gap-1.5">
                <a href={QR_PDF_PATH} download className="btn btn-primary">
                  {t.downloadPdf}
                </a>
                <p className="text-sm text-mute">{t.downloadPdfHint}</p>
              </div>
              <div className="flex flex-col items-start gap-1.5">
                <a href={QR_ZIP_PATH} download className="btn">
                  {t.downloadAll}
                </a>
                <p className="text-sm text-mute">{t.downloadAllHint}</p>
              </div>
            </div>
          </div>

          <section aria-labelledby="qr-general" className="flex flex-col gap-3">
            <div>
              <h2 id="qr-general" className="text-[1.25rem] font-[750] tracking-[-0.02em]">
                {t.generalTitle}
              </h2>
              <p className="max-w-[60ch] text-sm text-mute">{t.generalHint}</p>
            </div>
            <ul className="grid gap-3 lg:grid-cols-2">
              <QrCard code={codes.general} title={t.generalTitle} subtitle={null} which={t.general} />
            </ul>
          </section>

          <section aria-labelledby="qr-mesas" className="flex flex-col gap-3">
            <div>
              <h2 id="qr-mesas" className="text-[1.25rem] font-[750] tracking-[-0.02em]">
                {t.tablesTitle}
              </h2>
              <p className="max-w-[60ch] text-sm text-mute">{t.tablesHint}</p>
            </div>
            {codes.tables.length === 0 ? (
              <p className="max-w-[60ch] rounded-2xl border border-line bg-white p-4">
                {t.noTables}{" "}
                <Link href={TABLES_PATH} className="link">
                  {t.manageTables}
                </Link>
              </p>
            ) : (
              <ul className="grid gap-3 lg:grid-cols-2">
                {codes.tables.map((code) => (
                  <QrCard key={code.code} code={code} title={t.table(code.table ?? "")} subtitle={code.zone} which={t.tableQr(code.table ?? "")} />
                ))}
              </ul>
            )}
            {codes.inactiveTables > 0 ? (
              <p className="text-sm text-mute">
                {t.inactiveNote(codes.inactiveTables)}{" "}
                <Link href={TABLES_PATH} className="link">
                  {t.manageTables}
                </Link>
              </p>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}
