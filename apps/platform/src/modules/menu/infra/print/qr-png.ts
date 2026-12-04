import QRCode from "qrcode";
import { QUIET_ZONE } from "../../domain/qr";

/**
 * MENU-08: PNG del QR, negro sobre blanco y con su margen. 1.200 px de lado: da para una
 * tarjeta de 10 cm a 300 ppp o para un cartel. Mismo nivel de corrección que el SVG y el PDF.
 */
export function qrPng(text: string): Promise<Buffer> {
  return QRCode.toBuffer(text, { type: "png", errorCorrectionLevel: "M", margin: QUIET_ZONE, width: 1200, color: { dark: "#000000", light: "#ffffff" } });
}
