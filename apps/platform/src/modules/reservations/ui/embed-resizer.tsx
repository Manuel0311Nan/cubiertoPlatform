"use client";

import { useEffect } from "react";
import { WIDGET_HEIGHT_MESSAGE } from "../domain/widget";

/**
 * RES-07 · Dentro del iframe del widget: avisa a la web del local de la altura del contenido cada vez
 * que cambia (pasos del formulario, errores, confirmación), para que el iframe no tenga barra de
 * desplazamiento propia. `embed.js` solo acepta el mensaje si viene de la plataforma y de su iframe.
 * La altura no es un dato sensible: se manda a cualquier origen.
 */
export function EmbedResizer({ targetId }: { targetId: string }) {
  useEffect(() => {
    const target = document.getElementById(targetId);
    if (!target || window.parent === window) return;
    let last = 0;
    const send = () => {
      const height = Math.ceil(target.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      window.parent.postMessage({ type: WIDGET_HEIGHT_MESSAGE, height }, "*");
    };
    const observer = new ResizeObserver(send);
    observer.observe(target);
    send();
    return () => observer.disconnect();
  }, [targetId]);
  return null;
}
