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
  assert.equal(eintrag.kurzbeschreibung, "Kurz");
  assert.equal("beschreibung" in eintrag, false, "beschreibung heißt im Modell die Arbeitshilfe");
});

// ---------- MCP: Register lesen, Ordner pflegen, Prozesse einordnen ----------

async function mcp(name, args = {}) {
  const r = await rufeMcp(name, args);
  if (r.fehler) return { fehler: r.text };
  return JSON.parse(r.text);
}

test("MCP: neue Werkzeuge stehen in der Liste", async () => {
  const res = await fetch(`${basis}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "x-api-token": "test-token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })
  });
  const namen = (await res.json()).result.tools.map((t) => t.name);
  for (const name of ["register_lesen", "ordner_anlegen", "ordner_umbenennen", "ordner_loeschen", "prozess_einordnen", "arbeitsbereich_anlegen", "arbeitsbereich_umbenennen", "prozess_verschieben"]) assert.ok(namen.includes(name), name);
});

test("MCP: Ordner anlegen, umbenennen, Register lesen mit Pfaden", async () => {
  const bau = await mcp("ordner_anlegen", { name: "Tiefbau" });
  assert.equal(bau.arbeitsbereich_id, STANDARD_BEREICH);
  assert.equal(bau.ordner.pfad, "Tiefbau");
  const strasse = await mcp("ordner_anlegen", { name: "Straßen", eltern_id: bau.ordner.id });
  assert.equal(strasse.ordner.pfad, "Tiefbau / Straßen");
  const bruecken = await mcp("ordner_anlegen", { name: "Brücken", eltern_id: strasse.ordner.id });
  assert.match((await mcp("ordner_anlegen", { name: "Zu tief", eltern_id: bruecken.ordner.id })).fehler, /3 Ebenen/);
  assert.match((await mcp("ordner_anlegen", { name: "tiefbau" })).fehler, /gibt es hier schon/);
  assert.match((await mcp("ordner_anlegen", { name: "X", eltern_id: "gibt-es-nicht" })).fehler, /nicht gefunden/);

  const umbenannt = await mcp("ordner_umbenennen", { ordner_id: strasse.ordner.id, name: "Straßenbau" });
  assert.equal(umbenannt.ordner.pfad, "Tiefbau / Straßenbau");

  const reg = await mcp("register_lesen", {});
  assert.equal(reg.arbeitsbereich, "Allgemein");
  assert.equal(reg.max_tiefe, 3);
  assert.equal(reg.ordner.find((o) => o.id === bruecken.ordner.id).pfad, "Tiefbau / Straßenbau / Brücken");
  assert.ok(reg.prozesse.every((p) => "kurzbeschreibung" in p && !("beschreibung" in p)));

  // Anderer Bereich: Eltern-Ordner bestimmt den Bereich, Widerspruch wird abgelehnt
  const webinar = (await mcp("arbeitsbereiche_auflisten")).arbeitsbereiche.find((b) => b.name === "Webinar");
  assert.match((await mcp("ordner_anlegen", { name: "Quer", eltern_id: bau.ordner.id, arbeitsbereich_id: webinar.id })).fehler, /anderen Arbeitsbereich/);
  const imWebinar = await mcp("ordner_anlegen", { name: "Tiefbau", arbeitsbereich_id: webinar.id });
  assert.equal(imWebinar.arbeitsbereich_id, webinar.id, "gleicher Name in anderem Bereich ist erlaubt");
});

test("MCP: prozess_einordnen setzt Ordner und Kurzbeschreibung ohne neue Version", async () => {
  const ordner = await mcp("ordner_anlegen", { name: "Einordnen" });
  const p = (await api("/api/prozesse", { method: "POST", body: { name: "Zum Einordnen", arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml } })).json;

  const eins = await mcp("prozess_einordnen", { prozess_id: p.id, ordner_id: ordner.ordner.id, kurzbeschreibung: "  Kurz und\r\nknapp " });
  assert.equal(eins.ordner, "Einordnen");
  assert.equal(eins.kurzbeschreibung, "Kurz und\nknapp");
  let gelesen = await mcp("prozess_lesen", { prozess_id: p.id });
  assert.equal(gelesen.ordner_id, ordner.ordner.id);
  assert.equal(gelesen.ordner, "Einordnen");
  assert.equal(gelesen.kurzbeschreibung, "Kurz und\nknapp");
  assert.equal(gelesen.neueste_version, 1, "keine neue Version");

  // Nur die Kurzbeschreibung: Ordner bleibt; "" als Ordner = oberste Ebene
  await mcp("prozess_einordnen", { prozess_id: p.id, kurzbeschreibung: "Neu" });
  gelesen = await mcp("prozess_lesen", { prozess_id: p.id });
  assert.equal(gelesen.ordner_id, ordner.ordner.id);
  await mcp("prozess_einordnen", { prozess_id: p.id, ordner_id: "" });
  gelesen = await mcp("prozess_lesen", { prozess_id: p.id });
  assert.equal(gelesen.ordner_id, null);
  assert.equal(gelesen.kurzbeschreibung, "Neu");

  const webinar = (await mcp("arbeitsbereiche_auflisten")).arbeitsbereiche.find((b) => b.name === "Webinar");
  const fremd = (await mcp("register_lesen", { arbeitsbereich_id: webinar.id })).ordner[0];
  assert.match((await mcp("prozess_einordnen", { prozess_id: p.id, ordner_id: fremd.id })).fehler, /anderen Arbeitsbereich/);
  assert.match((await mcp("prozess_einordnen", { prozess_id: p.id, kurzbeschreibung: "x".repeat(301) })).fehler, /zu lang/);
  assert.match((await mcp("prozess_einordnen", { prozess_id: p.id })).fehler, /ordner_id oder kurzbeschreibung/);
  assert.match((await mcp("prozess_einordnen", { prozess_id: "gibt-es-nicht", kurzbeschreibung: "x" })).fehler, /nicht gefunden/);
  assert.equal((await mcp("prozess_lesen", { prozess_id: p.id })).kurzbeschreibung, "Neu", "nach Fehlern unverändert");
});

test("MCP: Speichern mit Ordner und Kurzbeschreibung, ohne Angabe bleiben sie", async () => {
  const ordner = (await mcp("ordner_anlegen", { name: "Über XML" })).ordner;
  const neu = await mcp("bpmn_xml_speichern", { bpmn_xml: xml, name: "Aus XML", ordner_id: ordner.id, kurzbeschreibung: "Von Claude angelegt" });
  let gelesen = await mcp("prozess_lesen", { prozess_id: neu.prozess_id });
  assert.equal(gelesen.ordner, "Über XML");
  assert.equal(gelesen.kurzbeschreibung, "Von Claude angelegt");

  // Neue Version über modell_speichern ohne Angaben: beides bleibt
  const nochmal = await mcp("modell_speichern", { prozess_id: neu.prozess_id, modell: gelesen.modell, verluste_akzeptieren: true });
  assert.equal(nochmal.gespeichert, true, JSON.stringify(nochmal));
  gelesen = await mcp("prozess_lesen", { prozess_id: neu.prozess_id });
  assert.equal(gelesen.neueste_version, 2);
  assert.equal(gelesen.ordner_id, ordner.id);
  assert.equal(gelesen.kurzbeschreibung, "Von Claude angelegt");

  // Mit Angaben: neue Werte
  await mcp("modell_speichern", { prozess_id: neu.prozess_id, modell: gelesen.modell, ordner_id: "", kurzbeschreibung: "", verluste_akzeptieren: true });
  gelesen = await mcp("prozess_lesen", { prozess_id: neu.prozess_id });
  assert.equal(gelesen.ordner_id, null);
  assert.equal(gelesen.kurzbeschreibung, "");

  // Ordner aus anderem Bereich: nichts gespeichert
  const webinar = (await mcp("arbeitsbereiche_auflisten")).arbeitsbereiche.find((b) => b.name === "Webinar");
  const fremd = (await mcp("register_lesen", { arbeitsbereich_id: webinar.id })).ordner[0];
  const vorher = (await mcp("prozesse_auflisten")).prozesse.length;
  assert.match((await mcp("bpmn_xml_speichern", { bpmn_xml: xml, name: "Falsch", ordner_id: fremd.id })).fehler, /anderen Arbeitsbereich/);
  assert.equal((await mcp("prozesse_auflisten")).prozesse.length, vorher);
});

test("MCP: prozess_erzeugen prüft den Ordner vor dem KI-Aufruf", async () => {
  const ergebnis = await mcp("prozess_erzeugen", { text: "Der Antrag geht ein, wird geprüft und dann beschieden.", ordner_id: "gibt-es-nicht" });
  assert.match(ergebnis.fehler, /Ordner "gibt-es-nicht" nicht gefunden/);
});

test("MCP: Ordner nur leer löschen", async () => {
  const leer = (await mcp("ordner_anlegen", { name: "Wegwerfen" })).ordner;
  const voll = (await mcp("ordner_anlegen", { name: "Belegt" })).ordner;
  const p = (await api("/api/prozesse", { method: "POST", body: { name: "Belegt-Prozess", arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml } })).json;
  await mcp("prozess_einordnen", { prozess_id: p.id, ordner_id: voll.id });
  assert.match((await mcp("ordner_loeschen", { ordner_id: voll.id })).fehler, /noch Prozesse/);
  const weg = await mcp("ordner_loeschen", { ordner_id: leer.id });
  assert.equal(weg.geloescht, true);
  assert.equal(weg.pfad, "Wegwerfen");
  assert.match((await mcp("ordner_loeschen", { ordner_id: leer.id })).fehler, /nicht gefunden/);
});

// ---------- MCP: Arbeitsbereiche anlegen, umbenennen, Prozesse verschieben ----------

test("MCP: Arbeitsbereich anlegen und umbenennen", async () => {
  const neu = await mcp("arbeitsbereich_anlegen", { name: "  Bauamt   Nord " });
  assert.equal(neu.arbeitsbereich.name, "Bauamt Nord");
  assert.ok((await mcp("arbeitsbereiche_auflisten")).arbeitsbereiche.some((b) => b.id === neu.arbeitsbereich.id && b.prozesse === 0));
  assert.match((await mcp("arbeitsbereich_anlegen", { name: "bauamt nord" })).fehler, /gibt es schon/);
  assert.match((await mcp("arbeitsbereich_anlegen", { name: "   " })).fehler, /höchstens 60 Zeichen/);
  assert.match((await mcp("arbeitsbereich_anlegen", { name: "x".repeat(61) })).fehler, /höchstens 60 Zeichen/);

  const um = await mcp("arbeitsbereich_umbenennen", { arbeitsbereich_id: neu.arbeitsbereich.id, name: "Bauamt Süd" });
  assert.deepEqual(um.arbeitsbereich, { id: neu.arbeitsbereich.id, name: "Bauamt Süd" });
  assert.equal((await mcp("arbeitsbereich_umbenennen", { arbeitsbereich_id: neu.arbeitsbereich.id, name: "bauamt süd" })).arbeitsbereich.name, "bauamt süd", "eigener Name in anderer Schreibung");
  assert.match((await mcp("arbeitsbereich_umbenennen", { arbeitsbereich_id: neu.arbeitsbereich.id, name: "Allgemein" })).fehler, /gibt es schon/);
  assert.match((await mcp("arbeitsbereich_umbenennen", { arbeitsbereich_id: "gibt-es-nicht", name: "X" })).fehler, /nicht gefunden/);
});

test("MCP: prozess_verschieben legt den Prozess in einen anderen Bereich, auf Wunsch gleich in einen Ordner", async () => {
  const ziel = (await mcp("arbeitsbereich_anlegen", { name: "Verschiebeziel" })).arbeitsbereich;
  const zielOrdner = (await mcp("ordner_anlegen", { name: "Eingang", arbeitsbereich_id: ziel.id })).ordner;
  const quellOrdner = (await mcp("ordner_anlegen", { name: "Quelle" })).ordner;
  const p = (await api("/api/prozesse", { method: "POST", body: { name: "Wanderer", beschreibung: "Bleibt", ordnerId: quellOrdner.id, arbeitsbereichId: STANDARD_BEREICH, bpmnXml: xml } })).json;

  // Fehler ändern nichts
  assert.match((await mcp("prozess_verschieben", { prozess_id: p.id, arbeitsbereich_id: ziel.id, ordner_id: quellOrdner.id })).fehler, /anderen Arbeitsbereich/);
  assert.match((await mcp("prozess_verschieben", { prozess_id: p.id, arbeitsbereich_id: "gibt-es-nicht" })).fehler, /nicht gefunden/);
  assert.match((await mcp("prozess_verschieben", { prozess_id: p.id, arbeitsbereich_id: STANDARD_BEREICH })).fehler, /schon im Arbeitsbereich/);
  assert.match((await mcp("prozess_verschieben", { prozess_id: "gibt-es-nicht", arbeitsbereich_id: ziel.id })).fehler, /nicht gefunden/);
  let gelesen = await mcp("prozess_lesen", { prozess_id: p.id });
  assert.equal(gelesen.arbeitsbereich_id, STANDARD_BEREICH);
  assert.equal(gelesen.ordner_id, quellOrdner.id);

  const weg = await mcp("prozess_verschieben", { prozess_id: p.id, arbeitsbereich_id: ziel.id, ordner_id: zielOrdner.id });
  assert.equal(weg.von_arbeitsbereich, "Allgemein");
  assert.equal(weg.arbeitsbereich, "Verschiebeziel");
  assert.equal(weg.ordner, "Eingang");
  gelesen = await mcp("prozess_lesen", { prozess_id: p.id });
  assert.equal(gelesen.arbeitsbereich_id, ziel.id);
  assert.equal(gelesen.ordner_id, zielOrdner.id);
  assert.equal(gelesen.kurzbeschreibung, "Bleibt");
  assert.equal(gelesen.neueste_version, 1, "keine neue Version");

  // Zurück ohne Ordner: oberste Ebene
  const zurueck = await mcp("prozess_verschieben", { prozess_id: p.id, arbeitsbereich_id: STANDARD_BEREICH });
  assert.equal(zurueck.ordner_id, null);
  assert.equal((await mcp("prozess_lesen", { prozess_id: p.id })).ordner_id, null);
});
