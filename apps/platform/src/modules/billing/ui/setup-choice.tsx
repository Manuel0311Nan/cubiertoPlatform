import { es } from "@/i18n/es";
import type { SetupMode } from "../domain/setup-price";

const t = es.billing.admin.setup;

/**
 * BILL-11 · Alta normal, rebajada o gratis. El importe sale solo con "Rebajada" marcada, con CSS, para
 * que funcione igual sin JavaScript. Se valida en el servidor: un
 * `pattern` en un campo que puede quedar oculto bloquearía el envío sin decir por qué.
 */
export function SetupChoice({
  modes,
  defaultMode = "full",
  defaultEuros = "",
  hint,
  error,
}: {
  modes: readonly SetupMode[];
  defaultMode?: string;
  defaultEuros?: string;
  hint?: string;
  error?: string | null;
}) {
  return (
    <fieldset className="group flex flex-col gap-1" aria-describedby={[hint ? "setup-hint" : "", error ? "setup-error" : ""].join(" ").trim() || undefined}>
      <legend className="text-sm font-[650]">{t.legend}</legend>
      {hint ? (
        <p id="setup-hint" className="mb-1 text-[0.8125rem] leading-snug text-mute">
          {hint}
        </p>
      ) : null}
      {modes.map((mode) => (
        <label key={mode} className="check">
          <input type="radio" name="setup" value={mode} defaultChecked={mode === defaultMode} />
          <span>{t.modes[mode]}</span>
        </label>
      ))}
      <div className="hidden max-w-[16rem] flex-col gap-1.5 group-has-[input[value=reduced]:checked]:flex">
        <label htmlFor="setupEuros" className="text-sm font-[650]">
          {t.eurosLabel}
        </label>
        <input
          id="setupEuros"
          name="setupEuros"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          defaultValue={defaultEuros}
          aria-describedby="setupEuros-hint"
          className="input"
        />
        <p id="setupEuros-hint" className="text-[0.8125rem] leading-snug text-mute">
          {t.eurosHint}
        </p>
      </div>
      {error ? (
        <p id="setup-error" className="text-sm leading-snug text-tomato-ink">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
