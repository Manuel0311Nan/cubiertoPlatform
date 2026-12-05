import { describe, expect, test } from "vitest";
import { billedModules, graceExpired, moduleChanges, moduleStatusFor, nextPastDueSince } from "./state";

const now = new Date("2027-01-20T10:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

describe("05-pagos §5 · estado de los módulos según Stripe", () => {
  test("PLT-07: active y trialing → ACTIVE; past_due → PAST_DUE; unpaid → SUSPENDED; canceled → CANCELED", () => {
    expect(moduleStatusFor("active", null, now)).toBe("ACTIVE");
    expect(moduleStatusFor("trialing", null, now)).toBe("ACTIVE");
    expect(moduleStatusFor("past_due", daysAgo(3), now)).toBe("PAST_DUE");
    expect(moduleStatusFor("incomplete", daysAgo(1), now)).toBe("PAST_DUE");
    expect(moduleStatusFor("unpaid", daysAgo(1), now)).toBe("SUSPENDED");
    expect(moduleStatusFor("canceled", null, now)).toBe("CANCELED");
  });

  test("BILL-09: 15 días en PAST_DUE → SUSPENDED; 14 días justos, aún no", () => {
    expect(moduleStatusFor("past_due", daysAgo(15), now)).toBe("SUSPENDED");
    expect(graceExpired(daysAgo(14), now)).toBe(false);
    expect(moduleStatusFor("past_due", daysAgo(14), now)).toBe("PAST_DUE");
  });

  test("BILL-09: el impago guarda la fecha del primer fallo y pagar la limpia", () => {
    expect(nextPastDueSince("past_due", null, now)).toEqual(now);
    expect(nextPastDueSince("past_due", daysAgo(5), now)).toEqual(daysAgo(5));
    expect(nextPastDueSince("active", daysAgo(5), now)).toBeNull();
  });

  test("BILL-05: pack_monthly paga los tres módulos", () => {
    expect(billedModules([{ lookupKey: "pack_monthly" }])).toEqual(["SITE", "MENU", "RESERVATIONS"]);
    expect(billedModules([{ lookupKey: "menu_monthly" }, { lookupKey: "site_setup" }])).toEqual(["MENU"]);
  });

  test("BILL-09: un override del superadmin prevalece; lo que ya no se paga pasa a CANCELED", () => {
    const rows = [
      { module: "SITE" as const, status: "ACTIVE" as const, overrideReason: null },
      { module: "MENU" as const, status: "SUSPENDED" as const, overrideReason: "Fraude" },
    ];
    expect(moduleChanges(rows, ["MENU", "RESERVATIONS"], "ACTIVE")).toEqual([
      { module: "SITE", status: "CANCELED" },
      { module: "RESERVATIONS", status: "ACTIVE" },
    ]);
  });
});
