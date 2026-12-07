import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { es } from "@/i18n/es";
import {
  deleteItemAction,
  deleteMenuAction,
  deleteSectionAction,
  duplicateMenuAction,
  moveItemAction,
  moveMenuAction,
  moveSectionAction,
  setItemAvailableAction,
  setMenuPublishedAction,
} from "@/modules/menu/actions";
import { getMenuEditor, listMenus, type EditorItem, type EditorSection, type MenuEditor } from "@/modules/menu/application/editor";
import { DISH_PHOTO_SMALL, itemFormValues, menuFormValues, menuPath, SERVICE_PATH } from "@/modules/menu/domain/menu";
import { PAPER_FORMATS, paperMenuPath } from "@/modules/menu/domain/paper-menu";
import { formatPrice } from "@/modules/menu/domain/price";
import { describeAvailability, describePrices } from "@/modules/menu/ui/format";
import { ItemForm } from "@/modules/menu/ui/item-form";
import { MenuForm } from "@/modules/menu/ui/menu-form";
import { MenuTabs } from "@/modules/menu/ui/menu-tabs";
import { SectionForm } from "@/modules/menu/ui/section-form";
import { publicMenuPath } from "@/modules/menu/domain/public";
import { getTenantSlug } from "@/modules/tenancy/application/panel-data";
import { requirePanel } from "@/modules/tenancy/panel";
import { imageUrl, mediaEnabled } from "@/modules/media/application/images";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { SectionHeading, SectionPage } from "@/ui/panel/section-page";

const t = es.menu.editor;
const p = es.menu.paper;

export const metadata: Metadata = { title: es.menu.metaTitle };

type Params = {
  aviso?: string;
  error?: string;
  /** Qué enseña la ficha de la derecha (vista D11). */
  plato?: string;
  nuevo?: string;
  seccion?: string;
  quitarSeccion?: string;
  quitarPlato?: string;
  panel?: string;
  /** MENU-10: "1" si el último guardado cambió precios. */
  precios?: string;
  /** Con `error=needsReview`: platos sin revisar (MENU-11). */
  n?: string;
};

const small = "btn min-h-11 px-3 text-sm";
const iconButton = "btn min-h-11 min-w-11 px-0 text-base";

function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm leading-snug">
      {children}
    </p>
  );
}

function MoveButtons({ action, id, menuId, upLabel, downLabel, first, last }: { action: (formData: FormData) => Promise<void>; id: string; menuId: string; upLabel: string; downLabel: string; first: boolean; last: boolean }) {
  return (
    <div className="flex gap-1">
      {(["up", "down"] as const).map((direction) => {
        const disabled = direction === "up" ? first : last;
        return (
          <form key={direction} action={action}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="menuId" value={menuId} />
            <input type="hidden" name="direction" value={direction} />
            <button type="submit" className={iconButton} aria-label={direction === "up" ? upLabel : downLabel} disabled={disabled}>
              <span aria-hidden="true">{direction === "up" ? "↑" : "↓"}</span>
            </button>
          </form>
        );
      })}
    </div>
  );
}

function AllergenChips({ item }: { item: EditorItem }) {
  // MENU-11: un plato importado aún no tiene alérgenos revisados; "sin alérgenos" sería falso.
  if (item.needsReview && item.allergens.length === 0) return <p className="text-sm text-mute">{t.allergensToReview}</p>;
  if (item.allergens.length === 0) return <p className="text-sm text-mute">{t.noAllergens}</p>;
  const names = item.allergens.map((a) => es.menu.allergens[a]);
  return (
    <ul aria-label={t.allergenList(names.join(", "))} className="flex flex-wrap gap-1">
      {names.map((name) => (
        <li key={name} className="rounded-full bg-[#e6efe9] px-2 py-0.5 text-xs font-[650] text-bottle">
          {name}
        </li>
      ))}
    </ul>
  );
}

/** MENU-03: URL de la foto pequeña de cada plato que tiene foto. */
type Photos = ReadonlyMap<string, string>;

function ItemRow({ item, menu, first, last, selected, photo }: { item: EditorItem; menu: MenuEditor; first: boolean; last: boolean; selected: boolean; photo: string | undefined }) {
  const price = item.prices.length > 0 ? describePrices(item.prices) : item.priceNote ?? (menu.type === "SET_MENU" ? t.includedInMenu : t.noPrice);
  const state = item.isAvailable ? t.available : t.soldOut;
  return (
    <li id={`plato-${item.id}`} className={`flex scroll-mt-4 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:flex-nowrap md:px-4 ${selected ? "bg-[#fdf6e3]" : ""}`}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- ya reducida en R2 (media); next/image la volvería a procesar
        <img src={photo} alt="" width={64} height={48} loading="lazy" className="h-12 w-16 shrink-0 rounded-lg object-cover" />
      ) : null}
      <div className="min-w-0 flex-1 basis-full sm:basis-auto">
        <Link href={`?plato=${item.id}#ficha`} className={`font-[700] underline-offset-3 hover:underline ${item.isAvailable ? "" : "text-mute line-through"}`}>
          {item.name}
        </Link>
        {item.needsReview ? <span className="ms-2 rounded-full bg-[#fdf6e3] px-2 py-0.5 text-xs font-[700] ring-1 ring-saffron">{t.toReview}</span> : null}
        <div className="mt-1">
          <AllergenChips item={item} />
        </div>
      </div>
      <p className="ms-auto text-right font-[700] tabular-nums sm:ms-0">{price}</p>
      <form action={setItemAvailableAction}>
        <input type="hidden" name="id" value={item.id} />
        <input type="hidden" name="menuId" value={menu.id} />
        <input type="hidden" name="available" value={item.isAvailable ? "false" : "true"} />
        <button
          type="submit"
          aria-label={`${state}: ${item.name}. ${item.isAvailable ? es.menu.itemForm.soldOut : t.available}`}
          className={`min-h-11 cursor-pointer rounded-full px-3 text-xs font-[700] ${item.isAvailable ? "bg-[#e6efe9] text-bottle" : "bg-tomato-soft text-tomato-ink"}`}
        >
          {state}
        </button>
      </form>
      <MoveButtons action={moveItemAction} id={item.id} menuId={menu.id} upLabel={t.moveItemUp(item.name)} downLabel={t.moveItemDown(item.name)} first={first} last={last} />
    </li>
  );
}

function SectionBlock({ section, menu, selectedItem, first, last, photos }: { section: EditorSection; menu: MenuEditor; selectedItem: string | undefined; first: boolean; last: boolean; photos: Photos }) {
  const headingId = `seccion-${section.id}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 id={headingId} className="text-[1.25rem] font-[750] tracking-[-0.02em]">
            {section.name}
          </h3>
          <p className="text-sm text-mute">
            {section.description ? `${section.description} · ` : ""}
            {t.itemCount(section.items.length)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Link href={`?seccion=${section.id}#ficha`} className={small} aria-label={t.editSectionLabel(section.name)}>
            {t.editSection}
          </Link>
          <MoveButtons action={moveSectionAction} id={section.id} menuId={menu.id} upLabel={t.moveSectionUp(section.name)} downLabel={t.moveSectionDown(section.name)} first={first} last={last} />
        </div>
      </div>
      <div className="rounded-2xl border border-line bg-white">
        {section.items.length === 0 ? (
          <p className="px-4 py-3 text-sm text-mute">{t.noItems}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {section.items.map((item, index) => (
              <ItemRow key={item.id} item={item} menu={menu} first={index === 0} last={index === section.items.length - 1} selected={item.id === selectedItem} photo={photos.get(item.id)} />
            ))}
          </ul>
        )}
        <div className="border-t border-line px-3 py-2 md:px-4">
          <Link href={`?nuevo=${section.id}#ficha`} className="link inline-flex min-h-11 items-center text-sm" aria-label={t.addItemTo(section.name)}>
            + {t.addItem}
          </Link>
        </div>
      </div>
    </section>
  );
}

function ConfirmPanel({ title, body, action, fields, confirm, cancelHref }: { title: string; body?: string; action: (formData: FormData) => Promise<void>; fields: Record<string, string>; confirm: string; cancelHref: string }) {
  return (
    <section aria-labelledby="confirm-title" className="flex flex-col gap-3">
      <h2 id="confirm-title" className="text-[1.25rem] font-[750] tracking-[-0.02em]">
        {title}
      </h2>
      {body ? <p>{body}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <form action={action}>
          {Object.entries(fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <SubmitButton className="btn btn-primary" pendingLabel={es.settings.saving}>
            {confirm}
          </SubmitButton>
        </form>
        <Link href={cancelHref} className="link px-2 py-2.5">
          {es.menu.deleteMenu.cancel}
        </Link>
      </div>
    </section>
  );
}

/** La ficha de la derecha: plato, sección, ajustes de la carta o confirmaciones (vista D11). */
function SidePanel({ menu, params, photos }: { menu: MenuEditor; params: Params; photos: Photos }) {
  const base = menuPath(menu.id);
  const sections = menu.sections;
  const findItem = (id?: string) => sections.flatMap((s) => s.items.map((i) => ({ item: i, section: s }))).find((x) => x.item.id === id);

  if (params.panel === "ajustes") {
    return <MenuForm menuId={menu.id} initial={menuFormValues(menu)} cancelHref={base} />;
  }
  if (params.panel === "eliminar") {
    const d = es.menu.deleteMenu;
    return <ConfirmPanel title={d.title(menu.name)} body={d.body} action={deleteMenuAction} fields={{ id: menu.id }} confirm={d.confirm} cancelHref={base} />;
  }
  const editing = findItem(params.plato);
  if (editing) {
    return (
      <div className="flex flex-col gap-4">
        <ItemForm
          key={editing.item.id}
          menuId={menu.id}
          menuType={menu.type}
          sectionId={null}
          sectionName={editing.section.name}
          itemId={editing.item.id}
          initial={itemFormValues(editing.item)}
          needsReview={editing.item.needsReview}
          suggestedAllergens={editing.item.needsReview ? editing.item.suggestedAllergens : []}
          photoUrl={photos.get(editing.item.id) ?? null}
          photosEnabled={mediaEnabled()}
        />
        <Link href={`?quitarPlato=${editing.item.id}#ficha`} className="link self-start py-2 text-sm text-tomato-ink">
          {es.menu.itemForm.remove}
        </Link>
      </div>
    );
  }
  const removing = findItem(params.quitarPlato);
  if (removing) {
    const f = es.menu.itemForm;
    return <ConfirmPanel title={f.removeConfirmTitle(removing.item.name)} action={deleteItemAction} fields={{ id: removing.item.id, menuId: menu.id }} confirm={f.removeConfirm} cancelHref={`${base}?plato=${removing.item.id}#ficha`} />;
  }
  const newIn = sections.find((s) => s.id === params.nuevo);
  if (newIn) {
    return <ItemForm key={`new-${newIn.id}`} menuId={menu.id} menuType={menu.type} sectionId={newIn.id} sectionName={newIn.name} itemId={null} initial={itemFormValues()} photosEnabled={mediaEnabled()} />;
  }
  const section = sections.find((s) => s.id === params.seccion);
  if (section) {
    return (
      <div className="flex flex-col gap-4">
        <SectionForm key={section.id} menuId={menu.id} sectionId={section.id} initial={{ name: section.name, description: section.description ?? "" }} cancelHref={base} />
        <Link href={`?quitarSeccion=${section.id}#ficha`} className="link self-start py-2 text-sm text-tomato-ink">
          {es.menu.sectionForm.remove}
        </Link>
      </div>
    );
  }
  const removingSection = sections.find((s) => s.id === params.quitarSeccion);
  if (removingSection) {
    const f = es.menu.sectionForm;
    return <ConfirmPanel title={f.removeConfirmTitle(removingSection.name)} body={f.removeConfirmBody} action={deleteSectionAction} fields={{ id: removingSection.id, menuId: menu.id }} confirm={f.removeConfirm} cancelHref={base} />;
  }
  return <SectionForm key="new-section" menuId={menu.id} sectionId={null} initial={{ name: "", description: "" }} cancelHref={null} />;
}

/** MENU-02, MENU-03, MENU-05, MENU-06 · Carta: editor (vista D11). Solo OWNER. */
export default async function MenuEditorPage({ params, searchParams }: { params: Promise<{ menuId: string }>; searchParams: Promise<Params> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  if (panel.membership.role !== "OWNER") redirect(SERVICE_PATH);
  const tenantId = panel.membership.tenantId;
  const [{ menuId }, query] = await Promise.all([params, searchParams]);
  // El id de la dirección solo elige una carta: getTenantDb no deja ver las de otro local.
  const [menus, menu, slug] = await Promise.all([listMenus(tenantId), getMenuEditor(tenantId, menuId), getTenantSlug(tenantId)]);
  if (!menu) notFound();
  const photos: Photos = new Map(
    menu.sections.flatMap((section) =>
      section.items.flatMap((item) => {
        const url = item.imageKey ? imageUrl(item.imageKey, tenantId, DISH_PHOTO_SMALL) : null;
        return url ? [[item.id, url] as const] : [];
      }),
    ),
  );

  const index = menus.findIndex((m) => m.id === menu.id);
  const availability = describeAvailability(menu.availability);
  // MENU-10: tras cambiar un precio de una carta publicada, recordar imprimir la de papel.
  const pricesChanged = query.precios === "1" && menu.isPublished;
  const notice = query.aviso && query.aviso in t.notices ? t.notices[query.aviso as keyof typeof t.notices] : null;
  // MENU-11: platos importados sin revisar; la carta no se publica hasta revisarlos.
  const toReview = menu.sections.flatMap((section) => section.items.filter((item) => item.needsReview));
  const blockedCount = query.error === "needsReview" ? Number.parseInt(query.n ?? "", 10) : NaN;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading section="menu" />
        <div className="flex flex-wrap items-center gap-2">
          <Link href={SERVICE_PATH} className="btn">
            {t.serviceLink}
          </Link>
          {slug ? (
            <a href={publicMenuPath(slug)} target="_blank" rel="noopener" className="btn">
              {t.viewAsCustomer}
              <span className="sr-only"> {t.opensInNewTab}</span>
            </a>
          ) : null}
        </div>
      </div>
      <MenuTabs menus={menus} currentId={menu.id} />
      {pricesChanged ? (
        <Notice>
          {notice ? `${notice} ` : null}
          {p.pricesChanged}{" "}
          {PAPER_FORMATS.map((format, i) => (
            <span key={format}>
              {i > 0 ? " · " : null}
              <a href={paperMenuPath(menu.id, format)} download className="link font-[700]" aria-label={p.formatLabel(p[format], menu.name)}>
                {`${p.print} ${p[format]}`}
              </a>
            </span>
          ))}
        </Notice>
      ) : notice ? (
        <Notice>{notice}</Notice>
      ) : null}
      {query.error === "needsReview" ? <Alert>{t.needsReview(Number.isFinite(blockedCount) ? blockedCount : toReview.length)}</Alert> : query.error ? <Alert>{t.notFound}</Alert> : null}
      {toReview.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-saffron bg-[#fdf6e3] p-3 text-sm leading-snug">
          <p>{t.reviewBanner(toReview.length)}</p>
          <Link href={`?plato=${toReview[0]!.id}#ficha`} className="btn min-h-11 px-3 text-sm">
            {t.reviewFirst}
          </Link>
        </div>
      ) : null}

      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-line bg-white p-4 md:p-5">
        <div className="flex min-w-[14rem] flex-1 flex-col gap-1">
          <h2 className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">{menu.name}</h2>
          <p className="text-sm">
            <b className={`font-[700] ${menu.isPublished ? "text-bottle" : "text-tomato-ink"}`}>{menu.isPublished ? t.published : t.unpublished}</b>
            <span className="text-mute"> · {menu.isPublished ? t.publishedHint : t.unpublishedHint}</span>
          </p>
          <p className="text-sm text-mute">
            {es.menu.types[menu.type].name}
            {menu.type === "SET_MENU" && menu.setPriceCents !== null ? ` · ${t.setPrice(formatPrice(menu.setPriceCents))}` : ""}
            {` · ${availability ? t.windows(availability) : t.always}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form action={setMenuPublishedAction}>
            <input type="hidden" name="id" value={menu.id} />
            <input type="hidden" name="published" value={menu.isPublished ? "false" : "true"} />
            <SubmitButton className={menu.isPublished ? small : `${small} btn-primary`} pendingLabel={es.settings.saving}>
              {menu.isPublished ? t.unpublish : t.publish}
            </SubmitButton>
          </form>
          <Link href="?panel=ajustes#ficha" className={small}>
            {t.settings}
          </Link>
          <form action={duplicateMenuAction}>
            <input type="hidden" name="id" value={menu.id} />
            <SubmitButton className={small} pendingLabel={es.settings.saving} aria-label={t.duplicateLabel(menu.name)}>
              {t.duplicate}
            </SubmitButton>
          </form>
          <MoveButtons action={moveMenuAction} id={menu.id} menuId={menu.id} upLabel={t.moveMenuUp(menu.name)} downLabel={t.moveMenuDown(menu.name)} first={index <= 0} last={index === menus.length - 1} />
          <Link href="?panel=eliminar#ficha" className={`${small} text-tomato-ink`}>
            {t.deleteMenu}
          </Link>
        </div>
        {/* MENU-10: la carta en papel, de los mismos datos que la del QR. */}
        <div className="flex w-full flex-col gap-1.5 border-t border-line pt-3">
          {menu.isPublished ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-[700]">{p.print}</span>
                {PAPER_FORMATS.map((format) => (
                  <a key={format} href={paperMenuPath(menu.id, format)} download className={small} aria-label={p.formatLabel(p[format], menu.name)}>
                    {p[format]}
                  </a>
                ))}
              </div>
              <p className="max-w-[70ch] text-sm text-mute">{p.printHint}</p>
            </>
          ) : (
            <p className="max-w-[70ch] text-sm text-mute">{p.publishFirst}</p>
          )}
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <section aria-labelledby="sections-title" className="flex flex-col gap-5">
          <h2 id="sections-title" className="sr-only">
            {t.sectionsTitle}
          </h2>
          {menu.sections.length === 0 ? <p className="max-w-[60ch] text-mute">{t.noSections}</p> : null}
          {menu.sections.map((section, i) => (
            <SectionBlock key={section.id} section={section} menu={menu} selectedItem={query.plato} first={i === 0} last={i === menu.sections.length - 1} photos={photos} />
          ))}
        </section>
        <aside id="ficha" aria-label={t.sidePanel} className="scroll-mt-4 rounded-2xl border border-line bg-white p-4 md:p-5 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
          <SidePanel menu={menu} params={query} photos={photos} />
        </aside>
      </div>
    </div>
  );
}
