"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { reservationsDay as t } from "@/i18n/es-sala";

const REFRESH_MS = 20_000;

/**
 * RES-08: la sala se actualiza sola cada 20 s y al volver a la pestaña, con "Actualizado hace X s".
 * Vuelve a pedir la página al servidor (`router.refresh()`), que conserva lo escrito en los
 * formularios; no se refresca mientras alguien escribe en uno. Sin dependencias: con TanStack Query
 * haría falta además una ruta de API que repitiera la consulta de la página.
 */
export function AutoRefresh({ renderedAt }: { renderedAt: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const refresh = () => startTransition(() => router.refresh());
    const typing = () => {
      const el = document.activeElement;
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
    };
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible" && !typing()) refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(interval);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  const seconds = now === null ? 0 : Math.max(0, Math.round((now - Date.parse(renderedAt)) / 1000));
  return (
    <div className="flex items-center gap-3 text-sm text-mute">
      <span>{t.updatedAgo(seconds)}</span>
      <button type="button" className="btn min-h-11 px-3.5 text-sm" onClick={() => startTransition(() => router.refresh())} disabled={pending}>
        {t.refresh}
      </button>
    </div>
  );
}
