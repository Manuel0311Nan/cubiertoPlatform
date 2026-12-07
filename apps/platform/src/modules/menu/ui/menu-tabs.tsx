import Link from "next/link";
import { es } from "@/i18n/es";
import type { MenuSummary } from "../application/editor";
import { MENU_PATH, menuPath, QR_PATH } from "../domain/menu";
import { IMPORT_PATH } from "../domain/menu-import";
import { TRANSLATIONS_PATH } from "../domain/translation";

const t = es.menu.editor;

/** Vista D11: una pestaña por carta, "Nueva carta", "Idiomas" (D12) y "Códigos QR" (D13). Enlaces a páginas, con la actual marcada. */
export function MenuTabs({ menus, currentId }: { menus: MenuSummary[]; currentId: string | "new" | "qr" | "import" | "translations" }) {
  return (
    <nav aria-label={t.menusLabel} className="border-b border-line">
      <ul className="flex gap-1 overflow-x-auto">
        {menus.map((menu) => (
          <li key={menu.id}>
            <Link href={menuPath(menu.id)} aria-current={menu.id === currentId ? "page" : undefined} className="settings-tab whitespace-nowrap">
              {menu.name}
              {menu.isPublished ? null : <span className="ms-1.5 text-xs font-[600] text-mute">· {t.unpublished.toLowerCase()}</span>}
            </Link>
          </li>
        ))}
        <li>
          <Link href={IMPORT_PATH} aria-current={currentId === "import" ? "page" : undefined} className="settings-tab whitespace-nowrap">
            + {t.importLink}
          </Link>
        </li>
        <li>
          <Link href={`${MENU_PATH}/nueva`} aria-current={currentId === "new" ? "page" : undefined} className="settings-tab whitespace-nowrap">
            + {t.newMenu}
          </Link>
        </li>
        <li>
          <Link href={TRANSLATIONS_PATH} aria-current={currentId === "translations" ? "page" : undefined} className="settings-tab whitespace-nowrap">
            {es.menu.translations.tab}
          </Link>
        </li>
        <li>
          <Link href={QR_PATH} aria-current={currentId === "qr" ? "page" : undefined} className="settings-tab whitespace-nowrap">
            {es.menu.qr.tab}
          </Link>
        </li>
      </ul>
    </nav>
  );
}
