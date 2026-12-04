"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { after } from "next/server";
import { notFound, redirect } from "next/navigation";
import { es } from "@/i18n/es";
import { requireModule } from "@/modules/tenancy/panel";
import {
  createItem,
  createMenu,
  createSection,
  deleteItem,
  deleteMenu,
  deleteSection,
  duplicateMenu,
  getItem,
  getMenuEditor,
  getSectionContext,
  moveItem,
  moveMenu,
  moveSection,
  setItemAvailable,
  setMenuPublished,
  updateItem,
  updateMenu,
  updateSection,
  type Direction,
} from "./application/editor";
import { runMenuImport, startMenuImport, type ImportFile } from "./application/menu-import";
import { restockAll } from "./application/service";
import { menuCacheTag } from "./domain/cache";
import { itemPricesChanged } from "./domain/paper-menu";
import { checkUpload, importPath, type ImportMediaType, type UploadError } from "./domain/menu-import";
import {
  LIMITS,
  MENU_PATH,
  SERVICE_PATH,
  menuPath,
  parseItemForm,
  parseMenuForm,
  sectionInputSchema,
  type ItemFormErrors,
  type ItemFormValues,
  type MenuFormErrors,
  type MenuFormValues,
} from "./domain/menu";

/**
 * MENU-02, MENU-03, MENU-06: acciones del editor de la carta. Hace falta el módulo MENU
 * (CLAUDE.md §6.4) y ser OWNER; el personal solo marca agotados (00-plataforma §3, MENU-04, al final).
 * El local sale siempre de la sesión; los ids del formulario solo eligen filas de ese local.
 */

async function requireMenuEditorPanel() {
  const panel = await requireModule("MENU");
  if (panel.membership.role !== "OWNER") notFound();
  return panel;
}

async function requireMenuEditor() {
  return (await requireMenuEditorPanel()).membership.tenantId;
}

/** Carta pública (MENU-03: se ve en < 60 s) y páginas del editor. */
function refresh(tenantId: string, menuId?: string) {
  revalidateTag(menuCacheTag(tenantId));
  revalidatePath(MENU_PATH, "layout");
  if (menuId) revalidatePath(menuPath(menuId));
}

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "");
const direction = (formData: FormData): Direction => (formData.get("direction") === "up" ? "up" : "down");

// ─── Cartas ────────────────────────────────────────────────────────────────────

export type MenuFormState = { status: "idle"; values: MenuFormValues } | { status: "invalid"; values: MenuFormValues; errors: MenuFormErrors };

function menuValues(formData: FormData): MenuFormValues {
  return {
    name: text(formData, "name"),
    description: text(formData, "description"),
    type: text(formData, "type"),
    setPrice: text(formData, "setPrice"),
    schedule: text(formData, "schedule"),
    windows: Array.from({ length: LIMITS.availabilityWindows }, (_, i) => ({
      days: formData.getAll(`w${i}_days`).map(String),
      from: text(formData, `w${i}_from`),
      to: text(formData, `w${i}_to`),
    })),
  };
}

/** Crea una carta o, con `id`, guarda sus ajustes. */
export async function saveMenuAction(_previous: MenuFormState, formData: FormData): Promise<MenuFormState> {
  const tenantId = await requireMenuEditor();
  const values = menuValues(formData);
  const parsed = parseMenuForm(values);
  if (!parsed.ok) return { status: "invalid", values, errors: parsed.errors };

  const id = text(formData, "id");
  if (id) {
    const before = await getMenuEditor(tenantId, id);
    const ok = before ? await updateMenu(tenantId, id, parsed.data) : false;
    refresh(tenantId, id);
    // MENU-10: con otro precio de menú, la carta en papel se queda vieja.
    const prices = before && before.setPriceCents !== parsed.data.setPriceCents ? "&precios=1" : "";
    redirect(ok ? `${menuPath(id)}?aviso=menuSaved${prices}` : `${MENU_PATH}?error=notFound`);
  }
  const newId = await createMenu(tenantId, parsed.data);
  refresh(tenantId, newId);
  redirect(`${menuPath(newId)}?aviso=menuCreated`);
}

export async function setMenuPublishedAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  const id = text(formData, "id");
  const publish = formData.get("published") === "true";
  const result = await setMenuPublished(tenantId, id, publish);
  refresh(tenantId, id);
  if (!result.ok && result.code === "NEEDS_REVIEW") redirect(`${menuPath(id)}?error=needsReview&n=${result.count}`);
  redirect(result.ok ? `${menuPath(id)}?aviso=${publish ? "published" : "unpublished"}` : `${MENU_PATH}?error=notFound`);
}

export async function duplicateMenuAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  const copyId = await duplicateMenu(tenantId, text(formData, "id"), es.menu.editor.copySuffix);
  refresh(tenantId);
  redirect(copyId ? `${menuPath(copyId)}?aviso=duplicated` : `${MENU_PATH}?error=notFound`);
}

export async function moveMenuAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  const id = text(formData, "id");
  await moveMenu(tenantId, id, direction(formData));
  refresh(tenantId, id);
}

export async function deleteMenuAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  const ok = await deleteMenu(tenantId, text(formData, "id"));
  refresh(tenantId);
  redirect(`${MENU_PATH}?${ok ? "aviso=menuDeleted" : "error=notFound"}`);
}

// ─── Secciones ─────────────────────────────────────────────────────────────────

export type SectionFormValues = { name: string; description: string };
export type SectionFormState = { status: "idle"; values: SectionFormValues } | { status: "invalid"; values: SectionFormValues; fields: ("name" | "description")[] };

/** Crea una sección en la carta `menuId` o, con `id`, la edita. */
export async function saveSectionAction(_previous: SectionFormState, formData: FormData): Promise<SectionFormState> {
  const tenantId = await requireMenuEditor();
  const values = { name: text(formData, "name"), description: text(formData, "description") };
  const parsed = sectionInputSchema.safeParse(values);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path[0]))].filter((f): f is "name" | "description" => f === "name" || f === "description");
    return { status: "invalid", values, fields };
  }
  const menuId = text(formData, "menuId");
  const id = text(formData, "id");
  const ok = id ? await updateSection(tenantId, id, parsed.data) : (await createSection(tenantId, menuId, parsed.data)) !== null;
  refresh(tenantId, menuId);
  redirect(ok ? `${menuPath(menuId)}?aviso=sectionSaved` : `${MENU_PATH}?error=notFound`);
}

export async function moveSectionAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  await moveSection(tenantId, text(formData, "id"), direction(formData));
  refresh(tenantId, text(formData, "menuId"));
}

export async function deleteSectionAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  const menuId = text(formData, "menuId");
  const ok = await deleteSection(tenantId, text(formData, "id"));
  refresh(tenantId, menuId);
  redirect(ok ? `${menuPath(menuId)}?aviso=sectionDeleted` : `${MENU_PATH}?error=notFound`);
}

// ─── Platos ────────────────────────────────────────────────────────────────────

export type ItemFormState = { status: "idle"; values: ItemFormValues } | { status: "invalid"; values: ItemFormValues; errors: ItemFormErrors };

function itemValues(formData: FormData): ItemFormValues {
  const labels = formData.getAll("priceLabel").map(String);
  const prices = formData.getAll("priceValue").map(String);
  return {
    name: text(formData, "name"),
    description: text(formData, "description"),
    prices: prices.map((price, i) => ({ label: labels[i] ?? "", price })),
    priceNote: text(formData, "priceNote"),
    allergens: formData.getAll("allergens").map(String),
    mayContain: formData.getAll("mayContain").map(String),
    tags: formData.getAll("tags").map(String),
    soldOut: formData.get("soldOut") === "on",
    noAllergensConfirmed: formData.get("noAllergens") === "on",
  };
}

/** Crea un plato en la sección `sectionId` o, con `id`, lo edita (MENU-03, MENU-05). */
export async function saveItemAction(_previous: ItemFormState, formData: FormData): Promise<ItemFormState> {
  const tenantId = await requireMenuEditor();
  const values = itemValues(formData);
  const id = text(formData, "id");
  const existing = id ? await getItem(tenantId, id) : null;
  const context = id ? existing : await getSectionContext(tenantId, text(formData, "sectionId"));
  if (!context) redirect(`${MENU_PATH}?error=notFound`);
  const menuId = context.menuId;

  const parsed = parseItemForm(values, context.menuType);
  if (!parsed.ok) return { status: "invalid", values, errors: parsed.errors };

  const savedId = id ? ((await updateItem(tenantId, id, parsed.data)) ? id : null) : await createItem(tenantId, text(formData, "sectionId"), parsed.data);
  refresh(tenantId, menuId);
  // MENU-10: "Has cambiado precios: imprime la carta en papel actualizada".
  const prices = existing && itemPricesChanged(existing, parsed.data) ? "&precios=1" : "";
  redirect(savedId ? `${menuPath(menuId)}?aviso=itemSaved${prices}#plato-${savedId}` : `${MENU_PATH}?error=notFound`);
}

export async function moveItemAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  await moveItem(tenantId, text(formData, "id"), direction(formData));
  refresh(tenantId, text(formData, "menuId"));
}

export async function deleteItemAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  const menuId = text(formData, "menuId");
  const ok = await deleteItem(tenantId, text(formData, "id"));
  refresh(tenantId, menuId);
  redirect(ok ? `${menuPath(menuId)}?aviso=itemDeleted` : `${MENU_PATH}?error=notFound`);
}

/** MENU-04 desde el editor: agotado / disponible con un toque. */
export async function setItemAvailableAction(formData: FormData) {
  const tenantId = await requireMenuEditor();
  await setItemAvailable(tenantId, text(formData, "id"), formData.get("available") === "true");
  refresh(tenantId, text(formData, "menuId"));
}

// ─── Servicio (MENU-04) ────────────────────────────────────────────────────────

/** Agotados en servicio: OWNER y STAFF con el módulo MENU (00-plataforma §3). */
async function requireMenuService() {
  const panel = await requireModule("MENU");
  return panel.membership.tenantId;
}

/** MENU-04: un toque y se guarda. `available` llega como la casilla: "true" si está marcada. */
export async function setServiceAvailableAction(formData: FormData) {
  const tenantId = await requireMenuService();
  await setItemAvailable(tenantId, text(formData, "id"), formData.get("available") === "true");
  refresh(tenantId);
}

/** MENU-04: "Reponer todo" al terminar el servicio. */
export async function restockAllAction() {
  const tenantId = await requireMenuService();
  const count = await restockAll(tenantId);
  refresh(tenantId);
  redirect(`${SERVICE_PATH}?aviso=restocked&n=${count}`);
}

// ─── Crear desde foto o PDF (MENU-11) ──────────────────────────────────────────

export type ImportFormState = { status: "idle" } | { status: "error"; code: UploadError | "DAILY_LIMIT" | "TOO_MANY_PAGES" };

/**
 * Recibe las fotos o el PDF, comprueba el límite del día y lanza la lectura después de responder
 * (`after()`), con los archivos en memoria: nunca se guardan (MENU-11). Lleva a la pantalla de progreso.
 */
export async function startMenuImportAction(_previous: ImportFormState, formData: FormData): Promise<ImportFormState> {
  const panel = await requireMenuEditorPanel();
  const tenantId = panel.membership.tenantId;
  const uploads = formData.getAll("files").filter((value): value is File => value instanceof File);
  const problem = checkUpload(uploads.map((file) => ({ name: file.name, type: file.type, size: file.size })));
  if (problem) return { status: "error", code: problem };

  const files: ImportFile[] = await Promise.all(
    uploads
      .filter((file) => file.size > 0)
      .map(async (file) => ({ data: new Uint8Array(await file.arrayBuffer()), mediaType: file.type as ImportMediaType })),
  );
  const started = await startMenuImport(tenantId, panel.user.id, files);
  if (!started.ok) return { status: "error", code: started.code };

  const names = { menu: es.menu.types.A_LA_CARTE.name, section: es.menu.import.defaultSection };
  after(async () => {
    const status = await runMenuImport(tenantId, started.importId, files, started.parts, { names });
    if (status === "DONE") revalidatePath(MENU_PATH, "layout");
  });
  redirect(importPath(started.importId));
}
