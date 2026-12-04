/**
 * Origen de `app.<PLATFORM_DOMAIN>` para los enlaces de los emails de reservas (cancelar, baja,
 * panel). Es BETTER_AUTH_URL, como en el resto de la plataforma; cada contexto tiene su copia para
 * no importar el `infra/` de otro (CLAUDE.md §6.9).
 */
export function appBaseUrl(): string {
  return process.env.BETTER_AUTH_URL ?? "http://app.localhost:3000";
}
