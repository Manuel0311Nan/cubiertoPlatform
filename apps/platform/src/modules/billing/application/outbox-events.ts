import type { Prisma, TenantTransaction } from "@cubierto/db";

/** Escribe un evento de cobros en el outbox, en la misma transacción que el cambio (CLAUDE.md §6.5). */
export async function addOutbox(tx: TenantTransaction, type: string, payload: object): Promise<string> {
  const event = await tx.outboxEvent.create({ data: { type, payload: payload as Prisma.InputJsonValue }, select: { id: true } });
  return event.id;
}
