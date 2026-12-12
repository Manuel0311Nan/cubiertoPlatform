import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { floorSettings as t } from "@/i18n/es-plano";
import { mediaEnabled } from "@/modules/media/application/images";
import { requireOwner } from "@/modules/tenancy/panel";
import { getFloorPlan } from "@/modules/venue/application/floor";
import { FLOOR_PATH, MAX_ZONE_NAME } from "@/modules/venue/domain/floor";
import { createZoneAction, deleteZoneAction, removeZonePhotoAction, renameZoneAction } from "@/modules/venue/floor-actions";
import { FloorEditor, type EditorTable } from "@/modules/venue/ui/floor-editor";
import { ZonePhotoForm } from "@/modules/venue/ui/zone-photo-form";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";

export const metadata: Metadata = { title: t.metaTitle };

type Params = { zona?: string; borrar?: string; error?: string } & Partial<Record<keyof typeof t.notices, string>>;

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="rounded-xl border-2 border-bottle bg-bottle/10 p-3 text-sm leading-snug">
      {children}
    </p>
  );
}

function ZoneNameForm({ action, id, defaultValue, submit }: { action: (formData: FormData) => Promise<void>; id?: string; defaultValue: string; submit: string }) {
  const fieldId = `zone-name-${id ?? "new"}`;
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      {id ? <input type="hidden" name="id" value={id} /> : null}
      <div className="flex flex-col gap-1">
        <label htmlFor={fieldId} className="text-sm font-[650]">
          {t.zoneName}
        </label>
        <input
          id={fieldId}
          name="name"
          type="text"
          required
          maxLength={MAX_ZONE_NAME}
          defaultValue={defaultValue}
          autoComplete="off"
          aria-describedby={`${fieldId}-hint`}
          className="input w-[14rem]"
        />
        <p id={`${fieldId}-hint`} className="text-[0.8125rem] text-mute">
          {t.zoneNameHint}
        </p>
      </div>
      <SubmitButton className="btn min-h-11 px-3.5" pendingLabel={t.saving}>
        {submit}
      </SubmitButton>
    </form>
  );
}

/** RES-21 · Ajustes → Plano: zonas, foto de cada zona y mesas colocadas encima. Solo OWNER con reservas. */
export default async function FloorSettingsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const panel = await requireOwner();
  if (!panel.modules.includes("RESERVATIONS")) notFound();
  const params = await searchParams;
  const plan = await getFloorPlan(panel.membership.tenantId);
  const zone = plan.zones.find((z) => z.id === params.zona) ?? plan.zones[0];
  const confirmDelete = params.borrar && zone && params.borrar === zone.id;
  const photos = mediaEnabled();
  const notice = (Object.keys(t.notices) as (keyof typeof t.notices)[]).find((key) => params[key]);
  const error = params.error && params.error in t.errors ? t.errors[params.error as keyof typeof t.errors] : null;
  const zoneNames = new Map(plan.zones.map((z) => [z.id, z.name]));

  const editorTables: EditorTable[] = plan.tables.map((table) => ({
    id: table.id,
    label: table.label,
    floorLabel: table.floorLabel,
    maxSeats: table.maxSeats,
    floorZoneId: table.floorZoneId,
    floorZoneName: table.floorZoneId ? (zoneNames.get(table.floorZoneId) ?? null) : null,
    placement:
      table.x !== null && table.y !== null
        ? { x: table.x, y: table.y, width: table.width, height: table.height, rotation: table.rotation, shape: table.shape }
        : null,
  }));

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-[62ch] text-mute">{t.intro}</p>
      {notice ? <Notice>{t.notices[notice]}</Notice> : null}
      {error ? <Alert>{error}</Alert> : null}

      {!zone ? (
        <section aria-labelledby="first-zone" className="flex max-w-[40rem] flex-col gap-3 rounded-2xl border border-line bg-white p-4 md:p-5">
          <h2 id="first-zone" className="text-[1.25rem] font-[750] tracking-[-0.02em]">
            {t.firstZoneTitle}
          </h2>
          <p>{t.firstZoneBody}</p>
          <ZoneNameForm action={createZoneAction} defaultValue={t.firstZoneDefault} submit={t.createZone} />
        </section>
      ) : (
        <>
          <nav aria-label={t.zonesLabel} className="flex flex-wrap items-center gap-2">
            {plan.zones.map((z) => (
              <Link
                key={z.id}
                href={`${FLOOR_PATH}?zona=${z.id}`}
                aria-current={z.id === zone.id ? "page" : undefined}
                className="btn min-h-11 px-3.5 aria-[current=page]:border-bottle aria-[current=page]:bg-bottle aria-[current=page]:text-bottle-ink"
              >
                {z.name}
              </Link>
            ))}
            <details className="[&[open]]:w-full">
              <summary className="link cursor-pointer px-2 py-2.5">{t.newZone}</summary>
              <div className="mt-2 rounded-2xl border border-line bg-white p-4">
                <ZoneNameForm action={createZoneAction} defaultValue="" submit={t.createZone} />
              </div>
            </details>
          </nav>

          <section aria-labelledby="zone-photo" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-4 md:p-5">
            <h2 id="zone-photo" className="text-[1.25rem] font-[750] tracking-[-0.02em]">
              {t.photoTitle}: {zone.name}
            </h2>
            {photos ? (
              <>
                <p className="max-w-[62ch] text-sm text-mute">{t.photoBody}</p>
                {zone.photo ? null : <p className="text-sm">{t.photoNone}</p>}
                <div className="flex flex-wrap items-end gap-3">
                  <ZonePhotoForm key={zone.id} zoneId={zone.id} hasPhoto={Boolean(zone.photo)} />
                  {zone.photo ? (
                    <form action={removeZonePhotoAction}>
                      <input type="hidden" name="id" value={zone.id} />
                      <SubmitButton className="btn min-h-11 px-3.5" pendingLabel={t.saving}>
                        {t.photoRemove}
                      </SubmitButton>
                    </form>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="text-sm">{t.photoOff}</p>
            )}
          </section>

          <noscript>
            <p className="rounded-xl border-2 border-saffron bg-saffron/20 p-3 text-sm font-[650]">{t.noScript}</p>
          </noscript>
          <FloorEditor
            key={`${zone.id}:${zone.photo?.url ?? ""}`}
            zone={{ id: zone.id, name: zone.name, canvas: zone.canvas, photoUrl: zone.photo?.url ?? null }}
            tables={editorTables}
          />

          <details open={Boolean(confirmDelete)} className="max-w-[40rem]">
            <summary className="link cursor-pointer text-sm">{t.manageZone}</summary>
            <div className="mt-3 flex flex-col gap-4 rounded-2xl border border-line bg-white p-4">
              <ZoneNameForm key={zone.id} action={renameZoneAction} id={zone.id} defaultValue={zone.name} submit={t.rename} />
              {confirmDelete ? (
                <div className="flex flex-col gap-3 rounded-xl border-2 border-tomato p-3">
                  <p>{t.deleteConfirm(zone.name)}</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <form action={deleteZoneAction}>
                      <input type="hidden" name="id" value={zone.id} />
                      <SubmitButton className="btn min-h-11 px-3.5" pendingLabel={t.saving}>
                        {t.deleteYes}
                      </SubmitButton>
                    </form>
                    <Link href={`${FLOOR_PATH}?zona=${zone.id}`} className="link px-2 py-2.5">
                      {t.cancel}
                    </Link>
                  </div>
                </div>
              ) : (
                <Link href={`${FLOOR_PATH}?zona=${zone.id}&borrar=${zone.id}`} className="btn min-h-11 self-start px-3.5">
                  {t.deleteZone}
                </Link>
              )}
            </div>
          </details>
        </>
      )}
    </div>
  );
}
