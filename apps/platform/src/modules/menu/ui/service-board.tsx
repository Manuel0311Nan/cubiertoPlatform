"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useMemo, useOptimistic, useState } from "react";
import { es } from "@/i18n/es";
import { setServiceAvailableAction } from "../actions";
import { countSoldOut, searchService, withAvailability, type ServiceItem, type ServiceMenu } from "../domain/service";

const t = es.menu.service;

type Change = { id: string; available: boolean };

/**
 * MENU-04 · pantalla de agotados (móvil primero). Cada plato es un formulario con un interruptor:
 * con JavaScript se guarda al tocarlo y se ve al momento (useOptimistic); sin él, con "Guardar".
 * La búsqueda es un formulario GET (`?q=`) que con JavaScript filtra mientras se escribe.
 */
export function ServiceBoard({ menus, initialQuery }: { menus: ServiceMenu[]; initialQuery: string }) {
  const router = useRouter();
  const [enhanced, setEnhanced] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [pending, addPending] = useOptimistic(new Map<string, boolean>(), (current, change: Change) => new Map(current).set(change.id, change.available));
  useEffect(() => setEnhanced(true), []);

  // Varias personas marcan a la vez: al volver a la pantalla se piden los datos de nuevo.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);

  useEffect(() => {
    if (!enhanced) return;
    const params = new URLSearchParams(window.location.search);
    if (query.trim()) params.set("q", query.trim());
    else params.delete("q");
    const search = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
  }, [query, enhanced]);

  const current = useMemo(() => withAvailability(menus, pending), [menus, pending]);
  const shown = useMemo(() => searchService(current, query), [current, query]);
  const soldOut = countSoldOut(current);

  const toggle = (item: ServiceItem, available: boolean) => {
    const formData = new FormData();
    formData.set("id", item.id);
    if (available) formData.set("available", "true");
    startTransition(async () => {
      addPending({ id: item.id, available });
      await setServiceAvailableAction(formData);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="font-[700]">
        {t.summary(soldOut)}
      </p>
      <p id="servicio-ayuda" className="sr-only">
        {t.switchHelp}
      </p>

      <form role="search" method="get" className="flex flex-wrap items-end gap-2" onSubmit={(event) => enhanced && event.preventDefault()}>
        <label className="flex min-w-[14rem] flex-1 flex-col gap-1.5">
          <span className="text-sm font-[650]">{t.searchLabel}</span>
          <input type="search" name="q" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.searchPlaceholder} autoComplete="off" className="input" />
        </label>
        {enhanced ? null : (
          <button type="submit" className="btn">
            {t.searchLabel}
          </button>
        )}
      </form>

      {shown.length === 0 ? <p className="rounded-2xl border border-line bg-white p-4 text-mute">{t.noMatches}</p> : null}

      {shown.map((menu) => (
        <section key={menu.id} aria-labelledby={`servicio-${menu.id}`} className="flex flex-col gap-3">
          <h2 id={`servicio-${menu.id}`} className="text-[1.25rem] font-[750] tracking-[-0.02em]">
            {menu.name}
            {menu.isPublished ? null : <span className="ms-2 text-sm font-[600] text-mute">· {t.unpublished}</span>}
          </h2>
          {menu.sections.map((section) => (
            <div key={section.id} className="overflow-hidden rounded-2xl border border-line bg-white">
              <h3 className="border-b border-line bg-paper px-4 py-2 text-sm font-[700] text-mute">{section.name}</h3>
              <ul className="divide-y divide-line">
                {section.items.map((item) => (
                  <ServiceRow key={item.id} item={item} enhanced={enhanced} onToggle={toggle} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function ServiceRow({ item, enhanced, onToggle }: { item: ServiceItem; enhanced: boolean; onToggle: (item: ServiceItem, available: boolean) => void }) {
  return (
    <li>
      <form action={setServiceAvailableAction} className="flex items-center gap-3 px-4">
        <input type="hidden" name="id" value={item.id} />
        <label className="flex min-h-14 flex-1 cursor-pointer items-center gap-3 py-2">
          <span className={`min-w-0 flex-1 font-[650] ${item.isAvailable ? "" : "text-mute line-through"}`}>{item.name}</span>
          <span aria-hidden="true" className={`text-sm font-[700] ${item.isAvailable ? "text-bottle" : "text-tomato-ink"}`}>
            {item.isAvailable ? t.available : t.soldOut}
          </span>
          <input
            type="checkbox"
            role="switch"
            name="available"
            value="true"
            checked={item.isAvailable}
            onChange={(event) => (enhanced ? onToggle(item, event.target.checked) : undefined)}
            aria-describedby="servicio-ayuda"
            className="switch"
          />
        </label>
        {enhanced ? null : (
          <button type="submit" className="btn min-h-11 px-3 text-sm">
            {t.save}
          </button>
        )}
      </form>
    </li>
  );
}
