import type { Metadata, Viewport } from "next";

/**
 * PLT-12: metadatos del panel instalable. Los llevan solo la entrada y el panel: la carta, las
 * reservas y la página del local son del comensal y no ofrecen instalar el panel.
 */
export const installableMetadata: Pick<Metadata, "manifest" | "appleWebApp"> = {
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Cubierto", statusBarStyle: "default" },
};

/** Color de la barra del sistema con la app instalada: el verde botella del icono. */
export const installableViewport: Viewport = { themeColor: "#1d4a3a" };
