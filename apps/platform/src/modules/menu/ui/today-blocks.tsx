import Link from "next/link";
import { today as t } from "@/i18n/es-hoy";
import { es } from "@/i18n/es";
import { SubmitButton } from "@/ui/forms/submit-button";
import { setServiceAvailableAction } from "../actions";
import { MENU_PATH, QR_PATH, SERVICE_PATH } from "../domain/menu";
import { IMPORT_PATH } from "../domain/menu-import";
import { publicMenuPath } from "../domain/public";
import type { TodayMenu } from "../domain/today";

/** PLT-13 · los bloques de la carta en Hoy: lo agotado (MENU-04) y el estado de la carta (MENU-02, MENU-06). */

export function TodaySoldOut({ menu }: { menu: TodayMenu }) {
  return (
    <section aria-labelledby="today-soldout" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="today-soldout" className="text-[1.25rem] leading-tight font-[750] tracking-[-0.02em]">
          {t.soldOut.title}
        </h2>
        <Link href={SERVICE_PATH} className="link py-1 text-sm">
          {t.soldOut.manage}
        </Link>
      </div>
      {menu.soldOut.length === 0 ? (
        <p className="border-t border-line pt-2 text-mute">{t.soldOut.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-t border-line">
          {menu.soldOut.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2">
              <span className="flex flex-col">
                <span>
                  <b className="text-tomato-ink">{t.soldOut.badge}</b> {item.name}
                </span>
                {menu.total > 1 ? <span className="text-[0.8125rem] text-mute">{t.soldOut.fromMenu(item.menuName)}</span> : null}
              </span>
              <form action={setServiceAvailableAction}>
                <input type="hidden" name="id" value={item.id} />
                <input type="hidden" name="available" value="true" />
                <SubmitButton className="btn min-h-11 shrink-0 px-3.5 text-sm" pendingLabel={es.settings.saving} aria-label={t.soldOut.restockLabel(item.name)}>
                  {t.soldOut.restock}
                </SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function TodayMenuStatus({ menu, slug, isOwner }: { menu: TodayMenu; slug: string | null; isOwner: boolean }) {
  return (
    <section aria-labelledby="today-menu" className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-4">
      <h2 id="today-menu" className="text-[1.25rem] leading-tight font-[750] tracking-[-0.02em]">
        {t.menu.title}
      </h2>
      {menu.total === 0 ? (
        <>
          <p className="text-mute">{t.menu.none}</p>
          {isOwner ? (
            <Link href={IMPORT_PATH} className="btn btn-primary self-start">
              {t.menu.create}
            </Link>
          ) : null}
        </>
      ) : (
        <>
          {menu.live.length === 0 ? (
            <p>{t.menu.liveNone}</p>
          ) : (
            <div className="flex flex-col gap-1">
              <span className="text-sm text-mute">{t.menu.live}</span>
              <ul className="flex flex-col gap-0.5">
                {menu.live.map((m) => (
                  <li key={m.id}>
                    <b>{m.name}</b> <span className="text-sm text-mute">· {t.menu.dishes(m.dishes)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {menu.later.length ? <p className="text-sm text-mute">{t.menu.later(menu.later.map((m) => m.name).join(", "))}</p> : null}
          {menu.drafts.length ? <p className="text-sm text-mute">{t.menu.drafts(menu.drafts.map((m) => m.name).join(", "))}</p> : null}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {slug && menu.live.length + menu.later.length > 0 ? (
              <a href={publicMenuPath(slug)} target="_blank" rel="noopener" className="link py-1 text-sm">
                {t.menu.view}
              </a>
            ) : null}
            {isOwner ? (
              <>
                <Link href={QR_PATH} className="link py-1 text-sm">
                  {t.menu.qr}
                </Link>
                <Link href={MENU_PATH} className="link py-1 text-sm">
                  {t.menu.edit}
                </Link>
              </>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
