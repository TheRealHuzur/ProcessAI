// Modul Modellierung im Kundenportal: Prozessregister mit Ordnern (höchstens drei Ebenen), Speichern mit
// Versionen, Trennung der Mandanten, Ausblenden statt Löschen, Handbuch aus dem gespeicherten Modell.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { erstellePortal } from "../portal/server.js";
import { oeffnePortalDatenbank } from "../portal/db.js";
import { MODULE } from "../portal/module/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODELL = fs.readFileSync(path.join(__dirname, "fixtures", "teilprozesse.bpmn"), "utf8");
const API = "/api/m/modellierung";

let server;
let basis;
let tmp;
let db;

function client() {
  const cookies = new Map();
  return async function anfrage(pfad, { method = "GET", body } = {}) {
    const h = {};
    if (cookies.size) h.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(`${basis}${pfad}`, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const [k, ...v] = kv.split("=");
      if (v.join("=")) cookies.set(k, v.join("="));
      else cookies.delete(k);
    }
    const typ = res.headers.get("content-type") || "";
    const daten = typ.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, daten, headers: res.headers };
  };
}

const admin = client();
const amtA = client();
const amtB = client();
let idA;
let idB;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "modellierung-"));
  db = oeffnePortalDatenbank(tmp, MODULE);
  const config = { dataDir: tmp, sessionSecret: "test-geheim", adminPasswort: "admin-geheim", sitzungTage: 1 };
  const app = erstellePortal({ db, config, module: MODULE });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  basis = `http://127.0.0.1:${server.address().port}`;

  await admin("/api/verwaltung/anmelden", { method: "POST", body: { passwort: "admin-geheim" } });
  idA = (await admin("/api/verwaltung/mandanten", { method: "POST", body: { name: "Stadt A", benutzername: "stadt-a", passwort: "passwort-a1" } })).daten.mandant.id;
  idB = (await admin("/api/verwaltung/mandanten", { method: "POST", body: { name: "Kreis B", benutzername: "kreis-b", passwort: "passwort-b1" } })).daten.mandant.id;
  await amtA("/api/anmelden", { method: "POST", body: { benutzername: "stadt-a", passwort: "passwort-a1" } });
  await amtB("/api/anmelden", { method: "POST", body: { benutzername: "kreis-b", passwort: "passwort-b1" } });
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("Ohne Freischaltung weder Schnittstelle noch Seite", async () => {
  assert.equal((await amtA(`${API}/register`)).status, 403);
  assert.equal((await amtA("/m/modellierung/")).status, 302);
  assert.equal((await client()(`${API}/register`)).status, 401);
  for (const id of [idA, idB]) {
    assert.equal((await admin(`/api/verwaltung/mandanten/${id}/module/modellierung`, { method: "PUT", body: { an: true } })).status, 200);
  }
  const register = await amtA(`${API}/register`);
  assert.equal(register.status, 200);
  assert.deepEqual(register.daten, { ordner: [], prozesse: [], maxTiefe: 3 });
  assert.equal((await amtA("/m/modellierung/")).status, 200);
});

test("Baustein Modellierung wird ohne Anmeldung ausgeliefert (nur Code)", async () => {
  for (const datei of ["editor.js", "wissen.js", "arbeitsflaeche.js", "register.js", "arbeitsflaeche.css", "vendor/bpmn-js/bpmn-modeler.production.min.js"]) {
    assert.equal((await client()(`/kern/modellierung/${datei}`)).status, 200, datei);
  }
  assert.equal((await client()("/kern/modellierung/gibtsnicht.js")).status, 404);
});

let ordner1;
let ordner2;
let ordner3;

test("Ordner höchstens drei Ebenen tief, Namen je Ebene eindeutig", async () => {
  const o1 = await amtA(`${API}/ordner`, { method: "POST", body: { name: "Ebene eins" } });
  assert.equal(o1.status, 201);
  ordner1 = o1.daten.ordner.id;
  ordner2 = (await amtA(`${API}/ordner`, { method: "POST", body: { name: "Ebene zwei", elternId: ordner1 } })).daten.ordner.id;
  ordner3 = (await amtA(`${API}/ordner`, { method: "POST", body: { name: "Ebene drei", elternId: ordner2 } })).daten.ordner.id;
  const vier = await amtA(`${API}/ordner`, { method: "POST", body: { name: "Ebene vier", elternId: ordner3 } });
  assert.equal(vier.status, 400);
  assert.match(vier.daten.fehler, /3 Ebenen/);
  assert.equal((await amtA(`${API}/ordner`, { method: "POST", body: { name: "EBENE EINS" } })).status, 409);
  // Gleicher Name unter anderem Elternordner ist erlaubt
  assert.equal((await amtA(`${API}/ordner`, { method: "POST", body: { name: "Ebene drei", elternId: ordner1 } })).status, 201);
  assert.equal((await amtA(`${API}/ordner`, { method: "POST", body: { name: "  " } })).status, 400);
  const umbenannt = await amtA(`${API}/ordner/${ordner1}`, { method: "PATCH", body: { name: "Erste Ebene" } });
  assert.equal(umbenannt.daten.ordner.name, "Erste Ebene");
  const { ordner } = (await amtA(`${API}/register`)).daten;
  assert.equal(ordner.length, 4);
  assert.equal(ordner.find((o) => o.id === ordner3).elternId, ordner2);
});

let prozessId;

test("Speichern legt den Prozess an und jedes weitere Speichern eine neue Version", async () => {
  const erst = await amtA(`${API}/prozesse`, { method: "POST", body: { name: "Rechnung bezahlen", beschreibung: "Von der Rechnung bis zur Zahlung.", ordnerId: ordner3, bpmnXml: MODELL } });
  assert.equal(erst.status, 201);
  assert.equal(erst.daten.prozess.version, 1);
  prozessId = erst.daten.prozess.id;
  const zweit = await amtA(`${API}/prozesse`, { method: "POST", body: { prozessId, name: "Rechnung bezahlen", beschreibung: "Kurz.\nZweite Zeile.", ordnerId: ordner2, bpmnXml: MODELL } });
  assert.equal(zweit.status, 200);
  assert.equal(zweit.daten.prozess.version, 2);
  const register = (await amtA(`${API}/register`)).daten;
  assert.deepEqual(register.prozesse.map((p) => [p.name, p.beschreibung, p.ordnerId]), [["Rechnung bezahlen", "Kurz.\nZweite Zeile.", ordner2]]);
  const geladen = (await amtA(`${API}/prozesse/${prozessId}`)).daten.prozess;
  assert.equal(geladen.version, 2);
  assert.equal(geladen.bpmnXml, MODELL);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mo_versionen WHERE prozess_id = ?").get(prozessId).n, 2);
});

test("Speichern prüft Name, Beschreibung, Ordner und Modell", async () => {
  const basisDaten = { name: "X", beschreibung: "", ordnerId: null, bpmnXml: MODELL };
  assert.equal((await amtA(`${API}/prozesse`, { method: "POST", body: { ...basisDaten, name: " " } })).status, 400);
  assert.equal((await amtA(`${API}/prozesse`, { method: "POST", body: { ...basisDaten, beschreibung: "x".repeat(301) } })).status, 400);
  assert.equal((await amtA(`${API}/prozesse`, { method: "POST", body: { ...basisDaten, bpmnXml: "<kein>bpmn" } })).status, 400);
  assert.equal((await amtA(`${API}/prozesse`, { method: "POST", body: { ...basisDaten, bpmnXml: "<?xml version=\"1.0\"?><foo/>" } })).status, 400);
  assert.equal((await amtA(`${API}/prozesse`, { method: "POST", body: { ...basisDaten, ordnerId: "gibtsnicht" } })).status, 404);
  assert.equal((await amtA(`${API}/prozesse`, { method: "POST", body: { ...basisDaten, prozessId: "gibtsnicht" } })).status, 404);
});

test("Mandant B sieht und ändert nichts von Mandant A", async () => {
  assert.deepEqual((await amtB(`${API}/register`)).daten, { ordner: [], prozesse: [], maxTiefe: 3 });
  assert.equal((await amtB(`${API}/prozesse/${prozessId}`)).status, 404);
  assert.equal((await amtB(`${API}/prozesse/${prozessId}/handbuch`)).status, 404);
  assert.equal((await amtB(`${API}/prozesse/${prozessId}`, { method: "DELETE" })).status, 404);
  assert.equal((await amtB(`${API}/prozesse`, { method: "POST", body: { prozessId, name: "Übernahme", bpmnXml: MODELL } })).status, 404);
  assert.equal((await amtB(`${API}/prozesse`, { method: "POST", body: { name: "Fremder Ordner", ordnerId: ordner1, bpmnXml: MODELL } })).status, 404);
  assert.equal((await amtB(`${API}/ordner`, { method: "POST", body: { name: "Unter A", elternId: ordner1 } })).status, 404);
  assert.equal((await amtB(`${API}/ordner/${ordner1}`, { method: "PATCH", body: { name: "Gekapert" } })).status, 404);
  assert.equal((await amtB(`${API}/ordner/${ordner3}`, { method: "DELETE" })).status, 404);
  assert.equal((await amtA(`${API}/prozesse/${prozessId}`)).daten.prozess.name, "Rechnung bezahlen");
});

test("Handbuch aus der neuesten gespeicherten Version", async () => {
  const pdf = await amtA(`${API}/prozesse/${prozessId}/handbuch`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(pdf.daten.subarray(0, 5).toString("latin1"), "%PDF-");
  const eintrag = db.prepare("SELECT details FROM protokoll WHERE modul_id = 'modellierung' AND aktion = 'handbuch erstellt'").get();
  assert.match(eintrag.details, /Rechnung bezahlen \(Version 2\)/);
});

test("Nur leere Ordner lassen sich löschen", async () => {
  // ordner2 enthält ordner3 und den Prozess
  assert.equal((await amtA(`${API}/ordner/${ordner2}`, { method: "DELETE" })).status, 409);
  const leer = await amtA(`${API}/ordner/${ordner3}`, { method: "DELETE" });
  assert.equal(leer.status, 200);
  const imOrdner = await amtA(`${API}/ordner/${ordner2}`, { method: "DELETE" });
  assert.equal(imOrdner.status, 409);
  assert.match(imOrdner.daten.fehler, /Prozesse/);
});

test("Löschen blendet den Prozess nur aus; die Verwaltung sieht ihn weiter", async () => {
  assert.equal((await amtA(`${API}/prozesse/${prozessId}`, { method: "DELETE" })).status, 200);
  assert.deepEqual((await amtA(`${API}/register`)).daten.prozesse, []);
  assert.equal((await amtA(`${API}/prozesse/${prozessId}`)).status, 404);
  // Danach ist der Ordner leer und darf weg; der ausgeblendete Prozess bleibt erhalten
  assert.equal((await amtA(`${API}/ordner/${ordner2}`, { method: "DELETE" })).status, 200);
  const liste = (await admin("/api/verwaltung/m/modellierung/prozesse")).daten.prozesse;
  const p = liste.find((x) => x.id === prozessId);
  assert.ok(p.geloescht);
  assert.equal(p.versionen, 2);
  assert.equal(p.organisation, "Stadt A");
  const xml = await admin(`/api/verwaltung/m/modellierung/prozesse/${prozessId}/xml`);
  assert.equal(xml.status, 200);
  assert.equal(xml.daten.toString("utf8"), MODELL);
  assert.equal((await amtA(`/api/verwaltung/m/modellierung/prozesse`)).status, 401);
});
