"use client";

import { useEffect, useRef, useState } from "react";

interface Props {
  /** Texto que se copia. */
  text: string;
  /** Texto visible del botón ("Copiar enlace"): es también su nombre accesible. */
  label: string;
  copiedLabel: string;
  failedLabel: string;
  className?: string;
}

const FEEDBACK_MS = 2500;

/**
 * Botón que copia un texto al portapapeles (guía `copy-button` de modern-web-guidance). El aviso va
 * en un `role="status"` fuera del botón, para que se lea, y se ve igual que se oye. El botón no se
 * desactiva mientras se ve el aviso: copiar otra vez no hace daño. Si el navegador no deja copiar
 * (sin https o sin permiso), se dice, y el texto sigue a la vista para copiarlo a mano.
 */
export function CopyButton({ text, label, copiedLabel, failedLabel, className = "btn" }: Props) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    clearTimeout(timer.current);
    setResult(null);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    // Un fotograma después: si el mensaje se repite, el lector lo vuelve a anunciar.
    requestAnimationFrame(() => setResult(ok ? "copied" : "failed"));
    timer.current = setTimeout(() => setResult(null), FEEDBACK_MS);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button type="button" onClick={copy} className={className} data-copied={result === "copied" ? "" : undefined}>
        {label}
      </button>
      <span role="status" className={`text-sm font-[650] ${result === "failed" ? "text-tomato-ink" : "text-bottle"}`}>
        {result === "copied" ? copiedLabel : result === "failed" ? failedLabel : ""}
      </span>
    </span>
  );
}
