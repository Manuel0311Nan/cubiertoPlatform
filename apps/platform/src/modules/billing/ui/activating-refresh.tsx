"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * BILL-03: al volver de Stripe, la pantalla dice "Activando…" y se actualiza sola hasta que llega
 * el webhook. Pide la página al servidor cada 4 s durante 2 minutos como mucho; sin JavaScript queda
 * el enlace "Actualizar".
 */
export function ActivatingRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    let rounds = 0;
    const timer = window.setInterval(() => {
      rounds += 1;
      if (rounds > 30) window.clearInterval(timer);
      else router.refresh();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [active, router]);
  return null;
}
