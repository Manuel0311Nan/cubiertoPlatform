import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { createZip } from "./zip";

describe("MENU-08: ZIP con todas las imágenes", () => {
  test("MENU-08: el ZIP se abre con unzip y devuelve los mismos archivos", () => {
    const entries = [
      { name: "casa-brezo-qr-general.svg", data: Buffer.from("<svg/>") },
      { name: "casa-brezo-qr-mesa-señorío.png", data: Buffer.from([0, 1, 2, 255]) },
    ];
    const dir = mkdtempSync(join(tmpdir(), "qr-zip-"));
    try {
      const file = join(dir, "codigos.zip");
      writeFileSync(file, createZip(entries, new Date(Date.UTC(2026, 11, 4, 10, 30))));
      execFileSync("unzip", ["-q", "-t", file]);
      execFileSync("unzip", ["-q", file, "-d", join(dir, "out")]);
      for (const entry of entries) expect(readFileSync(join(dir, "out", entry.name))).toEqual(entry.data);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
