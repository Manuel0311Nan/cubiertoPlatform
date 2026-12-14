import { describe, expect, test } from "vitest";
import { createZip, type ZipEntry } from "./zip";

/**
 * CRC-32 (IEEE 802.3) escrito aquí a propósito: `zip.ts` usa `zlib.crc32` y comprobarlo con la
 * misma función no probaría nada.
 */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function referenceCrc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Lee las entradas a partir del directorio central, como hace un descompresor, y comprueba la
 * integridad (firmas, tamaños y CRC, y que la cabecera local coincide con la central). No se usa
 * `unzip`: no está en Windows fuera de Git Bash, y el de Git for Windows (UnZip 6.00) ignora el
 * bit UTF-8 y escribe "señorío" con otra codificación, aunque el ZIP sea correcto.
 */
function readZip(zip: Buffer): { entries: ZipEntry[]; utf8: boolean[] } {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let pos = zip.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  const utf8: boolean[] = [];
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(pos)).toBe(0x02014b50);
    const flags = zip.readUInt16LE(pos + 8);
    const method = zip.readUInt16LE(pos + 10);
    const crc = zip.readUInt32LE(pos + 16);
    const compressedSize = zip.readUInt32LE(pos + 20);
    const size = zip.readUInt32LE(pos + 24);
    const nameLength = zip.readUInt16LE(pos + 28);
    const extraLength = zip.readUInt16LE(pos + 30);
    const commentLength = zip.readUInt16LE(pos + 32);
    const localOffset = zip.readUInt32LE(pos + 42);
    const name = zip.subarray(pos + 46, pos + 46 + nameLength).toString("utf8");

    expect(method).toBe(0); // stored: los PNG y SVG no ganan comprimiéndose
    expect(compressedSize).toBe(size);

    expect(zip.readUInt32LE(localOffset)).toBe(0x04034b50);
    expect(zip.readUInt16LE(localOffset + 6)).toBe(flags);
    expect(zip.readUInt32LE(localOffset + 14)).toBe(crc);
    expect(zip.readUInt32LE(localOffset + 18)).toBe(compressedSize);
    expect(zip.readUInt32LE(localOffset + 22)).toBe(size);
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    expect(zip.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString("utf8")).toBe(
      name,
    );
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = zip.subarray(dataStart, dataStart + size);
    expect(referenceCrc32(data)).toBe(crc);

    entries.push({ name, data });
    utf8.push((flags & 0x0800) !== 0);
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, utf8 };
}

describe("MENU-08: ZIP con todas las imágenes", () => {
  test("MENU-08: el ZIP es válido y devuelve los mismos archivos con sus nombres", () => {
    const entries = [
      { name: "casa-brezo-qr-general.svg", data: Buffer.from("<svg/>") },
      { name: "casa-brezo-qr-mesa-señorío.png", data: Buffer.from([0, 1, 2, 255]) },
    ];
    const zip = createZip(entries, new Date(Date.UTC(2026, 11, 4, 10, 30)));

    expect(referenceCrc32(Buffer.from("123456789"))).toBe(0xcbf43926); // valor de control del CRC-32
    const read = readZip(zip);
    expect(read.entries).toEqual(entries);
    expect(read.utf8).toEqual([true, true]);
  });
});
