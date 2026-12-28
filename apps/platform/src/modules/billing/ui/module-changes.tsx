import Link from "next/link";
import { es } from "@/i18n/es";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { MODULE_KEYS } from "@/modules/tenancy/domain/modules";
import { addModuleAction, cancelPlanAction, removeModuleAction, undoRemovalAction } from "../actions";
import type { ModuleOptions } from "../application/changes";
import { formatEuros, SITE_SETUP_TOTAL_CENTS } from "../domain/amounts";
import { catalogPrice, MONTHLY_KEY_BY_MODULE } from "../domain/catalog";
import type { AddPlan, RemovePlan } from "../domain/changes";
import { SubmitButton } from "@/ui/forms/submit-button";

const t = es.billing.changes;
const PLAN_PATH = "/panel/ajustes/plan";

export type ChangeRequest = { kind: "add" | "remove"; module: ModuleKeyValue } | { kind: "cancel" } | null;

/** Lee `?cambio=anadir|quitar|baja&m=MENU` de la URL: la confirmación funciona sin JavaScript. */
export function parseChangeRequest(cambio: string | undefined, module: string | undefined): ChangeRequest {
  if (cambio === "baja") return { kind: "cancel" };
  const key = MODULE_KEYS.find((candidate) => candidate === module);
  if (!key) return null;
  if (cambio === "anadir") return { kind: "add", module: key };
  if (cambio === "quitar") return { kind: "remove", module: key };
  return null;
}

function changeHref(cambio: string, module?: ModuleKeyValue): string {
  return `${PLAN_PATH}?cambio=${cambio}${module ? `&m=${module}` : ""}#cambio`;
}

function modulePrice(module: ModuleKeyValue): string {
  return formatEuros(catalogPrice(MONTHLY_KEY_BY_MODULE[module]).unitAmountCents);
}

const LOOSE_TOTAL = formatEuros(MODULE_KEYS.reduce((sum, key) => sum + catalogPrice(MONTHLY_KEY_BY_MODULE[key]).unitAmountCents, 0));
const PACK_PRICE = formatEuros(catalogPrice("pack_monthly").unitAmountCents);

/** BILL-04 a BILL-06 · "Tus módulos" en Ajustes → Plan y factura. */
export function ModuleChanges({ options }: { options: ModuleOptions }) {
  return (
    <section aria-labelledby="modules-title" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-5">
      <div>
        <h2 id="modules-title" className="text-[1.25rem] font-[750]">
          {t.title}
        </h2>
        <p className="max-w-[62ch] text-sm text-mute">{options.canChange ? t.intro : t.locked}</p>
      </div>
      <ul className="flex flex-col divide-y divide-line">
        {options.options.map((option) => {
          const name = es.modules[option.module].name;
          return (
            <li key={option.module} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <span className="min-w-[12rem] flex-1">
                <b className="font-[650]">{name}</b>
                <span className="block text-sm text-mute">{es.modules[option.module].detail}</span>
              </span>
              {option.state === "INCLUDED" ? (
                <span className="flex items-center gap-3">
                  <span className="text-sm font-[650] text-bottle">{t.included}</span>
                  {options.canChange ? (
                    <Link href={changeHref("quitar", option.module)} className="link py-2 text-sm" aria-label={t.removeLabel(name)}>
                      {t.remove}
                    </Link>
                  ) : null}
                </span>
              ) : null}
              {option.state === "LEAVING" && option.leavingAt ? (
                <span className="flex flex-wrap items-center gap-3">
                  <span className="text-sm">{t.leaving(option.leavingAt)}</span>
                  <form action={undoRemovalAction}>
                    <input type="hidden" name="module" value={option.module} />
                    <SubmitButton className="btn min-h-11 px-3.5 text-sm" pendingLabel={`${t.keep}…`} aria-label={t.keepLabel(name)}>
                      {t.keep}
                    </SubmitButton>
                  </form>
                </span>
              ) : null}
              {option.state === "COURTESY" ? <span className="text-sm font-[650] text-bottle">{t.courtesy}</span> : null}
              {option.state === "AVAILABLE" ? (
                <span className="flex items-center gap-3">
                  <span className="text-sm tabular-nums">{t.price(modulePrice(option.module))}</span>
                  {options.canChange ? (
                    <Link href={changeHref("anadir", option.module)} className="btn min-h-11 px-3.5 text-sm" aria-label={t.addLabel(name)}>
                      {t.add}
                    </Link>
                  ) : null}
                </span>
              ) : null}
              {option.state === "BY_REQUEST" && options.sitePayment ? (
                <span className="flex max-w-[34ch] flex-col gap-1">
                  <a href={options.sitePayment.url} className="btn btn-primary min-h-11 px-3.5 text-sm">
                    {t.sitePay(formatEuros(SITE_SETUP_TOTAL_CENTS))}
                  </a>
                  <span className="text-sm text-mute">
                    {t.sitePayHint(formatEuros(options.sitePayment.monthlyCents), options.sitePayment.expiresAt)}
                  </span>
                </span>
              ) : null}
              {option.state === "BY_REQUEST" && !options.sitePayment ? (
                <span className="max-w-[28ch] text-sm text-mute">{options.siteProcessing ? t.siteProcessing : t.siteByRequest}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {options.options.some((option) => option.state === "LEAVING") ? (
        <p className="text-sm">{t.nextFee(formatEuros(options.nextMonthlyCents), options.nextPeriodStartsAt)}</p>
      ) : null}
      {options.canChange ? (
        <Link href={changeHref("baja")} className="link self-start py-2 text-sm">
          {t.cancelAll}
        </Link>
      ) : null}
    </section>
  );
}

function ConfirmBox({
  children,
  action,
  module,
  submit,
}: {
  children: React.ReactNode;
  action: (formData: FormData) => Promise<void>;
  module?: ModuleKeyValue;
  submit: string;
}) {
  return (
    <section id="cambio" aria-labelledby="confirm-title" className="flex flex-col gap-3 rounded-2xl border-2 border-saffron bg-white p-5">
      <h2 id="confirm-title" className="text-[1.25rem] font-[750]">
        {t.confirmTitle}
      </h2>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <form action={action}>
          {module ? <input type="hidden" name="module" value={module} /> : null}
          <SubmitButton className="btn btn-primary" pendingLabel={`${submit}…`}>
            {submit}
          </SubmitButton>
        </form>
        <Link href={PLAN_PATH} className="link py-2">
          {t.cancel}
        </Link>
      </div>
    </section>
  );
}

/** Confirmación de "Añadir" con el importe (BILL-04) y del pack automático (BILL-05). */
export function ConfirmAdd({ module, plan, periodEnd }: { module: ModuleKeyValue; plan: Extract<AddPlan, { ok: true }>; periodEnd: Date }) {
  const name = es.modules[module].name;
  return (
    <ConfirmBox action={plan.kind === "UNDO_REMOVAL" ? undoRemovalAction : addModuleAction} module={module} submit={t.confirm}>
      <p className="max-w-[62ch]">
        {plan.kind === "ADD" && plan.becomesPack ? t.addPackBody(name, PACK_PRICE, LOOSE_TOTAL) : t.addBody(name, formatEuros(plan.monthlyCents))}
      </p>
      {plan.kind === "ADD" ? <p className="max-w-[62ch] text-sm text-mute">{t.addProrated(periodEnd)}</p> : null}
    </ConfirmBox>
  );
}

/** Confirmación de "Quitar" con la cuota nueva y la fecha (BILL-05 y BILL-06). */
export function ConfirmRemove({
  module,
  plan,
  pilotDiscount,
}: {
  module: ModuleKeyValue;
  plan: Extract<RemovePlan, { ok: true }>;
  pilotDiscount: boolean;
}) {
  const name = es.modules[module].name;
  if (plan.kind === "CANCEL_ALL") {
    return (
      <ConfirmBox action={cancelPlanAction} submit={t.cancelAllConfirm}>
        <p className="max-w-[62ch]">{t.lastModuleBody(name, plan.effectiveAt)}</p>
      </ConfirmBox>
    );
  }
  return (
    <ConfirmBox action={removeModuleAction} module={module} submit={t.confirm}>
      <p className="max-w-[62ch]">{t.removeBody(name, plan.effectiveAt, formatEuros(plan.monthlyCents))}</p>
      {plan.leavesPack ? <p className="max-w-[62ch] text-sm">{t.leavePack}</p> : null}
      {plan.leavesPack && pilotDiscount ? <p className="max-w-[62ch] text-sm text-mute">{t.leavePilot}</p> : null}
    </ConfirmBox>
  );
}

/** Confirmación de la baja de todo (BILL-06). */
export function ConfirmCancel({ periodEnd }: { periodEnd: Date }) {
  return (
    <ConfirmBox action={cancelPlanAction} submit={t.cancelAllConfirm}>
      <p className="max-w-[62ch]">{t.cancelAllBody(periodEnd)}</p>
    </ConfirmBox>
  );
}
