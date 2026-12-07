"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { checkImageFile } from "@/modules/media/domain/image";
import { requireOwner, type PanelContext } from "@/modules/tenancy/panel";
import { createZone, deleteZone, removeZonePhoto, renameZone, saveZoneLayout, setZonePhoto } from "./application/floor";
import { FLOOR_PATH, layoutSchema, zoneNameSchema } from "./domain/floor";

/**
 * RES-21 · Ajustes → Plano. Solo OWNER con el módulo de reservas; el local sale de la sesión (§6.2),
 * los ids del formulario solo eligen una zona o una mesa de ese local (getTenantDb no deja ver otras).
 */

const SALA_PATH = "/panel/sala";

async function requireFloorOwner(): Promise<PanelContext> {
  const panel = await requireOwner();
  if (!panel.modules.includes("RESERVATIONS")) redirect("/panel/ajustes");
  return panel;
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "");

function back(zoneId: string | null, flag: string): never {
  revalidatePath(FLOOR_PATH);
  revalidatePath(SALA_PATH);
  const params = new URLSearchParams();
  if (zoneId) params.set("zona", zoneId);
  if (flag) params.set(flag.split("=")[0]!, flag.split("=")[1] ?? "1");
  redirect(`${FLOOR_PATH}?${params.toString()}`);
}

export async function createZoneAction(formData: FormData): Promise<void> {
  const panel = await requireFloorOwner();
  const name = zoneNameSchema.safeParse(text(formData, "name"));
  if (!name.success) back(null, "error=ZONE_NAME");
  const result = await createZone(panel.membership.tenantId, name.data);
  if (!result.ok) back(null, `error=${result.code}`);
  back(result.id, "creada=1");
}

export async function renameZoneAction(formData: FormData): Promise<void> {
  const panel = await requireFloorOwner();
  const id = text(formData, "id");
  const name = zoneNameSchema.safeParse(text(formData, "name"));
  if (!name.success) back(id, "error=ZONE_NAME");
  const result = await renameZone(panel.membership.tenantId, id, name.data);
  back(id, result.ok ? "renombrada=1" : `error=${result.code}`);
}

export async function deleteZoneAction(formData: FormData): Promise<void> {
  const panel = await requireFloorOwner();
  const ok = await deleteZone(panel.membership.tenantId, text(formData, "id"));
  back(null, ok ? "borrada=1" : "error=NOT_FOUND");
}

export async function uploadZonePhotoAction(formData: FormData): Promise<void> {
  const panel = await requireFloorOwner();
  const id = text(formData, "id");
  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) back(id, "error=PHOTO_MISSING");
  const problem = checkImageFile(file);
  if (problem) back(id, `error=${problem}`);
  const result = await setZonePhoto(panel.membership.tenantId, id, new Uint8Array(await file.arrayBuffer()));
  back(id, result.ok ? "foto=1" : `error=${result.code}`);
}

export async function removeZonePhotoAction(formData: FormData): Promise<void> {
  const panel = await requireFloorOwner();
  const id = text(formData, "id");
  const ok = await removeZonePhoto(panel.membership.tenantId, id);
  back(id, ok ? "sinfoto=1" : "error=NOT_FOUND");
}

export type LayoutState = { status: "idle" | "saved"; at: number } | { status: "error"; code: "INVALID" | "NOT_FOUND" | "INVALID_TABLE" | "OUT_OF_CANVAS"; at: number };

/** Guarda la zona entera desde el editor (JSON en un campo oculto). */
export async function saveLayoutAction(_previous: LayoutState, formData: FormData): Promise<LayoutState> {
  const panel = await requireFloorOwner();
  let raw: unknown;
  try {
    raw = JSON.parse(text(formData, "layout"));
  } catch {
    return { status: "error", code: "INVALID", at: Date.now() };
  }
  const layout = layoutSchema.safeParse(raw);
  if (!layout.success) return { status: "error", code: "INVALID", at: Date.now() };
  const result = await saveZoneLayout(panel.membership.tenantId, text(formData, "zoneId"), layout.data);
  if (!result.ok) return { status: "error", code: result.code, at: Date.now() };
  revalidatePath(FLOOR_PATH);
  revalidatePath(SALA_PATH);
  return { status: "saved", at: Date.now() };
}
