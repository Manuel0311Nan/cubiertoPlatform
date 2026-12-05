import Link from "next/link";
import { es } from "@/i18n/es";
import { getBillingBanner } from "../application/overview";

const t = es.billing.banner;

/**
 * Aviso de cobros en lo alto del panel (BILL-03 y BILL-09). Solo para el OWNER: STAFF no ve
 * precios ni cobros (00-plataforma §3).
 */
export async function BillingBanner({ tenantId, isOwner }: { tenantId: string; isOwner: boolean }) {
  if (!isOwner) return null;
  const banner = await getBillingBanner(tenantId);
  if (!banner) return null;

  const text =
    banner.kind === "PAYMENT_PENDING" ? t.pending : banner.kind === "PAST_DUE" ? t.pastDue(banner.suspendsAt) : t.suspended;
  const payUrl = banner.kind === "PAYMENT_PENDING" ? null : banner.payUrl;
  const tone = banner.kind === "PAYMENT_PENDING" ? "border-saffron bg-[#fdf3dc]" : "border-tomato bg-tomato-soft text-tomato-ink";

  return (
    <div role="status" className={`mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border-2 p-3 text-sm leading-snug ${tone}`}>
      <p className="min-w-[14rem] flex-1 font-[650]">{text}</p>
      {payUrl ? (
        <a href={payUrl} className="btn btn-primary min-h-11 px-4 text-sm">
          {t.payNow}
        </a>
      ) : (
        <Link href="/panel/ajustes/plan" className="btn min-h-11 px-4 text-sm">
          {t.pendingCta}
        </Link>
      )}
    </div>
  );
}
