import { describe, expect, test } from "vitest";
import {
  impersonationExpiry,
  impersonationStatus,
  isServerActionRequest,
  panelPathFromReferer,
  readOnlyRedirectPath,
} from "./impersonation";

const now = new Date("2026-12-15T12:00:00Z");
const state = { tenantId: "t1", canWrite: false, startedAt: now, expiresAt: impersonationExpiry(now) };

describe("PLT-09 · Entrar como: reglas", () => {
  test("PLT-09: la entrada dura una hora y luego se cierra como caducada", () => {
    const ok = { isSuperadmin: true, tenantExists: true };
    expect(impersonationStatus(state, { ...ok, now: new Date("2026-12-15T12:59:00Z") })).toEqual({ kind: "active" });
    expect(impersonationStatus(state, { ...ok, now: new Date("2026-12-15T13:00:00Z") })).toEqual({ kind: "ended", cause: "expired" });
  });

  test("PLT-09: sin superadmin o sin local, la entrada se cierra", () => {
    expect(impersonationStatus(state, { isSuperadmin: false, tenantExists: true, now })).toEqual({ kind: "ended", cause: "not_superadmin" });
    expect(impersonationStatus(state, { isSuperadmin: true, tenantExists: false, now })).toEqual({ kind: "ended", cause: "tenant_gone" });
    expect(impersonationStatus({ ...state, tenantId: null }, { isSuperadmin: true, tenantExists: true, now })).toEqual({ kind: "none" });
  });

  test("PLT-09: reconoce una Server Action con y sin JavaScript, y no una página", () => {
    expect(isServerActionRequest(new Headers({ "next-action": "abc" }))).toBe(true);
    expect(isServerActionRequest(new Headers({ "content-type": "multipart/form-data; boundary=x" }))).toBe(true);
    expect(isServerActionRequest(new Headers({ "content-type": "application/x-www-form-urlencoded" }))).toBe(true);
    expect(isServerActionRequest(new Headers({ accept: "text/html" }))).toBe(false);
    expect(isServerActionRequest(new Headers({ rsc: "1" }))).toBe(false);
  });

  test("PLT-09: vuelve a la página del panel sin la consulta (puede llevar datos de comensales)", () => {
    expect(panelPathFromReferer("https://app.cubierto.site/panel/reservas?q=ana@x.es")).toBe("/panel/reservas");
    expect(panelPathFromReferer("https://app.cubierto.site/admin")).toBeNull();
    expect(panelPathFromReferer("https://evil.example/panelx")).toBeNull();
    expect(panelPathFromReferer(null)).toBeNull();
    expect(readOnlyRedirectPath("https://app.cubierto.site/panel/carta/abc")).toBe("/panel/carta/abc?solo-lectura=1");
    expect(readOnlyRedirectPath(null)).toBe("/panel?solo-lectura=1");
  });
});
