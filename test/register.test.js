// Prozessregister im Atelier: Ordner je Arbeitsbereich, Kurzbeschreibung und Ordner am Prozess, Migration 4
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

process.env.APP_PASSWORD = "geheim";
process.env.MCP_TOKEN = "test-token";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const xml = fs.readFileSync(path.join(__dirname, "fixtures", "teilprozesse.bpmn"), "utf8");

const { erstelleApp } = await import("../server/index.js");
const { oeffneDatenbank, MIGRATIONEN, STANDARD_BEREICH } = await import("../server/db.js");

let server;
let basis;
let tmp;
let cookie = "";

async function api(pfad, { method = "GET", body } = {}) {
  const res = await fetch(`${basis}${pfad}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return { status: res.status, json: await res.json() };
}

async function rufeMcp(name, args = {}) {
  const res = await fetch(`${basis}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "x-api-token": "test-token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
  });
  const json = await res.json();
  return { fehler: json.result.isError, text: json.result.content[0].text };
}

const register = (bereich = STANDARD_BEREICH) => api(`/api/arbeitsbereiche/${bereich}/register`);
const ordnerAnlegen = (name, elternId = null, bereich = STANDARD_BEREICH) =>
  api(`/api/arbeitsbereiche/${bereich}/ordner`, { method: "POST", body: { name, elternId } });

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pp-register-"));
  // Datenbank im Stand vor dem Register (Schema-Version 3) mit einem vorhandenen Prozess
  const alt = new DatabaseSync(path.join(tmp, "prozesspilot.db"));
  for (let i = 0; i < 3; i += 1) alt.exec(MIGRATIONEN[i]);
  alt.exec("PRAGMA user_version = 3");
  alt.prepare(`INSERT INTO prozesse (id, name, erstellt, geaendert, arbeitsbereich_id)
               VALUES ('alt-1', 'Alter Prozess', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', 'allgemein')`).run();
  alt.close();

  const db = oeffneDatenbank(tmp);
  const app = erstelleApp({ db, llm: async () => ({ content: "{}" }) });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  basis = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await api("/api/anmelden", { method: "POST", body: { passwort: "geheim" } })).status, 200);
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("Migration: vorhandene Prozesse liegen auf der obersten Ebene, ohne Kurzbeschreibung", async () => {
  const { status, json } = await register();
  assert.equal(status, 200);
  assert.deepEqual(json.ordner, []);
  assert.equal(json.maxTiefe, 3);
  assert.deepEqual(json.prozesse.map((p) => [p.id, p.name, p.beschreibung, p.ordnerId]), [["alt-1", "Alter Prozess", "", null]]);
});

test("Register nur angemeldet, unbekannter Bereich 404", async () => {
  const ohne = await fetch(`${basis}/api/arbeitsbereiche/${STANDARD_BEREICH}/register`);
  assert.equal(ohne.status, 401);
  assert.equal((await register("gibt-es-nicht")).status, 404);
  assert.equal((await ordnerAnlegen("X", null, "gibt-es-nicht")).status, 404);
});

test("Ordner anlegen, höchstens drei Ebenen, Namen je Ebene eindeutig", async () => {
  const a = await ordnerAnlegen("  Bauamt  ");
  assert.equal(a.status, 201);
  assert.equal(a.json.ordner.name, "Bauamt");
  const b = (await ordnerAnlegen("Anträge", a.json.ordner.id)).json.ordner;
  const c = (await ordnerAnlegen("Eilig", b.id)).json.ordner;
  assert.equal(c.elternId, b.id);
  const zuTief = await ordnerAnlegen("Zu tief", c.id);
  assert.equal(zuTief.status, 400);
  assert.match(zuTief.json.fehler, /3 Ebenen/);
  assert.equal((await ordnerAnlegen("bauamt")).status, 409);
  assert.equal((await ordnerAnlegen("Bauamt", b.id)).status, 201, "gleicher Name auf anderer Ebene ist erlaubt");
  assert.equal((await ordnerAnlegen("   ")).status, 400);
  assert.equal((await ordnerAnlegen("x".repeat(81))).status, 400);
});

test("Ordner gehören zu ihrem Bereich", async () => {
  const bereich = (await api("/api/arbeitsbereiche", { method: "POST", body: { name: "Webinar" } })).json;
  const fremd = (await ordnerAnlegen("Nur im Webinar", null, bereich.id)).json.ordner;
  assert.equal((await register()).json.ordner.some((o) => o.id === fremd.id), false);
  assert.equal((await ordnerAnlegen("Unter fremdem", fremd.id)).status, 404);
  assert.equal((await api(`/api/arbeitsbereiche/${STANDARD_BEREICH}/ordner/${fremd.id}`, { method: "PATCH", body: { name: "Y" } })).status, 404);
  assert.equal((await api(`/api/arbeitsbereiche/${STANDARD_BEREICH}/ordner/${fremd.id}`, { method: "DELETE" })).status, 404);
});

test("Speichern setzt Ordner und Kurzbeschreibung, ohne Angabe bleiben sie", async () => {
  const ordner = (await ordnerAnlegen("Personal")).json.ordner;
  const neu = await api("/api/prozesse", {
    method: "POST",
    body: { name: "Einstellung", beschreibung: "  Von der Stellenanzeige\r\nbis zum ersten Tag  ", ordnerId: ordner.id, arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml }
  });
  assert.equal(neu.status, 200);
  let p = (await api(`/api/prozesse/${neu.json.id}`)).json;
  assert.equal(p.ordner_id, ordner.id);
  assert.equal(p.beschreibung, "Von der Stellenanzeige\nbis zum ersten Tag");

  // Ohne ordnerId und beschreibung (z. B. über MCP) bleibt beides
  await api("/api/prozesse", { method: "POST", body: { prozessId: neu.json.id, name: "Einstellung", bpmnXml: xml } });
  p = (await api(`/api/prozesse/${neu.json.id}`)).json;
  assert.equal(p.ordner_id, ordner.id);
  assert.equal(p.beschreibung, "Von der Stellenanzeige\nbis zum ersten Tag");
  assert.equal(p.aktuell.version, 2);

  // null = oberste Ebene, leere Beschreibung löscht
  await api("/api/prozesse", { method: "POST", body: { prozessId: neu.json.id, name: "Einstellung", ordnerId: null, beschreibung: "", bpmnXml: xml } });
  p = (await api(`/api/prozesse/${neu.json.id}`)).json;
  assert.equal(p.ordner_id, null);
  assert.equal(p.beschreibung, "");

  const reg = (await register()).json;
  assert.ok(reg.prozesse.some((x) => x.id === neu.json.id && x.ordnerId === null));
});

test("Speichern mit fremdem Ordner oder zu langer Kurzbeschreibung speichert nichts", async () => {
  const bereich = (await api("/api/arbeitsbereiche")).json.find((b) => b.name === "Webinar");
  const fremd = (await register(bereich.id)).json.ordner[0];
  const vorher = (await api("/api/prozesse")).json.length;
  const falsch = await api("/api/prozesse", { method: "POST", body: { name: "Falsch", ordnerId: fremd.id, arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml } });
  assert.equal(falsch.status, 400);
  assert.match(falsch.json.fehler, /Ordner/);
  const lang = await api("/api/prozesse", { method: "POST", body: { name: "Lang", beschreibung: "x".repeat(301), bpmnXml: xml } });
  assert.equal(lang.status, 400);
  assert.equal((await api("/api/prozesse")).json.length, vorher);

  // Neuer Prozess im Webinar mit dessen Ordner geht
  const ok = await api("/api/prozesse", { method: "POST", body: { name: "Im Webinar", ordnerId: fremd.id, arbeitsbereichId: bereich.id, bpmnXml: xml } });
  assert.equal(ok.status, 200);
  assert.equal((await api(`/api/prozesse/${ok.json.id}`)).json.ordner_id, fremd.id);
});

test("Verschieben in einen anderen Bereich setzt den Prozess dort auf die oberste Ebene", async () => {
  const ordner = (await ordnerAnlegen("Zum Verschieben")).json.ordner;
  const p = (await api("/api/prozesse", { method: "POST", body: { name: "Wandert", ordnerId: ordner.id, arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml } })).json;
  const ziel = (await api("/api/arbeitsbereiche")).json.find((b) => b.name === "Webinar");
  assert.equal((await api(`/api/prozesse/${p.id}`, { method: "PATCH", body: { arbeitsbereichId: ziel.id } })).status, 200);
  const nachher = (await api(`/api/prozesse/${p.id}`)).json;
  assert.equal(nachher.arbeitsbereich_id, ziel.id);
  assert.equal(nachher.ordner_id, null);
  assert.equal(nachher.aktuell.version, 1, "Verschieben legt keine Version an");
});

test("Ordner umbenennen und nur leer löschen", async () => {
  const eltern = (await ordnerAnlegen("Finanzen")).json.ordner;
  const kind = (await ordnerAnlegen("Kasse", eltern.id)).json.ordner;
  const pfad = (id) => `/api/arbeitsbereiche/${STANDARD_BEREICH}/ordner/${id}`;

  assert.equal((await api(pfad(kind.id), { method: "PATCH", body: { name: "Stadtkasse" } })).json.ordner.name, "Stadtkasse");
  assert.equal((await api(pfad(kind.id), { method: "PATCH", body: { name: "Stadtkasse" } })).status, 200, "eigener Name bleibt erlaubt");
  await ordnerAnlegen("Haushalt", eltern.id);
  assert.equal((await api(pfad(kind.id), { method: "PATCH", body: { name: "haushalt" } })).status, 409);

  const mitUnterordner = await api(pfad(eltern.id), { method: "DELETE" });
  assert.equal(mitUnterordner.status, 409);
  assert.match(mitUnterordner.json.fehler, /enthält noch Ordner/);

  const p = (await api("/api/prozesse", { method: "POST", body: { name: "Zahlung", ordnerId: kind.id, arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml } })).json;
  const mitProzess = await api(pfad(kind.id), { method: "DELETE" });
  assert.equal(mitProzess.status, 409);
  assert.match(mitProzess.json.fehler, /noch Prozesse/);

  // Gelöschter Prozess hält den Ordner nicht mehr fest
  assert.equal((await api(`/api/prozesse/${p.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await api(pfad(kind.id), { method: "DELETE" })).status, 200);
  assert.equal((await register()).json.ordner.some((o) => o.id === kind.id), false);
});

test("MCP: Prozessliste nennt Ordner und Kurzbeschreibung", async () => {
  const ordner = (await ordnerAnlegen("Über Claude")).json.ordner;
  const p = (await api("/api/prozesse", { method: "POST", body: { name: "Claude-Test", beschreibung: "Kurz", ordnerId: ordner.id, arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml } })).json;
  const liste = await rufeMcp("prozesse_auflisten", {});
  assert.ok(!liste.fehler);
  const eintrag = JSON.parse(liste.text).prozesse.find((x) => x.id === p.id);
  assert.equal(eintrag.ordner, "Über Claude");
  assert.equal(eintrag.beschreibung, "Kurz");
});
