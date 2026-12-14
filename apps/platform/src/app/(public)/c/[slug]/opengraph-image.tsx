import { ImageResponse } from "next/og";
import { es } from "@/i18n/es";
import { resolvePublicMenuTenant } from "@/modules/menu/application/public-menu";

/** Imagen al compartir el enlace de la carta (WhatsApp, redes): el nombre del local en grande. */
export const alt = "Carta del local";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const revalidate = 3600;

const SYMBOL = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9Ii01IDAgMTEwIDExMCI+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjExIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik05NC41LDU0IFYxOS41IEExNCwxNCAwIDAgMCA4MC41LDUuNSBIMTkuNSBBMTQsMTQgMCAwIDAgNS41LDE5LjUgVjkwLjUgQTE0LDE0IDAgMCAwIDE5LjUsMTA0LjUgSDMzIEExNCwxNCAwIDAgMCA0Nyw5MC41IFY2MiIvPjwvZz48ZyBmaWxsPSIjRkZGRkZGIj48cmVjdCB4PSIzNCIgeT0iMjYiIHdpZHRoPSI2IiBoZWlnaHQ9IjIwIiByeD0iMS42Ii8+PHJlY3QgeD0iNDQuMjUiIHk9IjI2IiB3aWR0aD0iNiIgaGVpZ2h0PSIyMCIgcng9IjEuNiIvPjxyZWN0IHg9IjU0LjUiIHk9IjI2IiB3aWR0aD0iNiIgaGVpZ2h0PSIyMCIgcng9IjEuNiIvPjxwYXRoIGQ9Ik0zNCw0MiBINjAuNSBWNDcgQzYwLjUsNTQuNSA1Ni41LDU4LjYgNTIuNSw2MSBWNjQgSDQxLjUgVjYxIEMzNy41LDU4LjYgMzQsNTQuNSAzNCw0NyBaIi8+PC9nPjxwYXRoIGZpbGw9IiNGRkZGRkYiIGZpbGwtcnVsZT0iZXZlbm9kZCIgZD0iTTYxLjUsOTAuNSBBMTksMTkgMCAwIDEgODAuNSw3MS41IEg5Ny42IEEyLjQsMi40IDAgMCAxIDEwMC4wLDczLjkgVjkxLjAgQTE5LDE5IDAgMCAxIDgxLjAsMTEwLjAgSDYzLjkgQTIuNCwyLjQgMCAwIDEgNjEuNSwxMDcuNiBaIE03My41LDkxLjEgQTcuNiw3LjYgMCAwIDEgODEuMSw4My41IEg4Ny4wIEExLDEgMCAwIDEgODguMCw4NC41IFY5MC40IEE3LjYsNy42IDAgMCAxIDgwLjQsOTguMCBINzQuNSBBMSwxIDAgMCAxIDczLjUsOTcuMCBaIi8+PC9zdmc+Cg==";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const tenant = await resolvePublicMenuTenant(slug);
  const name = tenant?.name ?? "Cubierto";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#2B2118", color: "#FBFAF6" }}>
        <div style={{ display: "flex", fontSize: 40, color: "#E8D9BC" }}>{es.publicMenu.ogKicker}</div>
        <div style={{ display: "flex", fontSize: name.length > 24 ? 84 : 104, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2 }}>{name}</div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 34, color: "#E8D9BC" }}>{es.publicMenu.ogSubtitle}</div>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 30, color: "#E8D9BC" }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse (next/og) solo admite <img>, no next/image */}
            <img src={SYMBOL} width={48} height={48} alt="" />
            cubierto
          </div>
        </div>
      </div>
    ),
    size,
  );
}
