/** Caché de la carta pública por local (CLAUDE.md §6.8): se invalida al guardar en el panel. */
export function menuCacheTag(tenantId: string): string {
  return `tenant:${tenantId}:menu`;
}
