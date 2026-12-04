import { describe, expect, test } from "vitest";
import { isGoogleReviewUrl } from "@/modules/venue/domain/venue-details";
import {
  canCancelOnline,
  dailyTargets,
  deriveCancelToken,
  needsReminder,
  needsReviewRequest,
  reminderEventId,
  signReviewOptOut,
  verifyReviewOptOut,
  type ReviewCandidate,
} from "./notices";

const now = new Date("2026-12-17T08:00:00Z");
const startsAt = new Date("2026-12-18T13:00:00Z");

describe("RES-05 · recordatorio", () => {
  test("RES-05: solo CONFIRMED y reservadas con 24 h o más de antelación", () => {
    expect(needsReminder({ status: "CONFIRMED", startsAt, createdAt: new Date("2026-12-10T10:00:00Z") })).toBe(true);
    expect(needsReminder({ status: "CONFIRMED", startsAt, createdAt: new Date("2026-12-17T13:00:00Z") })).toBe(true);
    expect(needsReminder({ status: "CONFIRMED", startsAt, createdAt: new Date("2026-12-17T13:00:01Z") })).toBe(false);
    expect(needsReminder({ status: "PENDING", startsAt, createdAt: new Date("2026-12-10T10:00:00Z") })).toBe(false);
    expect(needsReminder({ status: "CANCELLED_BY_CUSTOMER", startsAt, createdAt: new Date("2026-12-10T10:00:00Z") })).toBe(false);
  });

  test("RES-05: el id del evento es fijo por reserva (dos crons no crean dos recordatorios)", () => {
    expect(reminderEventId("abc")).toBe(reminderEventId("abc"));
    expect(reminderEventId("abc")).not.toBe(reminderEventId("abd"));
  });

  test("RES-05/RES-19: mañana para recordatorios y ayer para reseñas, también a fin de año", () => {
    expect(dailyTargets("2026-12-31")).toEqual({ reminderDate: "2027-01-01", reviewDate: "2026-12-30" });
  });
});

describe("RES-06 · cancelar", () => {
  test("RES-06: hasta el límite antes de la hora se puede; después, no", () => {
    expect(canCancelOnline({ status: "CONFIRMED", startsAt }, 120, new Date("2026-12-18T11:00:00Z"))).toBe(true);
    expect(canCancelOnline({ status: "CONFIRMED", startsAt }, 120, new Date("2026-12-18T11:00:01Z"))).toBe(false);
    expect(canCancelOnline({ status: "PENDING", startsAt }, 0, now)).toBe(true);
    expect(canCancelOnline({ status: "SEATED", startsAt }, 0, now)).toBe(false);
    expect(canCancelOnline({ status: "CANCELLED_BY_VENUE", startsAt }, 0, now)).toBe(false);
  });

  test("RES-06: el token depende del local y del código, y no se puede adivinar sin el secreto", () => {
    const token = deriveCancelToken("secreto", "tenant-a", "K7M2QX");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(deriveCancelToken("secreto", "tenant-a", "K7M2QX")).toBe(token);
    expect(deriveCancelToken("secreto", "tenant-b", "K7M2QX")).not.toBe(token);
    expect(deriveCancelToken("otro", "tenant-a", "K7M2QX")).not.toBe(token);
  });
});

describe("RES-19 · email de reseña", () => {
  const candidate = (over: Partial<ReviewCandidate> = {}, customer: Partial<ReviewCandidate["customer"]> = {}): ReviewCandidate => ({
    status: "COMPLETED",
    reviewRequestedAt: null,
    ...over,
    customer: { email: "ana@correo.test", reviewEmailOptOutAt: null, lastReviewRequestAt: null, anonymizedAt: null, ...customer },
  });

  test("RES-19: a quien vino (SEATED o COMPLETED) con email", () => {
    expect(needsReviewRequest(candidate(), now)).toBe(true);
    expect(needsReviewRequest(candidate({ status: "SEATED" }), now)).toBe(true);
  });

  test("RES-19: una reserva NO_SHOW o cancelada no recibe el email", () => {
    expect(needsReviewRequest(candidate({ status: "NO_SHOW" }), now)).toBe(false);
    expect(needsReviewRequest(candidate({ status: "CANCELLED_BY_CUSTOMER" }), now)).toBe(false);
    expect(needsReviewRequest(candidate({ status: "CONFIRMED" }), now)).toBe(false);
  });

  test("RES-19: un cliente con email de reseña hace 30 días no recibe otro; a los 90, sí", () => {
    expect(needsReviewRequest(candidate({}, { lastReviewRequestAt: new Date(now.getTime() - 30 * 86_400_000) }), now)).toBe(false);
    expect(needsReviewRequest(candidate({}, { lastReviewRequestAt: new Date(now.getTime() - 90 * 86_400_000) }), now)).toBe(true);
  });

  test("RES-19: con reviewEmailOptOutAt, sin email, anonimizado o ya pedido en esa reserva no se envía", () => {
    expect(needsReviewRequest(candidate({}, { reviewEmailOptOutAt: now }), now)).toBe(false);
    expect(needsReviewRequest(candidate({}, { email: null }), now)).toBe(false);
    expect(needsReviewRequest(candidate({}, { anonymizedAt: now }), now)).toBe(false);
    expect(needsReviewRequest(candidate({ reviewRequestedAt: now }), now)).toBe(false);
  });

  test("RES-19: el enlace de baja solo vale para su cliente y su local", () => {
    const token = signReviewOptOut("secreto", "tenant-a", "cust_123");
    expect(verifyReviewOptOut("secreto", "tenant-a", token)).toBe("cust_123");
    expect(verifyReviewOptOut("secreto", "tenant-b", token)).toBeNull();
    expect(verifyReviewOptOut("otro", "tenant-a", token)).toBeNull();
    const [, signature] = token.split(".");
    expect(verifyReviewOptOut("secreto", "tenant-a", `${Buffer.from("cust_999").toString("base64url")}.${signature}`)).toBeNull();
    expect(verifyReviewOptOut("secreto", "tenant-a", "basura")).toBeNull();
  });

  test("RES-19: el enlace de reseñas tiene que ser https y de Google", () => {
    expect(isGoogleReviewUrl("https://g.page/r/CasaBrezo/review")).toBe(true);
    expect(isGoogleReviewUrl("https://search.google.com/local/writereview?placeid=ChIJ123")).toBe(true);
    expect(isGoogleReviewUrl("https://maps.app.goo.gl/abc123")).toBe(true);
    expect(isGoogleReviewUrl("http://g.page/r/CasaBrezo/review")).toBe(false);
    expect(isGoogleReviewUrl("https://g.page.evil.test/r/x")).toBe(false);
    expect(isGoogleReviewUrl("https://google.com.evil.test/x")).toBe(false);
    expect(isGoogleReviewUrl("no es un enlace")).toBe(false);
  });
});
