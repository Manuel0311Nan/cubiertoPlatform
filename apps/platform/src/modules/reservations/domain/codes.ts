import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";

/** Sin 0/O, 1/I/L ni 5/S: un código que se dicta por teléfono sin confusiones. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRTUVWXYZ2346789";

/** RES-02: código de reserva de 6 caracteres legibles ("K7M2QX"), único por local. */
export function generateReservationCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** Token aleatorio que nadie conoce, para reservas sin enlace para cancelar (walk-ins, RES-09). */
export function generateCancelToken(): string {
  return randomBytes(32).toString("base64url");
}

/** RES-06: hash del token del enlace para cancelar (el token sale de `deriveCancelToken`, domain/notices). */
export function hashCancelToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * RES-14: la IP no se guarda; solo un HMAC con un secreto del servidor, para contar peticiones sin
 * poder volver a la IP.
 */
export function hashClientKey(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(ip).digest("hex").slice(0, 32);
}
