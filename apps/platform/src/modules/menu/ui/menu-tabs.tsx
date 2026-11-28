import Link from "next/link";
import { es } from "@/i18n/es";
import type { MenuSummary } from "../application/editor";
import { MENU_PATH, menuPath } from "../domain/menu";

const t = es.menu.editor;

/** Vista D11: una pestaña por carta y "Nueva carta". Enlaces a páginas, con la actual marcada. */
export function MenuTabs({ menus, currentId }: { menus: MenuSummary[]; currentId: string | "new" }) {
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
          <Link href={`${MENU_PATH}/nueva`} aria-current={currentId === "new" ? "page" : undefined} className="settings-tab whitespace-nowrap">
            + {t.newMenu}
          </Link>
        </li>
      </ul>
    </nav>
  );
}
