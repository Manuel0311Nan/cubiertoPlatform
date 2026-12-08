import { requireSuperadmin } from "@/modules/identity/session";
import { exportCustomer } from "@/modules/privacy/application/subjects";

type Params = Promise<{ tenantId: string; customerId: string }>;

/**
 * PLT-10 · Descarga en JSON de los datos de un comensal en un local (derecho de acceso y
 * portabilidad). Solo superadmin; queda en la auditoría. Sin caché: son datos personales.
 */
export async function GET(_request: Request, { params }: { params: Params }) {
  const session = await requireSuperadmin();
  const { tenantId, customerId } = await params;
  const data = await exportCustomer(tenantId, customerId, session.user.id);
  if (!data) return new Response("Not found", { status: 404 });
  return Response.json(data, {
    headers: {
      "Content-Disposition": `attachment; filename="comensal-${customerId}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
