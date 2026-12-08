import { describe, expect, test } from "vitest";
import { CANCELED_TENANT_RETENTION_DAYS, parseDataSubjectQuery, requestReferenceSchema, tenantAnonymizationDueAt } from "./privacy";

const day = (iso: string) => new Date(`${iso}T10:00:00Z`);

describe("PLT-10: plazo de anonimización de un local dado de baja", () => {
  test("PLT-10: a los 90 días de que el último módulo pasara a CANCELED", () => {
    const due = tenantAnonymizationDueAt([
      { status: "CANCELED", updatedAt: day("2027-01-10") },
      { status: "CANCELED", updatedAt: day("2027-02-01") },
    ]);
    expect(due).toEqual(new Date(day("2027-02-01").getTime() + CANCELED_TENANT_RETENTION_DAYS * 86_400_000));
    expect(due?.toISOString().slice(0, 10)).toBe("2027-05-02");
  });

  test("PLT-10: con algún módulo vivo (activo, en gracia o suspendido) no hay plazo", () => {
    for (const status of ["ACTIVE", "PAST_DUE", "SUSPENDED"] as const) {
      expect(tenantAnonymizationDueAt([{ status: "CANCELED", updatedAt: day("2027-01-10") }, { status, updatedAt: day("2027-01-10") }])).toBeNull();
    }
  });

  test("PLT-10: un local sin módulos nunca se anonimiza solo", () => {
    expect(tenantAnonymizationDueAt([])).toBeNull();
  });
});

describe("PLT-10: buscar a quien pide sus datos", () => {
  test("PLT-10: email completo, en minúsculas", () => {
    expect(parseDataSubjectQuery("  Lucia.Gomez@Correo.ES ")).toEqual({ kind: "email", email: "lucia.gomez@correo.es" });
    expect(parseDataSubjectQuery("lucia@")).toBeNull();
  });

  test("PLT-10: teléfono con o sin prefijo: últimas 9 cifras", () => {
    expect(parseDataSubjectQuery("+34 612 345 678")).toEqual({ kind: "phone", digits: "612345678" });
    expect(parseDataSubjectQuery("0034612345678")).toEqual({ kind: "phone", digits: "612345678" });
    expect(parseDataSubjectQuery("612 34")).toBeNull();
    expect(parseDataSubjectQuery("Lucía")).toBeNull();
  });

  test("PLT-10: la referencia de la petición es obligatoria y corta", () => {
    expect(requestReferenceSchema.safeParse("  ").success).toBe(false);
    expect(requestReferenceSchema.safeParse("Email al local del 3/1/2027").success).toBe(true);
    expect(requestReferenceSchema.safeParse("x".repeat(121)).success).toBe(false);
  });
});
