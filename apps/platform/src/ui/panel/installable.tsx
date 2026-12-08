"use client";

import { useEffect } from "react";

/**
 * PLT-12: registra el service worker del panel instalable (`/sw.js`), que solo cambia el error del
 * navegador sin red por la pantalla "Sin conexión". En desarrollo no se registra (cachearía la
 * pantalla mientras se cambia el código); en producción y en las previews, sí.
 */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Sin service worker el panel funciona igual; solo se pierde la pantalla "Sin conexión".
    });
  }, []);
  return null;
}
