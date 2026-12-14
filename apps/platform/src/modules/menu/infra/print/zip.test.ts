import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { createZip, type ZipEntry } from "./zip";

/**
 * Lee las entradas a partir del directorio central, como hace un descompresor. Los nombres se
 * comprueban aquí y no extrayendo con `unzip`: el de Git for Windows (UnZip 6.00) ignora el bit
 * UTF-8 y escribe "señorío" con otra codificación, aunque el ZIP sea correcto.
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
    const size = zip.readUInt32LE(pos + 24);
    const nameLength = zip.readUInt16LE(pos + 28);
    const extraLength = zip.readUInt16LE(pos + 30);
    const commentLength = zip.readUInt16LE(pos + 32);
    const localOffset = zip.readUInt32LE(pos + 42);
    const name = zip.subarray(pos + 46, pos + 46 + nameLength).toString("utf8");

    expect(zip.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;

    entries.push({ name, data: zip.subarray(dataStart, dataStart + size) });
    utf8.push((flags & 0x0800) !== 0);
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, utf8 };
}

describe("MENU-08: ZIP con todas las imágenes", () => {
  test("MENU-08: el ZIP es válido para unzip y devuelve los mismos archivos con sus nombres", () => {
    const entries = [
      { name: "casa-brezo-qr-general.svg", data: Buffer.from("<svg/>") },
      { name: "casa-brezo-qr-mesa-señorío.png", data: Buffer.from([0, 1, 2, 255]) },
    ];
    const zip = createZip(entries, new Date(Date.UTC(2026, 11, 4, 10, 30)));

    // Integridad (firmas, tamaños y CRC) según una herramienta externa.
    const dir = mkdtempSync(join(tmpdir(), "qr-zip-"));
    try {
      const file = join(dir, "codigos.zip");
      writeFileSync(file, zip);
      execFileSync("unzip", ["-q", "-t", file]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const read = readZip(zip);
    expect(read.entries).toEqual(entries);
    expect(read.utf8).toEqual([true, true]);
  });
});
