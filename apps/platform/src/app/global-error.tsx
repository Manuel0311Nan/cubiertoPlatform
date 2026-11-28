"use client";

import "@fontsource-variable/bricolage-grotesque/wght.css";
import "./globals.css";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { es } from "@/i18n/es";

const t = es.globalError;

/**
 * Error que rompe hasta el layout raíz. Lo envía a Sentry (00-plataforma §9) y deja volver a
 * intentarlo. Sustituye a todo el documento, por eso lleva su propio <html>.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="es">
      <body className="antialiased">
        <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 p-6">
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático de la marca: next/image no aporta nada */}
          <img src="/brand/cubierto-logo-color.svg" alt={es.brand.name} width={110} height={29} />
          <h1 className="text-[2.125rem] leading-[1.05] font-[750] tracking-[-0.03em]">{t.title}</h1>
          <p className="text-mute">{t.body}</p>
          {error.digest ? <p className="text-sm text-mute">{t.reference(error.digest)}</p> : null}
          <button type="button" onClick={reset} className="btn btn-primary self-start">
            {t.retry}
          </button>
        </main>
      </body>
    </html>
  );
}
