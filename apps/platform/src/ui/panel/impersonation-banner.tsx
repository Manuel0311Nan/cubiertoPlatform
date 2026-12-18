"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { support } from "@/i18n/es-soporte";
import {
  disableImpersonationWriteAction,
  enableImpersonationWriteAction,
  endImpersonationAction,
} from "@/modules/identity/impersonation-actions";
import { READ_ONLY_FLAG } from "@/modules/identity/domain/impersonation";

const t = support.banner;

/**
 * PLT-09: aviso fijo arriba del panel mientras el superadmin está dentro de un local, con "Salir",
 * "Permitir cambios" (con casilla de confirmación obligatoria) o "Volver a solo lectura". Funciona
 * sin JavaScript: son formularios normales; la ruta actual se pinta ya en el servidor.
 */
export function ImpersonationBanner({
  tenantName,
  canWrite,
  expiresAt,
  timeZone,
}: {
  tenantName: string;
  canWrite: boolean;
  expiresAt: string;
  timeZone: string;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const blocked = !canWrite && params.has(READ_ONLY_FLAG);
  const confirmMissing = !canWrite && params.has("confirmar-cambios");
  const until = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(expiresAt));

  return (
    <section
      aria-label={t.label}
      className={`flex flex-col gap-2.5 border-b-4 px-5 py-3 text-[0.9375rem] leading-snug md:px-9 ${
        canWrite ? "border-tomato bg-tomato-soft text-tomato-ink" : "border-saffron bg-saffron/15 text-ink"
      }`}
    >
      <p>
        <b className="font-[700]">{canWrite ? t.canWrite(tenantName) : t.readOnly(tenantName)}</b> {t.until(until)}
      </p>
      {blocked || confirmMissing ? (
        <p role="status" className="rounded-lg border-2 border-tomato bg-white p-2.5 text-sm text-tomato-ink">
          {blocked ? t.readOnlyBlocked : t.confirmRequired}
        </p>
      ) : null}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <form action={endImpersonationAction}>
          <button type="submit" className="btn min-h-11 bg-white px-3.5 text-sm">
            {t.exit}
          </button>
        </form>
        {canWrite ? (
          <form action={disableImpersonationWriteAction}>
            <input type="hidden" name="returnTo" value={pathname} />
            <button type="submit" className="btn min-h-11 bg-white px-3.5 text-sm">
              {t.backToReadOnly}
            </button>
          </form>
        ) : (
          <details className="group" open={blocked || confirmMissing}>
            <summary className="btn min-h-11 cursor-pointer bg-white px-3.5 text-sm">{t.allowSummary}</summary>
            <form action={enableImpersonationWriteAction} aria-label={t.allowSummary} className="mt-2 flex max-w-xl flex-col gap-2">
              <input type="hidden" name="returnTo" value={pathname} />
              <label className="check">
                <input type="checkbox" name="confirm" required />
                <span>{t.allowConfirm(tenantName)}</span>
              </label>
              <button type="submit" className="btn btn-primary min-h-11 self-start px-3.5 text-sm">
                {t.allowSubmit}
              </button>
            </form>
          </details>
        )}
      </div>
    </section>
  );
}
