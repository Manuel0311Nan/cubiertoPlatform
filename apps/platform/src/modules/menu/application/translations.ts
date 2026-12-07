import { getTenantDb, Prisma } from "@cubierto/db";
import { enqueueAiJob, listAiJobs, processAiJob, type AiJobListItem, type ProcessAiJobDeps } from "@/modules/ai/application/jobs";
import { MAX_ENTRIES_PER_CALL, menuTranslateInput, menuTranslateOutput, menuTranslateV1, type MenuTranslateInput } from "@/modules/ai/tasks/menu-translate/v1";
import { LIMITS } from "../domain/menu";
import {
  TRANSLATION_LOCALES,
  chunk,
  effectiveStatus,
  entityKey,
  isTranslationLocale,
  needsTranslation,
  parseEntityKey,
  readFields,
  sourceHash,
  type SourceTexts,
  type TranslatableType,
  type TranslatedFields,
  type TranslationLocale,
  type TranslationStatusKey,
} from "../domain/translation";

/**
 * MENU-07: traducción asistida de la carta. "Traducir con IA" encola la tarea `menu.translate`
 * (AI-05) en trabajos de 40 textos; lo que devuelve se guarda como `DRAFT_AI` y no se publica hasta
 * que el OWNER lo revisa (AI-06). Todo por getTenantDb; los permisos, en las acciones.
 */

const TASK = menuTranslateV1.id;
const alive = { deletedAt: null } as const;
const byPosition = [{ position: "asc" as const }, { createdAt: "asc" as const }];

/** Un trabajo terminado se pasa a `Translation` si acabó hace menos de esto (y no se había pasado ya). */
const SYNC_WINDOW_MS = 3 * 24 * 60 * 60_000;

export interface TranslationRow {
  key: string;
  type: TranslatableType;
  id: string;
  source: SourceTexts;
  hash: string;
  /** Estado que cuenta (STALE si cambió el español); null = sin traducir. */
  status: TranslationStatusKey | null;
  fields: TranslatedFields | null;
}

export interface TranslationGroup {
  menuId: string;
  menuName: string;
  rows: TranslationRow[];
}

/** Cartas, secciones y platos vivos del local, en el orden del editor, con su texto en español. */
async function loadSources(tenantId: string): Promise<{ groups: { menuId: string; menuName: string; rows: Omit<TranslationRow, "status" | "fields">[] }[] }> {
  const db = getTenantDb(tenantId);
  const menus = await db.menu.findMany({ where: alive, orderBy: byPosition, select: { id: true, name: true, description: true } });
  const sections = await db.menuSection.findMany({
    where: { ...alive, menuId: { in: menus.map((m) => m.id) } },
    orderBy: byPosition,
    select: { id: true, menuId: true, name: true, description: true },
  });
  const items = await db.menuItem.findMany({
    where: { ...alive, sectionId: { in: sections.map((s) => s.id) } },
    orderBy: byPosition,
    select: { id: true, sectionId: true, name: true, description: true, priceNote: true, keepName: true },
  });
  const row = (type: TranslatableType, id: string, source: SourceTexts) => ({ key: entityKey(type, id), type, id, source, hash: sourceHash(source) });
  return {
    groups: menus.map((menu) => ({
      menuId: menu.id,
      menuName: menu.name,
      rows: [
        row("Menu", menu.id, { name: menu.name, description: menu.description }),
        ...sections
          .filter((s) => s.menuId === menu.id)
          .flatMap((section) => [
            row("MenuSection", section.id, { name: section.name, description: section.description }),
            ...items
              .filter((i) => i.sectionId === section.id)
              .map((item) => row("MenuItem", item.id, { name: item.name, description: item.description, priceNote: item.priceNote, keepName: item.keepName })),
          ]),
      ],
    })),
  };
}

async function translationsFor(tenantId: string, locale: TranslationLocale) {
  const list = await getTenantDb(tenantId).translation.findMany({
    where: { locale },
    select: { entityType: true, entityId: true, fields: true, status: true, sourceHash: true, updatedAt: true },
  });
  return new Map(list.map((t) => [`${t.entityType}:${t.entityId}`, t]));
}

// ─── Idiomas del local ─────────────────────────────────────────────────────────

/** Idiomas activados por el OWNER (además del español). */
export async function getEnabledLocales(tenantId: string): Promise<TranslationLocale[]> {
  const settings = await getTenantDb(tenantId).menuSettings.findUnique({ where: { tenantId }, select: { enabledLocales: true } });
  return TRANSLATION_LOCALES.filter((locale) => settings?.enabledLocales.includes(locale));
}

export async function setEnabledLocales(tenantId: string, locales: readonly string[]): Promise<TranslationLocale[]> {
  const enabled = TRANSLATION_LOCALES.filter((locale) => locales.includes(locale));
  await getTenantDb(tenantId).menuSettings.upsert({
    where: { tenantId },
    create: { tenantId, enabledLocales: enabled },
    update: { enabledLocales: enabled },
  });
  return enabled;
}

export interface LocaleOverview {
  locale: TranslationLocale;
  enabled: boolean;
  total: number;
  reviewed: number;
  draft: number;
  stale: number;
  missing: number;
}

/** Resumen por idioma para la pestaña "Idiomas": cuántos textos hay revisados, por revisar, desactualizados o sin traducir. */
export async function getTranslationOverview(tenantId: string): Promise<LocaleOverview[]> {
  const [{ groups }, enabled, all] = await Promise.all([
    loadSources(tenantId),
    getEnabledLocales(tenantId),
    getTenantDb(tenantId).translation.findMany({ select: { entityType: true, entityId: true, locale: true, status: true, sourceHash: true } }),
  ]);
  const rows = groups.flatMap((g) => g.rows);
  return TRANSLATION_LOCALES.map((locale) => {
    const byKey = new Map(all.filter((t) => t.locale === locale).map((t) => [`${t.entityType}:${t.entityId}`, t]));
    const counts = { reviewed: 0, draft: 0, stale: 0, missing: 0 };
    for (const row of rows) {
      const status = effectiveStatus(byKey.get(row.key) ?? null, row.hash);
      if (status === "REVIEWED") counts.reviewed += 1;
      else if (status === "DRAFT_AI") counts.draft += 1;
      else if (status === "STALE") counts.stale += 1;
      else counts.missing += 1;
    }
    return { locale, enabled: enabled.includes(locale), total: rows.length, ...counts };
  });
}

/** Vista lado a lado (D12): español a la izquierda, la traducción a la derecha, por carta. */
export async function getTranslationReview(tenantId: string, locale: TranslationLocale): Promise<TranslationGroup[]> {
  const [{ groups }, translations] = await Promise.all([loadSources(tenantId), translationsFor(tenantId, locale)]);
  return groups.map((group) => ({
    ...group,
    rows: group.rows.map((row) => {
      const translation = translations.get(row.key) ?? null;
      return { ...row, status: effectiveStatus(translation, row.hash), fields: translation ? readFields(translation.fields) : null };
    }),
  }));
}

// ─── Traducir con IA ───────────────────────────────────────────────────────────

/** Prefijo de los trabajos de una tanda: `menu.translate:<idioma>:<tanda>:<parte>`. */
const batchPrefix = (locale: TranslationLocale, batch: string) => `${TASK}:${locale}:${batch}:`;

export type StartTranslationResult =
  | { ok: true; batch: string; jobIds: string[]; entries: number }
  | { ok: false; code: "LOCALE_DISABLED" | "NOTHING_TO_TRANSLATE" };

/**
 * Encola la traducción de lo que falta o se ha quedado viejo en `locale` (lo ya traducido y al día
 * no se vuelve a pagar). `batch` viene del formulario: pulsar dos veces el mismo botón no duplica
 * el trabajo (AI-05, `idempotencyKey`).
 */
export async function startTranslation(tenantId: string, locale: TranslationLocale, batch: string, venueName?: string): Promise<StartTranslationResult> {
  if (!(await getEnabledLocales(tenantId)).includes(locale)) return { ok: false, code: "LOCALE_DISABLED" };
  const [{ groups }, translations] = await Promise.all([loadSources(tenantId), translationsFor(tenantId, locale)]);
  const pending = groups.flatMap((g) => g.rows).filter((row) => needsTranslation(translations.get(row.key) ?? null, row.hash));
  if (pending.length === 0) return { ok: false, code: "NOTHING_TO_TRANSLATE" };

  const entries: MenuTranslateInput["entries"] = pending.map((row) => ({
    key: row.key,
    name: row.source.name,
    ...(row.source.description ? { description: row.source.description } : {}),
    ...(row.source.priceNote ? { priceNote: row.source.priceNote } : {}),
    ...(row.source.keepName ? { keepName: true } : {}),
  }));
  const jobIds: string[] = [];
  for (const [index, part] of chunk(entries, MAX_ENTRIES_PER_CALL).entries()) {
    const input: MenuTranslateInput = { targetLocale: locale, ...(venueName ? { venueName: venueName.slice(0, 120) } : {}), entries: part };
    const { jobId } = await enqueueAiJob(tenantId, menuTranslateV1, input, { idempotencyKey: `${batchPrefix(locale, batch)}${index}`, progressTotal: part.length });
    jobIds.push(jobId);
  }
  return { ok: true, batch, jobIds, entries: entries.length };
}

/**
 * Pasa a `Translation` lo que devolvió un trabajo terminado, como borrador `DRAFT_AI`. Idempotente:
 * una traducción tocada después de terminar el trabajo (ya pasada, o revisada por el OWNER) no se pisa.
 */
export async function applyTranslationJob(tenantId: string, job: Pick<AiJobListItem, "status" | "input" | "output" | "finishedAt">): Promise<number> {
  if (job.status !== "DONE" || !job.finishedAt) return 0;
  const input = menuTranslateInput.safeParse(job.input);
  const output = menuTranslateOutput.safeParse(job.output);
  if (!input.success || !output.success) return 0;
  const locale = input.data.targetLocale;
  const sources = new Map(input.data.entries.map((entry) => [entry.key, entry]));
  const db = getTenantDb(tenantId);
  let applied = 0;
  for (const entry of output.data.entries) {
    const source = sources.get(entry.key);
    const parsed = parseEntityKey(entry.key);
    if (!source || !parsed) continue;
    const where = { tenantId_entityType_entityId_locale: { tenantId, entityType: parsed.type, entityId: parsed.id, locale } };
    const existing = await db.translation.findUnique({ where, select: { updatedAt: true } });
    if (existing && existing.updatedAt >= job.finishedAt) continue;
    const fields: TranslatedFields = {
      name: source.keepName ? source.name : entry.name,
      ...(source.description && entry.description ? { description: entry.description } : {}),
      ...(source.priceNote && entry.priceNote ? { priceNote: entry.priceNote } : {}),
    };
    const hash = sourceHash({ name: source.name, description: source.description ?? null, priceNote: source.priceNote ?? null, keepName: source.keepName });
    const data = { fields: fields as unknown as Prisma.InputJsonValue, status: "DRAFT_AI" as const, sourceHash: hash };
    await db.translation.upsert({ where, create: { tenantId, entityType: parsed.type, entityId: parsed.id, locale, ...data }, update: data });
    applied += 1;
  }
  return applied;
}

/**
 * Ejecuta los trabajos de una tanda uno detrás de otro y pasa su resultado (desde `after()`, o
 * desde la pantalla de progreso si alguno quedó pendiente de reintento: el barrido del panel, AI-05).
 */
export async function runTranslationJobs(tenantId: string, jobIds: readonly string[], deps?: ProcessAiJobDeps) {
  for (const jobId of jobIds) {
    await processAiJob(jobId, deps);
  }
  await syncTranslationJobs(tenantId, deps?.now?.() ?? new Date());
}

/** Pasa los trabajos terminados en los últimos días que aún no se habían pasado (p. ej. reintentados por el cron). */
export async function syncTranslationJobs(tenantId: string, now = new Date()): Promise<number> {
  const jobs = await listAiJobs(tenantId, { taskId: TASK, status: "DONE", finishedAfter: new Date(now.getTime() - SYNC_WINDOW_MS) });
  let applied = 0;
  for (const job of jobs) applied += await applyTranslationJob(tenantId, job);
  return applied;
}

export interface TranslationBatch {
  locale: TranslationLocale;
  total: number;
  done: number;
  status: "RUNNING" | "DONE" | "FAILED";
  /** Código del primer fallo (AI_BUDGET_EXCEEDED, AI_DISABLED…). */
  error: string | null;
  /** Trabajos pendientes cuyo reintento ya toca: la pantalla de progreso los relanza. */
  dueJobIds: string[];
}

/** Progreso de una tanda ("Traduciendo 34 de 80 textos"). null si no existe en este local. */
export async function getTranslationBatch(tenantId: string, locale: TranslationLocale, batch: string, now = new Date()): Promise<TranslationBatch | null> {
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(batch)) return null;
  const jobs = await listAiJobs(tenantId, { taskId: TASK, keyPrefix: batchPrefix(locale, batch) });
  if (jobs.length === 0) return null;
  const total = jobs.reduce((sum, job) => sum + (job.progressTotal ?? 0), 0);
  const done = jobs.filter((job) => job.status === "DONE").reduce((sum, job) => sum + (job.progressTotal ?? 0), 0);
  const failed = jobs.find((job) => job.status === "FAILED");
  const running = jobs.some((job) => job.status === "PENDING" || job.status === "RUNNING");
  return {
    locale,
    total,
    done,
    status: running ? "RUNNING" : failed ? "FAILED" : "DONE",
    error: failed?.error ?? null,
    dueJobIds: jobs.filter((job) => job.status === "PENDING" && job.nextAttemptAt <= now).map((job) => job.id),
  };
}

// ─── Revisar (D12) ─────────────────────────────────────────────────────────────

export interface ReviewedEntry {
  key: string;
  name: string;
  description: string;
  priceNote: string;
}

/**
 * Guarda lo que el OWNER ha revisado y lo marca `REVIEWED` sobre el texto en español de ahora: desde
 * ese momento se publica. Un texto con el nombre vacío se salta (sigue saliendo en español). Las
 * claves solo eligen filas de este local. Devuelve cuántas se han guardado.
 */
export async function saveReviewedTranslations(tenantId: string, locale: TranslationLocale, entries: readonly ReviewedEntry[]): Promise<number> {
  const { groups } = await loadSources(tenantId);
  const rows = new Map(groups.flatMap((g) => g.rows).map((row) => [row.key, row]));
  const db = getTenantDb(tenantId);
  let saved = 0;
  await db.$tenantTransaction(async (tx) => {
    for (const entry of entries) {
      const row = rows.get(entry.key);
      if (!row) continue;
      const name = row.source.keepName ? row.source.name : entry.name.trim().slice(0, LIMITS.itemName);
      if (name === "") continue;
      const description = entry.description.trim().slice(0, 1000);
      const priceNote = entry.priceNote.trim().slice(0, LIMITS.priceNote);
      const fields: TranslatedFields = {
        name,
        ...(row.source.description && description ? { description } : {}),
        ...(row.source.priceNote && priceNote ? { priceNote } : {}),
      };
      const data = { fields: fields as unknown as Prisma.InputJsonValue, status: "REVIEWED" as const, sourceHash: row.hash };
      await tx.translation.upsert({
        where: { tenantId_entityType_entityId_locale: { tenantId, entityType: row.type, entityId: row.id, locale } },
        create: { tenantId, entityType: row.type, entityId: row.id, locale, ...data },
        update: data,
      });
      saved += 1;
    }
  });
  return saved;
}

/**
 * MENU-07: al cambiar el texto en español de una carta, sección o plato, sus traducciones pasan a
 * STALE y la carta pública vuelve al español en ese texto hasta revisarlas.
 */
export async function markTranslationsStale(tenantId: string, type: TranslatableType, id: string, source: SourceTexts): Promise<number> {
  const hash = sourceHash(source);
  const updated = await getTenantDb(tenantId).translation.updateMany({
    where: { entityType: type, entityId: id, sourceHash: { not: hash }, status: { not: "STALE" } },
    data: { status: "STALE" },
  });
  return updated.count;
}

// ─── Carta pública ─────────────────────────────────────────────────────────────

export interface PublishedTranslations {
  /** Idiomas activados con algo revisado: los que ofrece el selector. */
  locales: TranslationLocale[];
  /** Por idioma, "MenuItem:<id>" → campos y huella del español al revisarlos. */
  byLocale: Partial<Record<TranslationLocale, Record<string, { fields: TranslatedFields; sourceHash: string }>>>;
}

/** Solo lo revisado de los idiomas activados; lo demás, en español (MENU-07). */
export async function getPublishedTranslations(tenantId: string): Promise<PublishedTranslations> {
  const enabled = await getEnabledLocales(tenantId);
  if (enabled.length === 0) return { locales: [], byLocale: {} };
  const reviewed = await getTenantDb(tenantId).translation.findMany({
    where: { locale: { in: enabled }, status: "REVIEWED" },
    select: { entityType: true, entityId: true, locale: true, fields: true, sourceHash: true },
  });
  const byLocale: PublishedTranslations["byLocale"] = {};
  for (const translation of reviewed) {
    const fields = readFields(translation.fields);
    if (!fields || !isTranslationLocale(translation.locale)) continue;
    (byLocale[translation.locale] ??= {})[`${translation.entityType}:${translation.entityId}`] = { fields, sourceHash: translation.sourceHash };
  }
  return { locales: enabled.filter((locale) => byLocale[locale] !== undefined), byLocale };
}
