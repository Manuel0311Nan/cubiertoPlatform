/**
 * Origen de `app.<PLATFORM_DOMAIN>`: `https://app.cubierto.site` en producción. Es el de
 * BETTER_AUTH_URL, la misma variable que usan los enlaces de los emails y `metadataBase`.
 */
export function appBaseUrl(): string {
  return process.env.BETTER_AUTH_URL ?? "http://app.localhost:3000";
}
