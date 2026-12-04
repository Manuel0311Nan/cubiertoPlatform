import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { es } from "@/i18n/es";
import { getMenuImport } from "@/modules/menu/application/menu-import";
import { MENU_PATH, menuPath } from "@/modules/menu/domain/menu";
import { IMPORT_PATH } from "@/modules/menu/domain/menu-import";
import { requirePanel } from "@/modules/tenancy/panel";
import { Alert } from "@/ui/forms/field-error";
import { SectionHeading, SectionPage } from "@/ui/panel/section-page";

const t = es.menu.import;

export const metadata: Metadata = { title: es.menu.import.metaTitle };
// El estado cambia mientras la IA lee: nunca de caché.
export const dynamic = "force-dynamic";

/**
 * MENU-11: progreso de la lectura. Se recarga sola cada 3 s con `<meta http-equiv="refresh">`, que
 * funciona también sin JavaScript. Al terminar lleva a la primera carta creada.
 */
export default async function ImportProgressPage({ params }: { params: Promise<{ importId: string }> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  if (panel.membership.role !== "OWNER") notFound();
  const { importId } = await params;
  // El id de la dirección solo elige una fila: getTenantDb no deja ver las de otro local.
  const view = await getMenuImport(panel.membership.tenantId, importId);
  if (!view) notFound();

  if (view.status === "DONE" && view.menuIds[0]) redirect(`${menuPath(view.menuIds[0])}?aviso=imported`);

  if (view.status === "FAILED") {
    const code = view.error ?? "other";
    const message = code in t.failures ? t.failures[code as keyof typeof t.failures] : t.failures.other;
    return (
      <div className="flex flex-col gap-6">
        <SectionHeading section="menu" />
        <div className="flex max-w-[40rem] flex-col gap-4 rounded-2xl border border-line bg-white p-4 md:p-5">
          <h2 className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">{t.failedTitle}</h2>
          <Alert>{message}</Alert>
          <div className="flex flex-wrap items-center gap-3">
            <Link href={IMPORT_PATH} className="btn btn-primary">
              {t.retry}
            </Link>
            <Link href={`${MENU_PATH}/nueva`} className="link px-2 py-2.5">
              {t.createByHand}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <meta httpEquiv="refresh" content="3" />
      <SectionHeading section="menu" />
      <div className="flex max-w-[40rem] flex-col gap-4 rounded-2xl border border-line bg-white p-4 md:p-5">
        <h2 id="import-progress-title" className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
          {t.progressTitle}
        </h2>
        <progress
          aria-labelledby="import-progress-title"
          value={view.partsDone}
          max={view.partsTotal}
          className="h-3 w-full accent-bottle"
        />
        <p role="status">{t.progress(view.partsDone, view.partsTotal)}</p>
        <p className="text-sm text-mute">{t.progressHint}</p>
        <Link href={`${IMPORT_PATH}/${view.id}`} className="link self-start py-2 text-sm">
          {t.refresh}
        </Link>
      </div>
    </div>
  );
}
