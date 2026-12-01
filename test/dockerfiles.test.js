// Jedes Dockerfile muss alle Ordner kopieren, aus denen sein Startpunkt (mittelbar) importiert.
// Anlass: 24.11.2026 fehlte kern/ im Dockerfile des ProzessPiloten, das Deployment brach ab.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Alle lokalen Dateien, die von start aus über relative Importe erreicht werden
function erreichbar(start) {
  const gesehen = new Set();
  const offen = [path.join(ROOT, start)];
  while (offen.length) {
    const datei = offen.pop();
    if (gesehen.has(datei)) continue;
    gesehen.add(datei);
    const text = fs.readFileSync(datei, "utf8");
    for (const [, ziel] of text.matchAll(/(?:import|export)\s[^"']*?["'](\.{1,2}\/[^"']+)["']|import\s+["'](\.{1,2}\/[^"']+)["']/g).map((m) => [m[0], m[1] || m[2]])) {
      offen.push(path.resolve(path.dirname(datei), ziel));
    }
  }
  return [...gesehen].map((d) => path.relative(ROOT, d));
}

function kopiert(dockerfile) {
  const text = fs.readFileSync(path.join(ROOT, dockerfile), "utf8");
  return [...text.matchAll(/^COPY\s+(\S+)\s+\S+$/gm)].map((m) => m[1].replace(/\/$/, ""));
}

for (const [dockerfile, start] of [["Dockerfile", "server/index.js"], ["Dockerfile.portal", "portal/server.js"]]) {
  test(`${dockerfile} kopiert alles, was ${start} braucht`, () => {
    const quellen = kopiert(dockerfile);
    const fehlt = erreichbar(start).filter((datei) => !quellen.some((q) => datei === q || datei.startsWith(`${q}/`)));
    assert.deepEqual(fehlt, []);
  });
}

test("Dockerfile.portal enthält keinen KI-Code", () => {
  assert.ok(!kopiert("Dockerfile.portal").some((q) => q === "server" || q.startsWith("server/")));
  assert.ok(!erreichbar("portal/server.js").some((d) => d.startsWith("server/")));
});

// Browser-Dateien, die Portal-Seiten unter /kern/modellierung/ oder /stil/ laden, müssen im Image liegen
// (der Import-Test oben sieht nur Server-Code)
test("Dockerfile.portal enthält alle Browser-Dateien der Portal-Seiten", () => {
  const quellen = kopiert("Dockerfile.portal");
  const seiten = ["portal/oberflaeche/index.html", ...fs.readdirSync(path.join(ROOT, "portal", "module"), { withFileTypes: true })
    .filter((d) => d.isDirectory()).map((d) => `portal/module/${d.name}/oberflaeche/index.html`)]
    .filter((s) => fs.existsSync(path.join(ROOT, s)));
  const fehlt = [];
  for (const seite of seiten) {
    const html = fs.readFileSync(path.join(ROOT, seite), "utf8");
    for (const [, adresse] of html.matchAll(/(?:src|href)="\/(kern\/modellierung\/[^"]+|stil\/[^"]+)"/g)) {
      const datei = adresse.startsWith("stil/") ? `kern/${adresse}` : adresse;
      if (!fs.existsSync(path.join(ROOT, datei)) || !quellen.some((q) => datei === q || datei.startsWith(`${q}/`))) fehlt.push(`${seite}: ${datei}`);
    }
  }
  assert.deepEqual(fehlt, []);
});
