import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

/**
 * PLT-09: si el código corre dentro de una Server Action (fase "action" de la petición) o pintando
 * una página. No basta con mirar las cabeceras: cuando una acción termina, Next pinta en la misma
 * petición la página de destino con las cabeceras de la acción, y esa página no guarda nada.
 *
 * Next no da una función pública para saberlo; la fase es la misma que usa `cookies().set()` para
 * decidir si se pueden cambiar cookies. Si una versión nueva de Next cambia esto, devuelve `null` y
 * quien llama decide por las cabeceras (más estricto: también bloquea esa página de destino).
 */
export function isServerActionPhase(): boolean | null {
  const store = workUnitAsyncStorage.getStore();
  if (store?.type === "request" && typeof store.phase === "string") return store.phase === "action";
  return null;
}
