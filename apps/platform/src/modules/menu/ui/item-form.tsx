"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type ChangeEvent } from "react";
import { ACCEPTED_IMAGE_TYPES } from "@/modules/media/domain/image";
import { shrinkImage } from "@/modules/media/ui/shrink-image";
import { es } from "@/i18n/es";
import { Alert, ErrorIcon } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { saveItemAction, type ItemFormState } from "../actions";
import { ALLERGENS, MENU_TAGS, type AllergenKey } from "../domain/allergens";
import { LIMITS, type ItemFormValues, type MenuTypeKey } from "../domain/menu";
import { MAX_PRICES } from "../domain/price";

const t = es.menu.itemForm;

function GroupError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm leading-snug text-tomato-ink">
      <ErrorIcon />
      <span>{children}</span>
    </p>
  );
}

/**
 * MENU-03 y MENU-05 (vista D11, ficha del plato): nombre, precios (hasta 4 con etiqueta),
 * descripción, alérgenos, trazas, etiquetas y agotado. Sin JavaScript se envía igual con un precio.
 */
export function ItemForm({
  menuId,
  menuType,
  sectionId,
  sectionName,
  itemId,
  initial,
  needsReview = false,
  suggestedAllergens = [],
  photoUrl = null,
  photosEnabled = true,
}: {
  menuId: string;
  menuType: MenuTypeKey;
  sectionId: string | null;
  sectionName: string;
  itemId: string | null;
  initial: ItemFormValues;
  /** MENU-11: plato importado sin revisar. */
  needsReview?: boolean;
  /** MENU-11: sugerencias de la IA; solo se marcan si el dueño pulsa "Marcar estos". */
  suggestedAllergens?: readonly AllergenKey[];
  /** MENU-03: la foto actual (versión de 480 px). */
  photoUrl?: string | null;
  /** MENU-03: sin almacén de fotos (preview sin claves) el campo no se enseña. */
  photosEnabled?: boolean;
}) {
  const [state, formAction] = useActionState<ItemFormState, FormData>(saveItemAction, { status: "idle", values: initial });
  const v = state.values;
  const errors = state.status === "invalid" ? state.errors : {};
  const formRef = useRef<HTMLFormElement>(null);
  const currentPhoto = state.status === "invalid" && state.photoUrl !== undefined ? state.photoUrl : photoUrl;
  const [preparingPhoto, setPreparingPhoto] = useState(false);

  /** La foto se reduce en el móvil antes de subirla (MENU-03); sin JavaScript se sube tal cual. */
  async function onPhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setPreparingPhoto(true);
    try {
      const shrunk = await shrinkImage(file, 1600);
      if (shrunk !== file && input.files?.[0] === file) {
        const transfer = new DataTransfer();
        transfer.items.add(shrunk);
        input.files = transfer.files;
      }
    } finally {
      setPreparingPhoto(false);
    }
  }

  // Estado de la parte dinámica: filas de precio y si hay algún alérgeno marcado (MENU-05).
  const [prices, setPrices] = useState(() => v.prices.map((p, i) => ({ ...p, key: i })));
  const [hasAllergens, setHasAllergens] = useState(v.allergens.length > 0);
  const nextKey = useRef(prices.length);
  // "Marcar estos" solo funciona con JavaScript: sin él, la sugerencia se lee y se marca a mano.
  const [canApply, setCanApply] = useState(false);
  useEffect(() => setCanApply(true), []);

  function applySuggested() {
    const form = formRef.current;
    if (!form) return;
    for (const allergen of suggestedAllergens) {
      const box = form.querySelector<HTMLInputElement>(`input[name="allergens"][value="${allergen}"]`);
      if (box) box.checked = true;
    }
    setHasAllergens(suggestedAllergens.length > 0 || Boolean(form.querySelector('input[name="allergens"]:checked')));
  }

  useEffect(() => {
    if (state.status !== "invalid") return;
    setPrices(state.values.prices.length > 0 ? state.values.prices.map((p, i) => ({ ...p, key: nextKey.current + i })) : [{ label: "", price: "", key: nextKey.current }]);
    nextKey.current += Math.max(1, state.values.prices.length);
    setHasAllergens(state.values.allergens.length > 0);
    // Foco en el primer campo o grupo con error, para que el lector de pantalla lo lea.
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }, [state]);

  const multiple = prices.length > 1;
  const titleId = "item-form-title";
  const priceError = errors.prices === "REQUIRED" ? t.pricesRequired : null;
  const rowError = (index: number) => {
    const code = errors.priceRows?.[index];
    if (code === "PRICE_INVALID") return t.priceInvalid;
    if (code === "LABEL_REQUIRED") return t.labelRequired;
    if (code === "LABEL_TOO_LONG") return t.labelTooLong;
    return null;
  };

  return (
    <form ref={formRef} action={formAction} aria-labelledby={titleId} className="flex flex-col gap-5" noValidate={false}>
      <h2 id={titleId} className="text-[1.375rem] leading-tight font-[750] tracking-[-0.02em]">
        {itemId ? t.editTitle : t.newTitle(sectionName)}
      </h2>
      {itemId ? <input type="hidden" name="id" value={itemId} /> : <input type="hidden" name="sectionId" value={sectionId ?? ""} />}
      {state.status === "invalid" ? <Alert>{es.settings.formError}</Alert> : null}
      {needsReview ? (
        <p className="rounded-xl border-2 border-saffron bg-[#fdf6e3] p-3 text-sm leading-snug">{t.reviewHint}</p>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="item-name" className="text-sm font-[650]">
          {t.name}
          <span aria-hidden="true"> *</span>
        </label>
        <input
          id="item-name"
          name="name"
          type="text"
          required
          maxLength={LIMITS.itemName}
          defaultValue={v.name}
          autoComplete="off"
          aria-invalid={errors.name ? "true" : "false"}
          aria-describedby={errors.name ? "item-name-error" : undefined}
          className="input"
        />
        {errors.name ? <GroupError id="item-name-error">{t.nameError}</GroupError> : null}
      </div>

      <input type="hidden" name="imageKey" value={v.imageKey} />
      {photosEnabled ? (
        <fieldset className="flex flex-col gap-2" aria-describedby="item-photo-hint" aria-invalid={errors.photo ? "true" : "false"} tabIndex={errors.photo ? -1 : undefined}>
          <legend className="mb-1 text-sm font-[650]">{t.photo}</legend>
          {currentPhoto ? (
            <div className="flex flex-wrap items-end gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- las fotos ya salen reducidas de R2 (media); next/image las volvería a procesar y a cobrar */}
              <img src={currentPhoto} alt={t.photoAlt} width={160} height={120} className="h-[120px] w-[160px] rounded-xl object-cover" />
              <label className="check min-h-11">
                <input type="checkbox" name="removePhoto" />
                <span>{t.removePhoto}</span>
              </label>
            </div>
          ) : null}
          <label htmlFor="item-photo" className="sr-only">
            {currentPhoto ? t.changePhoto : t.photo}
          </label>
          <input
            id="item-photo"
            name="photo"
            type="file"
            accept={[...ACCEPTED_IMAGE_TYPES, "image/heic", "image/heif"].join(",")}
            onChange={onPhotoChange}
            aria-describedby={errors.photo ? "item-photo-error item-photo-hint" : "item-photo-hint"}
            className="min-h-12 rounded-xl border border-line bg-white p-2 text-base file:me-3 file:min-h-10 file:rounded-full file:border-0 file:bg-[#e6efe9] file:px-4 file:font-[650] file:text-bottle"
          />
          <p id="item-photo-hint" className="text-[0.8125rem] text-mute">
            {preparingPhoto ? t.photoPreparing : t.photoHint}
          </p>
          {errors.photo ? <GroupError id="item-photo-error">{t.photoErrors[errors.photo as keyof typeof t.photoErrors] ?? t.photoErrors.IMAGE_UNREADABLE}</GroupError> : null}
        </fieldset>
      ) : (
        <p className="text-[0.8125rem] text-mute">{t.photosDisabled}</p>
      )}

      <fieldset className="flex flex-col gap-2" aria-describedby="item-prices-hint" aria-invalid={errors.prices ? "true" : "false"} tabIndex={errors.prices ? -1 : undefined}>
        <legend className="mb-1 text-sm font-[650]">{t.prices}</legend>
        <p id="item-prices-hint" className="text-[0.8125rem] text-mute">
          {menuType === "SET_MENU" ? t.pricesHintSetMenu : t.pricesHint}
        </p>
        {prices.map((row, index) => {
          const error = rowError(index);
          return (
            <div key={row.key} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-end gap-2">
                {multiple ? (
                  <input
                    name="priceLabel"
                    type="text"
                    defaultValue={row.label}
                    maxLength={LIMITS.priceLabel}
                    aria-label={t.priceLabel(index + 1)}
                    placeholder={t.priceLabelPlaceholder}
                    autoComplete="off"
                    aria-invalid={error === t.labelRequired || error === t.labelTooLong ? "true" : "false"}
                    className="input min-w-0 flex-1"
                  />
                ) : (
                  <input type="hidden" name="priceLabel" value="" />
                )}
                <input
                  name="priceValue"
                  type="text"
                  inputMode="decimal"
                  defaultValue={row.price}
                  aria-label={multiple ? t.priceValue(index + 1) : t.prices}
                  placeholder="0,00"
                  autoComplete="off"
                  aria-invalid={error === t.priceInvalid ? "true" : "false"}
                  aria-describedby={error ? `price-${index}-error` : undefined}
                  className="input w-[8.5rem] text-right tabular-nums"
                />
                <span aria-hidden="true" className="pb-3 font-[650]">
                  €
                </span>
                {multiple ? (
                  <button
                    type="button"
                    className="btn min-h-12 px-3.5 text-sm"
                    aria-label={t.removePrice(index + 1)}
                    onClick={() => setPrices((rows) => rows.filter((r) => r.key !== row.key))}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
              {error ? <GroupError id={`price-${index}-error`}>{error}</GroupError> : null}
            </div>
          );
        })}
        {priceError ? <GroupError id="item-prices-error">{priceError}</GroupError> : null}
        {prices.length < MAX_PRICES ? (
          <button
            type="button"
            className="link self-start py-2 text-sm"
            onClick={() => {
              setPrices((rows) => [...rows, { label: "", price: "", key: nextKey.current++ }]);
            }}
          >
            {t.addPrice}
          </button>
        ) : null}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="item-priceNote" className="text-sm font-[650]">
          {t.priceNote}
        </label>
        <input id="item-priceNote" name="priceNote" type="text" maxLength={LIMITS.priceNote} defaultValue={v.priceNote} autoComplete="off" aria-describedby="item-priceNote-hint" className="input" />
        <p id="item-priceNote-hint" className="text-[0.8125rem] text-mute">
          {t.priceNoteHint}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="item-description" className="text-sm font-[650]">
          {t.description}
        </label>
        <textarea
          id="item-description"
          name="description"
          rows={3}
          maxLength={LIMITS.itemDescription}
          defaultValue={v.description}
          aria-describedby="item-description-hint"
          aria-invalid={errors.description ? "true" : "false"}
          className="input min-h-[6rem] py-3"
        />
        <p id="item-description-hint" className="text-[0.8125rem] text-mute">
          {errors.description ? t.descriptionError(LIMITS.itemDescription) : t.descriptionHint(LIMITS.itemDescription)}
        </p>
      </div>

      {suggestedAllergens.length > 0 ? (
        <section aria-labelledby="item-suggested-title" className="flex flex-col gap-2 rounded-xl border border-line bg-[#fdf6e3] p-3">
          <h3 id="item-suggested-title" className="text-sm font-[700]">
            {t.suggestedTitle}
          </h3>
          <p className="text-sm leading-snug">{t.suggested(suggestedAllergens.map((a) => es.menu.allergens[a]).join(", "))}</p>
          {canApply ? (
            <button type="button" className="btn min-h-11 self-start px-3 text-sm" onClick={applySuggested}>
              {t.applySuggested}
            </button>
          ) : null}
        </section>
      ) : null}
      <fieldset className="flex flex-col gap-1" aria-describedby="item-allergens-hint">
        <legend className="mb-1 text-sm font-[650]">{t.allergens}</legend>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {ALLERGENS.map((allergen) => (
            <label key={allergen} className="check min-h-11 py-2">
              <input
                type="checkbox"
                name="allergens"
                value={allergen}
                defaultChecked={v.allergens.includes(allergen)}
                onChange={(e) => {
                  const form = e.currentTarget.form;
                  setHasAllergens(Boolean(form?.querySelector('input[name="allergens"]:checked')));
                }}
              />
              <span>{es.menu.allergens[allergen]}</span>
            </label>
          ))}
        </div>
        <p id="item-allergens-hint" className="text-[0.8125rem] text-mute">
          {t.allergensHint}
        </p>
        {!hasAllergens ? (
          <div className="mt-2 flex flex-col gap-1 rounded-xl border-2 border-saffron bg-[#fdf6e3] px-3">
            <label className="check">
              <input
                type="checkbox"
                name="noAllergens"
                required
                defaultChecked={v.noAllergensConfirmed}
                aria-invalid={errors.allergens ? "true" : "false"}
                aria-describedby={errors.allergens ? "item-allergens-error" : undefined}
              />
              <span className="font-[650]">{t.noAllergensConfirm}</span>
            </label>
            {errors.allergens ? (
              <div className="pb-3">
                <GroupError id="item-allergens-error">{t.noAllergensError}</GroupError>
              </div>
            ) : null}
          </div>
        ) : null}
      </fieldset>

      <details className="rounded-xl border border-line px-3 py-2" open={v.mayContain.length > 0}>
        <summary className="cursor-pointer py-2 text-sm font-[650]">{t.mayContain}</summary>
        <fieldset className="flex flex-col gap-1" aria-describedby="item-mayContain-hint">
          <legend className="sr-only">{t.mayContain}</legend>
          <p id="item-mayContain-hint" className="text-[0.8125rem] text-mute">
            {t.mayContainHint}
          </p>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {ALLERGENS.map((allergen) => (
              <label key={allergen} className="check min-h-11 py-2">
                <input type="checkbox" name="mayContain" value={allergen} defaultChecked={v.mayContain.includes(allergen)} />
                <span>{es.menu.allergens[allergen]}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </details>

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-[650]">{t.tags}</legend>
        <div className="flex flex-wrap gap-x-5">
          {MENU_TAGS.map((tag) => (
            <label key={tag} className="check min-h-11 py-2">
              <input type="checkbox" name="tags" value={tag} defaultChecked={v.tags.includes(tag)} />
              <span>{es.menu.tags[tag]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="check rounded-xl border border-line px-3">
        <input type="checkbox" name="keepName" defaultChecked={v.keepName} aria-describedby="item-keepName-hint" />
        <span>
          <span className="font-[650]">{t.keepName}</span>
          <span id="item-keepName-hint" className="block text-[0.8125rem] text-mute">
            {t.keepNameHint}
          </span>
        </span>
      </label>

      <label className="check rounded-xl border border-line px-3">
        <input type="checkbox" name="soldOut" defaultChecked={v.soldOut} aria-describedby="item-soldOut-hint" />
        <span>
          <span className="font-[650]">{t.soldOut}</span>
          <span id="item-soldOut-hint" className="block text-[0.8125rem] text-mute">
            {t.soldOutHint}
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton className="btn btn-primary" pendingLabel={es.settings.saving} disabled={preparingPhoto}>
          {itemId ? t.save : t.create}
        </SubmitButton>
        <Link href={`/panel/carta/${menuId}`} className="link px-2 py-2.5">
          {t.cancel}
        </Link>
      </div>
    </form>
  );
}
