/**
 * BILL-02 · Formato del NIF español antes de mandarlo a Stripe: DNI (8 cifras y letra), NIE
 * (X, Y o Z, 7 cifras y letra) o NIF de sociedad (letra, 7 cifras y control). Comprueba el dígito
 * o la letra de control; no comprueba que el NIF exista (eso lo hace la Agencia Tributaria).
 */

const DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";
const CIF_CONTROL_LETTERS = "JABCDEFGHI";

/** Quita espacios, guiones y puntos y pasa a mayúsculas: " b-12.345.678 " → "B12345678". */
export function normalizeTaxId(value: string): string {
  return value.replace(/[\s.\-]/g, "").toUpperCase();
}

function isValidDni(value: string): boolean {
  const match = /^(\d{8})([A-Z])$/.exec(value);
  return match !== null && DNI_LETTERS[Number(match[1]) % 23] === match[2];
}

function isValidNie(value: string): boolean {
  const match = /^([XYZ])(\d{7})([A-Z])$/.exec(value);
  if (!match) return false;
  const prefix = String("XYZ".indexOf(match[1]!));
  return DNI_LETTERS[Number(prefix + match[2]) % 23] === match[3];
}

function isValidCif(value: string): boolean {
  const match = /^([ABCDEFGHJKLMNPQRSUVW])(\d{7})([0-9A-J])$/.exec(value);
  if (!match) return false;
  const [, letter, digits, control] = match as unknown as [string, string, string, string];
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const n = Number(digits[i]);
    if (i % 2 === 0) {
      const doubled = n * 2;
      sum += Math.floor(doubled / 10) + (doubled % 10);
    } else {
      sum += n;
    }
  }
  const check = (10 - (sum % 10)) % 10;
  // Entidades sin ánimo de lucro, organismos y no residentes llevan letra; sociedades anónimas y limitadas, número.
  if ("PQRSNW".includes(letter)) return control === CIF_CONTROL_LETTERS[check];
  if ("ABEH".includes(letter)) return control === String(check);
  return control === String(check) || control === CIF_CONTROL_LETTERS[check];
}

export function isValidSpanishTaxId(value: string): boolean {
  const normalized = normalizeTaxId(value);
  return isValidDni(normalized) || isValidNie(normalized) || isValidCif(normalized);
}
