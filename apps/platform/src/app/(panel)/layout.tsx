import type { Metadata, Viewport } from "next";
import { installableMetadata, installableViewport } from "@/ui/panel/installable-metadata";
import { RegisterServiceWorker } from "@/ui/panel/installable";

export const metadata: Metadata = installableMetadata;
export const viewport: Viewport = installableViewport;

/** PLT-12: todo `/panel/**` se puede instalar como app y enseña "Sin conexión" sin red. */
export default function InstallablePanelLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <RegisterServiceWorker />
      {children}
    </>
  );
}
