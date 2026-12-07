import { requireSuperadmin } from "@/modules/identity/session";
import { exportUser } from "@/modules/privacy/application/subjects";

type Params = Promise<{ userId: string }>;

/** PLT-10 · Descarga en JSON de los datos de un usuario del panel. Solo superadmin; queda en la auditoría. */
export async function GET(_request: Request, { params }: { params: Params }) {
  const session = await requireSuperadmin();
  const { userId } = await params;
  const data = await exportUser(userId, session.user.id);
  if (!data) return new Response("Not found", { status: 404 });
  return Response.json(data, {
    headers: {
      "Content-Disposition": `attachment; filename="usuario-${userId}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
