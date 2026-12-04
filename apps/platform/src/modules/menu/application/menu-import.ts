import type { AiConfig, AiErrorCode, MockCall } from "@cubierto/ai";
import { getTenantDb, Prisma } from "@cubierto/db";
import { runAiTask } from "@/modules/ai/application/run-ai-task";
import { menuImportV1, type MenuImportInput } from "@/modules/ai/tasks/menu-import/v1";
import { reportProblem } from "@/observability/report";
import {
  IMPORT_LIMITS,
  countItems,
  countPdfPages,
  effectiveImportStatus,
  mergeImportedParts,
  planParts,
  type ImportMediaType,
  type ImportNames,
  type ImportPart,
  type ImportedMenu,
  type ReadPart,
} from "../domain/menu-import";

/**
 * MENU-11: crear la carta desde fotos o un PDF.
 *
 * `startMenuImport` comprueba el límite del día y guarda una fila `MenuImport` (sin archivos).
 * `runMenuImport` lee las partes con la IA, las junta y crea las cartas sin publicar, con cada
 * plato marcado para revisar. Se llama desde `after()` con los archivos aún en memoria: si la
 * función muere, la importación caduca a los 10 minutos y el dueño vuelve a subir.
 */

export interface ImportFile {
  data: Uint8Array;
  mediaType: ImportMediaType;
}

export type ImportFailure = AiErrorCode | "NOTHING_FOUND" | "UNEXPECTED";

export type StartResult =
  | { ok: true; importId: string; parts: ImportPart[] }
  | { ok: false; code: "DAILY_LIMIT" | "TOO_MANY_PAGES" };

const DAY_MS = 24 * 60 * 60 * 1000;
const alive = { deletedAt: null } as const;

export async function startMenuImport(tenantId: string, userId: string | null, files: readonly ImportFile[], now = new Date()): Promise<StartResult> {
  const db = getTenantDb(tenantId);
  const recent = await db.menuImport.count({ where: { createdAt: { gt: new Date(now.getTime() - DAY_MS) } } });
  if (recent >= IMPORT_LIMITS.perDay) return { ok: false, code: "DAILY_LIMIT" };

  const pdf = files[0]?.mediaType === "application/pdf" ? files[0] : null;
  const pdfPages = pdf ? countPdfPages(pdf.data) : null;
  if (pdfPages !== null && pdfPages > IMPORT_LIMITS.pdfPages) return { ok: false, code: "TOO_MANY_PAGES" };
  const parts = planParts(files.length, pdfPages);

  const row = await db.menuImport.create({
    data: { tenantId, partsTotal: parts.length, createdById: userId, createdAt: now },
    select: { id: true },
  });
  return { ok: true, importId: row.id, parts };
}

export interface RunImportDeps {
  names: ImportNames;
  now?: () => Date;
  config?: AiConfig;
  mock?: (call: MockCall<MenuImportInput>) => string | Promise<string>;
}

/** Ejecuta `work` sobre cada elemento, como mucho `limit` a la vez, y devuelve los resultados en orden. */
async function inPool<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function fail(tenantId: string, importId: string, code: ImportFailure, now: Date) {
  await getTenantDb(tenantId).menuImport.updateMany({ where: { id: importId, status: "RUNNING" }, data: { status: "FAILED", error: code, finishedAt: now } });
}

/** Crea las cartas leídas al final de la lista, sin publicar y con todos los platos por revisar. */
async function createImportedMenus(tenantId: string, menus: readonly ImportedMenu[]): Promise<string[]> {
  const db = getTenantDb(tenantId);
  const venue = await db.venue.findFirstOrThrow({ orderBy: { createdAt: "asc" }, select: { id: true } });
  return db.$tenantTransaction(async (tx) => {
    const last = await tx.menu.aggregate({ where: alive, _max: { position: true } });
    let position = (last._max.position ?? -1) + 1;
    const ids: string[] = [];
    for (const menu of menus) {
      const created = await tx.menu.create({
        data: {
          tenantId,
          venueId: venue.id,
          position: position++,
          name: menu.name,
          type: menu.type,
          setPriceCents: menu.type === "SET_MENU" ? menu.setPriceCents : null,
          isPublished: false,
        },
        select: { id: true },
      });
      ids.push(created.id);
      for (const [sectionIndex, section] of menu.sections.entries()) {
        const newSection = await tx.menuSection.create({
          data: { tenantId, menuId: created.id, name: section.name, description: section.description, position: sectionIndex },
          select: { id: true },
        });
        await tx.menuItem.createMany({
          data: section.items.map((item, itemIndex) => ({
            tenantId,
            sectionId: newSection.id,
            position: itemIndex,
            name: item.name,
            description: item.description,
            prices: item.prices as unknown as Prisma.InputJsonValue,
            priceNote: item.priceNote,
            tags: item.tags,
            // CLAUDE.md §11: la IA no marca alérgenos; solo los sugiere y el dueño los revisa.
            allergens: [],
            mayContain: [],
            suggestedAllergens: item.suggestedAllergens,
            needsReview: true,
          })),
        });
      }
    }
    return ids;
  });
}

export async function runMenuImport(
  tenantId: string,
  importId: string,
  files: readonly ImportFile[],
  parts: readonly ImportPart[],
  deps: RunImportDeps,
): Promise<"DONE" | "FAILED"> {
  const now = deps.now ?? (() => new Date());
  const db = getTenantDb(tenantId);
  try {
    const results = await inPool(parts, IMPORT_LIMITS.concurrency, async (part, index) => {
      const file = files[part.fileIndex]!;
      const result = await runAiTask(
        tenantId,
        menuImportV1,
        { file: { data: file.data, mediaType: file.mediaType }, pages: part.pages, part: index + 1, partsTotal: parts.length },
        { config: deps.config, mock: deps.mock, now },
      );
      await db.menuImport.updateMany({ where: { id: importId }, data: { partsDone: { increment: 1 } } });
      return result;
    });

    // Si una parte falla, faltarían platos sin que nadie lo note: se avisa y se vuelve a subir.
    const failed = results.find((result) => !result.ok);
    if (failed && !failed.ok) {
      await fail(tenantId, importId, failed.code, now());
      return "FAILED";
    }
    const read = results.flatMap((result) => (result.ok ? [result.data as ReadPart] : []));
    const menus = mergeImportedParts(read, deps.names);
    if (menus.length === 0) {
      await fail(tenantId, importId, "NOTHING_FOUND", now());
      return "FAILED";
    }
    const menuIds = await createImportedMenus(tenantId, menus);
    await db.menuImport.updateMany({
      where: { id: importId },
      data: { status: "DONE", menuIds, itemCount: countItems(menus), finishedAt: now(), partsDone: parts.length },
    });
    return "DONE";
  } catch (error) {
    reportProblem(`MENU-11: la importación de la carta ha fallado (${error instanceof Error ? error.name : "error"})`, {
      tenantId,
      tags: { menuImport: "UNEXPECTED" },
    });
    await fail(tenantId, importId, "UNEXPECTED", now()).catch(() => undefined);
    return "FAILED";
  }
}

export interface MenuImportView {
  id: string;
  status: "RUNNING" | "DONE" | "FAILED";
  partsTotal: number;
  partsDone: number;
  menuIds: string[];
  itemCount: number;
  error: string | null;
}

/** Estado para el panel; null si no es de este local. Una importación colgada sale como fallida. */
export async function getMenuImport(tenantId: string, importId: string, now = new Date()): Promise<MenuImportView | null> {
  const row = await getTenantDb(tenantId).menuImport.findFirst({
    where: { id: importId },
    select: { id: true, status: true, partsTotal: true, partsDone: true, menuIds: true, itemCount: true, error: true, createdAt: true },
  });
  if (!row) return null;
  const status = effectiveImportStatus(row.status, row.createdAt, now);
  return {
    id: row.id,
    status,
    partsTotal: row.partsTotal,
    partsDone: row.partsDone,
    menuIds: row.menuIds,
    itemCount: row.itemCount,
    error: status === "FAILED" && row.status === "RUNNING" ? "TIMEOUT" : row.error,
  };
}
