// Leitstand (Phase 13): Migration 5, Regeln des Laufbuchs und alle MCP-Werkzeuge dazu
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

process.env.APP_PASSWORD = "geheim";
process.env.MCP_TOKEN = "test-token";
process.env.LEITSTAND_LESETOKEN = "lese-token";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const beispiel = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "examples", "antrag-beispielmodell.json"), "utf8"));

const { erstelleApp } = await import("../server/index.js");
const { oeffneDatenbank, MIGRATIONEN } = await import("../server/db.js");
const { berlinerTag, elementAngaben } = await import("../server/leitstand.js");
const { config } = await import("../server/config.js");

// Fristen weit weg vom Testdatum, damit die Tests an jedem Tag gleich laufen
const SPAET = "2099-12-31";
const FRUEH = "2020-01-05";

let server;
let basis;
let tmp;
let naechsteId = 1;

async function rufe(name, args = {}) {
  const res = await fetch(`${basis}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-token": "test-token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: naechsteId++, method: "tools/call", params: { name, arguments: args } })
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  const text = json.result.content[0].text;
  let daten;
  try {
    daten = JSON.parse(text);
  } catch {
    daten = text;
  }
  return { fehler: json.result.isError, daten };
}

async function ok(name, args) {
  const r = await rufe(name, args);
  assert.equal(r.fehler, false, `${name}: ${typeof r.daten === "string" ? r.daten : JSON.stringify(r.daten)}`);
  return r.daten;
}

async function abgelehnt(name, args, muster) {
  const r = await rufe(name, args);
  assert.equal(r.fehler, true, `${name} sollte abgelehnt werden`);
  if (muster) assert.match(r.daten, muster);
  return r.daten;
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pp-leitstand-"));
  // Datenbank im Stand vor dem Leitstand (Schema-Version 4)
  const alt = new DatabaseSync(path.join(tmp, "prozesspilot.db"));
  for (let i = 0; i < 4; i += 1) alt.exec(MIGRATIONEN[i]);
  alt.exec("PRAGMA user_version = 4");
  alt.close();

  const db = oeffneDatenbank(tmp);
  const app = erstelleApp({ db, llm: async () => ({ content: "{}" }) });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  basis = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("Migration 5 legt die Tabellen des Leitstands an", () => {
  const db = new DatabaseSync(path.join(tmp, "prozesspilot.db"));
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, MIGRATIONEN.length);
  assert.equal(MIGRATIONEN.length, 7);
  const tabellen = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  for (const t of ["laeufe", "lauf_bezuege", "lauf_eintraege", "wartepunkte"]) assert.ok(tabellen.includes(t), t);
  db.close();
});

test("Werkzeugliste enthält alle Leitstand-Werkzeuge, lesende als nur lesend markiert", async () => {
  const res = await fetch(`${basis}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-token": "test-token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
  });
  const werkzeuge = (await res.json()).result.tools;
  const nachName = new Map(werkzeuge.map((w) => [w.name, w]));
  const schreibend = ["lauf_anlegen", "aufruf_starten", "lauf_eintragen", "lauf_bezug_setzen", "lauf_fortsetzen", "lauf_abschliessen", "lauf_abbrechen", "wartepunkt_setzen", "wartepunkt_aendern", "wartepunkt_schliessen", "treffer_vermerken"];
  const lesend = ["lauf_lesen", "laeufe_suchen", "wartepunkte_suchen", "fristen_faellig", "laeufe_des_prozesses", "leitstand_auswertung"];
  for (const n of [...schreibend, ...lesend]) assert.ok(nachName.has(n), n);
  for (const n of lesend) assert.equal(nachName.get(n).annotations.readOnlyHint, true, n);
  for (const n of schreibend) assert.equal(nachName.get(n).annotations.destructiveHint, false, n);
  assert.ok(!werkzeuge.some((w) => /lauf.*loeschen|loesche.*lauf/.test(w.name)), "kein Löschwerkzeug für Läufe");
  assert.equal(werkzeuge.length, 38);
});

test("Ganzer Ablauf: Lauf, Verlauf, Aufruf, Wartepunkte, Treffer, Fortsetzen, Abschluss, Auswertung", async () => {
  const angebot = (await ok("modell_speichern", { modell: beispiel, name: "Angebot erstellen" })).prozess_id;
  const mail = (await ok("modell_speichern", { modell: beispiel, name: "Mail beantworten" })).prozess_id;

  // ---------- Lauf anlegen, nachgetragen ----------
  await abgelehnt("lauf_anlegen", { prozess_id: "gibt-es-nicht", auftrag: "x" }, /gibt es nicht/);
  await abgelehnt("lauf_anlegen", { prozess_id: angebot, auftrag: "  " }, /auftrag/);
  await abgelehnt("lauf_anlegen", { prozess_id: angebot, auftrag: "x", beginn: SPAET }, /Zukunft/);
  const l1 = await ok("lauf_anlegen", {
    prozess_id: angebot,
    auftrag: "Angebot für die Stadt Paderborn erstellen",
    bezuege: [{ art: "Vorgangsakte", wert: "VA-0076" }, { art: "Angebot", wert: "2026-16" }, { art: "vorgangsakte", wert: "va-0076" }],
    beginn: "2026-11-20"
  });
  assert.equal(l1.lauf, "L-1");
  assert.equal(l1.stand, "laeuft");
  assert.equal(l1.begonnen, "2026-11-20T12:00:00.000Z");
  assert.equal(l1.bezuege.length, 2, "doppelter Bezug ohne Rücksicht auf Groß- und Kleinschreibung nur einmal");
  assert.equal(l1.verlauf.length, 1);
  assert.equal(l1.verlauf[0].art, "begonnen");
  assert.equal(l1.nachgetragen, true);
  assert.equal(l1.verlauf[0].nachgetragen, true);
  assert.equal(l1.verlauf[0].zeit, "2026-11-20T12:00:00.000Z");
  assert.ok(l1.verlauf[0].erfasst > l1.verlauf[0].zeit, "erfasst = wann eingetragen");
  assert.equal(l1.verlauf[0].version, 1);
  assert.equal(l1.arbeitsbereich_id, "allgemein");

  // ---------- Verlaufseinträge ----------
  await abgelehnt("lauf_eintragen", { lauf_id: "L-1", art: "wartet", text: "x" }, /eigene Werkzeuge/);
  await abgelehnt("lauf_eintragen", { lauf_id: "L-1", art: "schritt_erledigt", text: "x" }, /element_id/);
  await abgelehnt("lauf_eintragen", { lauf_id: "L-1", art: "schritt_erledigt", element_id: "Task_GibtEsNicht" }, /gibt es in Version 1/);
  await abgelehnt("lauf_eintragen", { lauf_id: "L-1", art: "notiz" }, /text/);
  await abgelehnt("lauf_eintragen", { lauf_id: "L-99", art: "notiz", text: "x" }, /nicht gefunden/);
  await ok("lauf_eintragen", { lauf_id: "L-1", art: "schritt_erledigt", element_id: "Task_AntragErfassen", text: "Anfrage erfasst", zeitpunkt: "2026-11-21" });
  await ok("lauf_eintragen", { lauf_id: l1.lauf_id, art: "entscheidung", element_id: "Gateway_Vollstaendig", text: "unvollständig" });
  await ok("lauf_eintragen", { lauf_id: "1", art: "zwischenstand", text: "Entwurf liegt bei Patrick" });

  // ---------- Aufruf eines anderen Prozesses ----------
  await abgelehnt("aufruf_starten", { lauf_id: "L-1", element_id: "Task_Fehlt", prozess_id: mail, auftrag: "x" }, /aufrufender Schritt/);
  const aufruf = await ok("aufruf_starten", { lauf_id: "L-1", element_id: "Task_UnterlagenNachfordern", prozess_id: mail, auftrag: "Rückfrage an Paderborn beantworten" });
  const l2 = aufruf.aufgerufener_lauf;
  assert.equal(l2.lauf, "L-2");
  assert.equal(l2.aufgerufen_von.lauf, "L-1");
  assert.equal(l2.aufgerufen_von.schritt_id, "Task_UnterlagenNachfordern");
  assert.equal(aufruf.aufrufender_lauf.aufrufe[0].lauf, "L-2");

  // ---------- Wartepunkte ----------
  await abgelehnt("wartepunkt_setzen", { lauf_id: "L-1", element_id: "Gateway_Warten", worauf: "Antwort" }, /ohne Frist/);
  await abgelehnt("wartepunkt_setzen", { lauf_id: "L-1", element_id: "Gateway_Warten", worauf: "Antwort", frist: "2027-02-30" }, /JJJJ-MM-TT/);
  await abgelehnt("wartepunkt_setzen", { lauf_id: "L-1", element_id: "Gateway_Warten", worauf: "", frist: SPAET }, /worauf/);
  const w1 = await ok("wartepunkt_setzen", { kanal: "mail",
    lauf_id: "L-1",
    element_id: "Gateway_Warten",
    worauf: "Antwort der Stadt Paderborn auf das Angebot",
    merkmal: "Angebot 2026-16",
    erkennung: "Mail aus Paderborn, die sich auf das Angebot bezieht",
    frist: SPAET,
    bei_fristablauf: "Frist abgelaufen: Antrag abgelehnt",
    weiter_bei_element_id: "Event_UnterlagenEingegangen",
    seit: "2026-12-01"
  });
  assert.equal(w1.lauf.stand, "wartet");
  assert.equal(w1.wartepunkt.weiter_bei, beispiel.elemente.find((e) => e.id === "Event_UnterlagenEingegangen").name);
  assert.equal(w1.wartepunkt.seit, "2026-12-01T12:00:00.000Z");
  assert.equal(w1.wartepunkt.element, "Ereignisbasiertes Gateway", "Element ohne Namen zeigt seine Art");
  assert.equal(w1.lauf.wartet_auf[0].element, "Ereignisbasiertes Gateway");
  assert.equal(w1.wartepunkt.nachgetragen, true);
  assert.deepEqual(w1.hinweise, []);
  const w2 = await ok("wartepunkt_setzen", { lauf_id: "L-1", element_id: "Task_UnterlagenNachfordern", worauf: "Unterschrift", frist: FRUEH });
  assert.match(w2.hinweise[0], /abgelaufen/);
  assert.equal(w2.wartepunkt.nachgetragen, false);
  assert.equal(w2.wartepunkt.seit, w2.wartepunkt.erfasst);
  assert.equal(w2.lauf.wartet_auf.length, 2, "mehrere offene Wartepunkte zugleich");

  // ---------- Fristen ----------
  let faellig = await ok("fristen_faellig", {});
  assert.equal(faellig.heute, berlinerTag());
  assert.equal((await ok("fristen_faellig", { bis: SPAET })).fristen.find((f) => f.wartepunkt_id === w1.wartepunkt.wartepunkt_id).element, "Ereignisbasiertes Gateway");
  assert.deepEqual(faellig.fristen.map((f) => f.wartepunkt_id), [w2.wartepunkt.wartepunkt_id]);
  assert.deepEqual(faellig.fristen[0].bezuege.map((b) => b.wert).sort(), ["2026-16", "VA-0076"]);
  faellig = await ok("fristen_faellig", { bis: SPAET });
  assert.equal(faellig.fristen.length, 2);
  await abgelehnt("fristen_faellig", { bis: "morgen" }, /JJJJ-MM-TT/);

  // Frist verlängern: Eintrag mit alter und neuer Frist, danach nicht mehr fällig
  await abgelehnt("wartepunkt_aendern", { wartepunkt_id: w2.wartepunkt.wartepunkt_id, frist: FRUEH }, /nichts zu ändern/);
  const geaendert = await ok("wartepunkt_aendern", { wartepunkt_id: w2.wartepunkt.wartepunkt_id, frist: SPAET, grund: "Paderborn bittet um mehr Zeit" });
  assert.equal(geaendert.wartepunkt.frist, SPAET);
  assert.equal((await ok("fristen_faellig", {})).fristen.length, 0);
  let lesen = await ok("lauf_lesen", { lauf_id: "L-1" });
  const fristEintrag = lesen.verlauf.find((e) => e.art === "frist_geaendert");
  assert.deepEqual(fristEintrag.daten, { frist_alt: FRUEH, frist_neu: SPAET });
  assert.match(fristEintrag.text, /mehr Zeit/);

  // ---------- Treffer schließt nicht ----------
  const treffer = await ok("treffer_vermerken", { wartepunkt_id: w1.wartepunkt.wartepunkt_id, erkannt_von: "claude", text: "Mail vom 12.12. aus Paderborn" });
  assert.equal(treffer.wartepunkt.status, "offen");
  assert.equal(treffer.wartepunkt.treffer, 1);
  await abgelehnt("treffer_vermerken", { wartepunkt_id: w1.wartepunkt.wartepunkt_id, text: "x" }, /erkannt_von/);

  // ---------- Suchen ----------
  assert.deepEqual((await ok("laeufe_suchen", { bezug: "va-0076" })).laeufe.map((l) => l.lauf), ["L-1"]);
  assert.deepEqual((await ok("laeufe_suchen", { bezug: "Angebot 2026" })).laeufe.map((l) => l.lauf), ["L-1"]);
  assert.deepEqual((await ok("laeufe_suchen", { merkmal: "2026-16" })).laeufe.map((l) => l.lauf), ["L-1"]);
  assert.deepEqual((await ok("laeufe_suchen", { text: "Entwurf liegt" })).laeufe.map((l) => l.lauf), ["L-1"]);
  assert.deepEqual((await ok("laeufe_suchen", { text: "100%" })).laeufe, [], "Platzhalter werden wörtlich gesucht");
  assert.deepEqual((await ok("laeufe_suchen", { stand: "wartet" })).laeufe.map((l) => l.lauf), ["L-1"]);
  assert.deepEqual((await ok("laeufe_suchen", { stand: "laeuft" })).laeufe.map((l) => l.lauf), ["L-2"]);
  assert.equal((await ok("laeufe_suchen", {})).laeufe.length, 2);
  await abgelehnt("laeufe_suchen", { stand: "egal" }, /stand muss/);
  const wp = (await ok("wartepunkte_suchen", { merkmal: "2026-16" })).wartepunkte;
  assert.equal(wp.length, 1);
  assert.equal(wp[0].lauf, "L-1");
  assert.equal(wp[0].treffer, 1);
  assert.equal((await ok("wartepunkte_suchen", { text: "Unterschrift" })).wartepunkte.length, 1);

  // ---------- Bezug ergänzen und entfernen ----------
  await ok("lauf_bezug_setzen", { lauf_id: "L-1", art: "Organisation", wert: "Stadt Paderborn" });
  const ohne = await ok("lauf_bezug_setzen", { lauf_id: "L-1", art: "organisation", wert: "stadt paderborn", entfernen: true });
  assert.equal(ohne.bezuege.length, 2);
  await abgelehnt("lauf_bezug_setzen", { lauf_id: "L-1", art: "Organisation", wert: "Stadt Paderborn", entfernen: true }, /hat der Lauf nicht/);

  // ---------- Wartepunkt schließen, neue Prozessversion, fortsetzen ----------
  await abgelehnt("wartepunkt_schliessen", { wartepunkt_id: w1.wartepunkt.wartepunkt_id, ergebnis: "erledigt", text: "x" }, /ergebnis muss/);
  await ok("wartepunkt_schliessen", { wartepunkt_id: w1.wartepunkt.wartepunkt_id, ergebnis: "eingetroffen", text: "Paderborn nimmt das Angebot an" });
  await abgelehnt("wartepunkt_schliessen", { wartepunkt_id: w1.wartepunkt.wartepunkt_id, ergebnis: "eingetroffen", text: "x" }, /schon geschlossen/);
  await ok("modell_speichern", { modell: beispiel, prozess_id: angebot });
  const weiter = await ok("lauf_fortsetzen", { lauf_id: "L-1", element_id: "Task_BescheidErstellen", text: "Antwort eingegangen" });
  assert.equal(weiter.stand, "wartet", "der zweite Wartepunkt ist noch offen");
  assert.ok(weiter.hinweise.some((h) => /Version 2/.test(h)), weiter.hinweise.join(" | "));
  assert.equal(weiter.verlauf.at(-1).art, "fortgesetzt");
  assert.equal(weiter.verlauf.at(-1).version, 2);

  // ---------- Abschluss: aufgerufener Lauf meldet sich beim aufrufenden ----------
  await abgelehnt("lauf_abschliessen", { lauf_id: "L-2", endereignis_id: "Task_BescheidErstellen", ohne_korrektur: true, notiz: "x" }, /kein Endereignis/);
  await abgelehnt("lauf_abschliessen", { lauf_id: "L-2", endereignis_id: "End_BescheidVersendet", notiz: "x" }, /ohne_korrektur/);
  await abgelehnt("lauf_abschliessen", { lauf_id: "L-2", endereignis_id: "End_BescheidVersendet", ohne_korrektur: true, notiz: "" }, /notiz/);
  const l2fertig = await ok("lauf_abschliessen", { lauf_id: "L-2", endereignis_id: "End_BescheidVersendet", ohne_korrektur: true, notiz: "Antwort ging ohne Änderung raus" });
  assert.equal(l2fertig.stand, "abgeschlossen");
  assert.equal(l2fertig.abschluss.ohne_korrektur, true);
  lesen = await ok("lauf_lesen", { lauf_id: "L-1" });
  const beendet = lesen.verlauf.find((e) => e.art === "aufruf_beendet");
  assert.equal(beendet.aufgerufener_lauf_id, l2.lauf_id);
  assert.equal(beendet.element_id, "Task_UnterlagenNachfordern");
  assert.deepEqual(lesen.verlauf.map((e) => e.zeit), [...lesen.verlauf.map((e) => e.zeit)].sort(), "Verlauf in zeitlicher Folge");
  assert.equal(lesen.verlauf[1].art, "schritt_erledigt", "nachgetragener Eintrag steht an seiner Zeit");
  assert.equal(lesen.verlauf[1].nachgetragen, true);
  const live = lesen.verlauf.filter((e) => !e.nachgetragen);
  assert.ok(live.length > 5 && live.every((e) => e.zeit === e.erfasst), "nicht nachgetragene Einträge: beide Zeiten gleich");
  assert.equal(l2fertig.nachgetragen, false);
  assert.equal(l2fertig.verlauf[0].nachgetragen, false);
  assert.deepEqual(l2fertig.geschlossene_wartepunkte, []);

  const l1fertig = await ok("lauf_abschliessen", { lauf_id: "L-1", endereignis_id: "End_BescheidVersendet", ohne_korrektur: false, notiz: "Patrick hat den Preis korrigiert" });
  assert.match(l1fertig.hinweise[0], /entfallen/);
  assert.deepEqual(l1fertig.geschlossene_wartepunkte.map((w) => [w.wartepunkt_id, w.element_id, w.frist, w.ergebnis]),
    [[w2.wartepunkt.wartepunkt_id, "Task_UnterlagenNachfordern", SPAET, "entfallen"]]);
  assert.ok(l1fertig.hinweise[0].includes(w2.wartepunkt.wartepunkt_id));
  assert.deepEqual([l1fertig.abschluss.endereignis_id, l1fertig.abschluss.ohne_korrektur], ["End_BescheidVersendet", false]);
  assert.equal(l1fertig.wartepunkte.every((w) => w.status === "geschlossen"), true);
  assert.equal((await ok("fristen_faellig", { bis: SPAET })).fristen.length, 0, "Wartepunkte beendeter Läufe sind nie fällig");
  await abgelehnt("lauf_eintragen", { lauf_id: "L-1", art: "notiz", text: "zu spät" }, /schon abgeschlossen/);
  await abgelehnt("lauf_abbrechen", { lauf_id: "L-1", grund: "x" }, /schon abgeschlossen/);

  // ---------- Abbrechen ----------
  await ok("lauf_anlegen", { prozess_id: angebot, auftrag: "Testlauf" });
  await abgelehnt("lauf_abbrechen", { lauf_id: "L-3", grund: "" }, /grund/);
  const abbruch = await ok("lauf_abbrechen", { lauf_id: "L-3", grund: "Auftrag zurückgezogen" });
  assert.equal(abbruch.stand, "abgebrochen");

  // ---------- Auswertung und Läufe eines Prozesses ----------
  const auswertung = await ok("leitstand_auswertung", {});
  const a = auswertung.prozesse.find((p) => p.prozess_id === angebot);
  assert.deepEqual([a.laeufe, a.abgeschlossen, a.abgebrochen, a.offen, a.ohne_korrektur, a.mit_korrektur], [2, 1, 1, 0, 0, 1]);
  assert.deepEqual(a.endereignisse.map((e) => [e.endereignis_id, e.anzahl, e.ohne_korrektur, e.mit_korrektur]), [["End_BescheidVersendet", 1, 0, 1]]);
  const m = auswertung.prozesse.find((p) => p.prozess_id === mail);
  assert.deepEqual(m.endereignisse.map((e) => [e.endereignis_id, e.ohne_korrektur]), [["End_BescheidVersendet", 1]]);
  assert.deepEqual([m.laeufe, m.davon_als_aufruf, m.ohne_korrektur], [1, 1, 1]);
  assert.deepEqual(auswertung.aufrufe.map((r) => [r.prozess, r.von_prozess, r.von_schritt_id, r.aufrufe]), [["Mail beantworten", "Angebot erstellen", "Task_UnterlagenNachfordern", 1]]);
  assert.equal((await ok("leitstand_auswertung", { seit: SPAET })).prozesse.length, 0);
  const desProzesses = await ok("laeufe_des_prozesses", { prozess_id: angebot });
  assert.equal(desProzesses.gesamt, 2);
  assert.deepEqual(desProzesses.laeufe.map((l) => l.stand).sort(), ["abgebrochen", "abgeschlossen"]);

  // ---------- Prozess löschen: Läufe bleiben ----------
  const geloescht = await ok("prozess_loeschen", { prozess_id: mail });
  assert.match(geloescht.hinweis, /bleiben/);
  const l2danach = await ok("lauf_lesen", { lauf_id: "L-2" });
  assert.equal(l2danach.prozess, "Mail beantworten");
  assert.equal(l2danach.prozess_geloescht, true);
  assert.equal((await ok("laeufe_des_prozesses", { prozess_id: mail })).gesamt, 1);
});

test("Lauf eines gelöschten Prozesses: abbrechen geht, Abschluss mit Endereignis nicht", async () => {
  const id = (await ok("modell_speichern", { modell: beispiel, name: "Wegwerfprozess" })).prozess_id;
  const lauf = await ok("lauf_anlegen", { prozess_id: id, auftrag: "Kurzer Test", bezuege: JSON.stringify([{ art: "Test", wert: "1" }]) });
  assert.equal(lauf.bezuege.length, 1, "Bezüge auch als JSON-Text");
  await ok("prozess_loeschen", { prozess_id: id });
  await ok("lauf_eintragen", { lauf_id: lauf.lauf, art: "notiz", text: "Prozess ist weg" });
  await abgelehnt("lauf_eintragen", { lauf_id: lauf.lauf, art: "schritt_erledigt", element_id: "Task_AntragErfassen" }, /gelöscht/);
  await abgelehnt("lauf_abschliessen", { lauf_id: lauf.lauf, endereignis_id: "End_BescheidVersendet", ohne_korrektur: true, notiz: "x" }, /gelöscht/);
  assert.equal((await ok("lauf_abbrechen", { lauf_id: lauf.lauf, grund: "Prozess gelöscht" })).stand, "abgebrochen");
});

// ---------- Ansicht und Lese-Schnittstelle (13.3, 13.4) ----------

let cookie = "";
async function http(pfad, { method = "GET", body, kopf = {} } = {}) {
  const res = await fetch(`${basis}${pfad}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...kopf },
    body: body ? JSON.stringify(body) : undefined
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, res };
}

test("Elemente ohne Namen: Art statt leerem Namen, auch bei früher leer gespeicherten Einträgen", async () => {
  const id = (await ok("modell_speichern", { modell: beispiel, name: "Ersatznamen" })).prozess_id;
  const lauf = await ok("lauf_anlegen", { prozess_id: id, auftrag: "Namen prüfen" });
  await ok("lauf_eintragen", { lauf_id: lauf.lauf, art: "entscheidung", element_id: "Gateway_Vollstaendig", text: "vollständig" });
  await ok("lauf_eintragen", { lauf_id: lauf.lauf, art: "schritt_erledigt", element_id: "Task_AntragPruefen" });
  const w = await ok("wartepunkt_setzen", { lauf_id: lauf.lauf, element_id: "Gateway_Warten", worauf: "Unterlagen", frist: SPAET });

  // Stand vor dem Ersatznamen nachstellen: Name leer gespeichert
  const roh = new DatabaseSync(path.join(tmp, "prozesspilot.db"));
  roh.prepare("UPDATE lauf_eintraege SET element_name = '' WHERE lauf_id = ? AND element_id LIKE 'Gateway_%'").run(lauf.lauf_id);
  roh.prepare("UPDATE wartepunkte SET element_name = '' WHERE id = ?").run(w.wartepunkt.wartepunkt_id);
  roh.close();

  const gelesen = await ok("lauf_lesen", { lauf_id: lauf.lauf });
  const elemente = Object.fromEntries(gelesen.verlauf.filter((e) => e.element_id).map((e) => [e.art, e.element]));
  assert.equal(elemente.entscheidung, "Exklusives Gateway");
  assert.equal(elemente.wartet, "Ereignisbasiertes Gateway");
  assert.equal(elemente.schritt_erledigt, beispiel.elemente.find((e) => e.id === "Task_AntragPruefen").name, "benannte Elemente behalten ihren Namen");
  assert.equal(gelesen.wartepunkte[0].element, "Ereignisbasiertes Gateway");
  assert.equal(gelesen.stelle.element, "Ereignisbasiertes Gateway", "wo der Lauf steht: letztes Element im Verlauf");
  assert.equal(gelesen.stelle.art, "wartet");
  const frist = (await ok("fristen_faellig", { bis: SPAET })).fristen.find((f) => f.wartepunkt_id === w.wartepunkt.wartepunkt_id);
  assert.equal(frist.element, "Ereignisbasiertes Gateway");
  await ok("lauf_abbrechen", { lauf_id: lauf.lauf, grund: "Test beendet" });
});

test("Fristen-Schnittstelle: eigener Lesezugang, fällige Wartepunkte mit Link", async () => {
  const id = (await ok("modell_speichern", { modell: beispiel, name: "Fristenprozess" })).prozess_id;
  const lauf = await ok("lauf_anlegen", { prozess_id: id, auftrag: "Frist abholen", bezuege: [{ art: "Vorgangsakte", wert: "VA-9999" }] });
  const faellig = await ok("wartepunkt_setzen", { lauf_id: lauf.lauf, element_id: "Gateway_Warten", worauf: "Antwort", merkmal: "VA-9999", frist: FRUEH, bei_fristablauf: "nachfassen" });
  const spaeter = await ok("wartepunkt_setzen", { lauf_id: lauf.lauf, element_id: "Task_UnterlagenNachfordern", worauf: "Unterschrift", frist: SPAET });
  const lese = { kopf: { Authorization: "Bearer lese-token" } };

  // ohne, mit falschem und mit dem MCP-Token kein Zugang; Passwort-Sitzung gilt hier nicht
  assert.equal((await http("/api/leitstand/fristen")).status, 401);
  assert.equal((await http("/api/leitstand/fristen", { kopf: { Authorization: "Bearer falsch" } })).status, 401);
  assert.equal((await http("/api/leitstand/fristen", { kopf: { Authorization: "Bearer test-token" } })).status, 401);

  const heute = await http("/api/leitstand/fristen", lese);
  assert.equal(heute.status, 200);
  assert.equal(heute.res.headers.get("cache-control"), "no-store");
  assert.equal(heute.json.bis, berlinerTag());
  const f = heute.json.fristen.find((x) => x.wartepunkt_id === faellig.wartepunkt.wartepunkt_id);
  assert.ok(f, "fälliger Wartepunkt ist dabei");
  assert.ok(!heute.json.fristen.some((x) => x.wartepunkt_id === spaeter.wartepunkt.wartepunkt_id), "späte Frist fehlt");
  assert.equal(heute.json.anzahl, heute.json.fristen.length);
  assert.deepEqual(
    [f.frist, f.lauf, f.prozess, f.auftrag, f.element, f.worauf, f.merkmal, f.bei_fristablauf],
    [FRUEH, lauf.lauf, "Fristenprozess", "Frist abholen", "Ereignisbasiertes Gateway", "Antwort", "VA-9999", "nachfassen"]
  );
  assert.deepEqual(f.bezuege, [{ art: "Vorgangsakte", wert: "VA-9999" }]);
  assert.equal(f.link, `${basis}/#lauf=${lauf.lauf_id}`);

  const bis = await http(`/api/leitstand/fristen?bis=${SPAET}`, { kopf: { "x-api-token": "lese-token" } });
  assert.ok(bis.json.fristen.some((x) => x.wartepunkt_id === spaeter.wartepunkt.wartepunkt_id));
  assert.equal((await http("/api/leitstand/fristen?bis=bald", lese)).status, 400);
  assert.equal((await http("/api/leitstand/fristen", { ...lese, method: "POST", body: {} })).status, 405);

  // Verlängerte Frist: gleiche Wartepunkt-ID, neue Frist, heute nicht mehr fällig
  await ok("wartepunkt_aendern", { wartepunkt_id: faellig.wartepunkt.wartepunkt_id, frist: SPAET });
  assert.ok(!(await http("/api/leitstand/fristen", lese)).json.fristen.some((x) => x.wartepunkt_id === faellig.wartepunkt.wartepunkt_id));

  // Ohne Token in der Konfiguration abgeschaltet
  const vorher = config.leitstandLesetoken;
  config.leitstandLesetoken = "";
  try {
    assert.equal((await http("/api/leitstand/fristen", lese)).status, 503);
  } finally {
    config.leitstandLesetoken = vorher;
  }
  await ok("lauf_abbrechen", { lauf_id: lauf.lauf, grund: "Test beendet" });
});

// ---------- Phase 17.3: Art der Wartestelle ----------

test("Art der Wartestelle: aus dem Modell, Gateway mit Ereignissen dahinter, Hinweis bei Aufgaben, Abfrage nach Art", async () => {
  const modell = structuredClone(beispiel);
  modell.elemente.push({ id: "Event_HakenGesetzt", typ: "zwischen", art: "bedingt", name: "Haken im CheckDESK ist gesetzt", rolle: modell.elemente[0].rolle, beschreibung: "" });
  const f = modell.fluesse.find((x) => x.von === "Task_BescheidErstellen");
  modell.fluesse.push({ id: "Flow_Haken", von: "Event_HakenGesetzt", nach: f.nach, name: "" });
  f.nach = "Event_HakenGesetzt";
  const id = (await ok("modell_speichern", { modell, name: "Arten der Wartestellen" })).prozess_id;
  const lauf = (await ok("lauf_anlegen", { prozess_id: id, auftrag: "Arten prüfen" })).lauf;
  const setze = (element_id) => ok("wartepunkt_setzen", { lauf_id: lauf, element_id, worauf: `Warten an ${element_id}`, merkmal: "ARTEN-1", kanal: element_id === "Event_FristAbgelaufen" ? undefined : "system", frist: SPAET });

  const nachricht = await setze("Event_UnterlagenEingegangen");
  assert.deepEqual([nachricht.wartepunkt.art, nachricht.wartepunkt.art_name], ["nachricht", "Nachrichtenereignis"]);
  assert.deepEqual(nachricht.hinweise, []);
  assert.equal(nachricht.lauf.wartet_auf[0].art, "nachricht");
  const zeit = await setze("Event_FristAbgelaufen");
  assert.equal(zeit.wartepunkt.art, "zeit");
  const bedingt = await setze("Event_HakenGesetzt");
  assert.equal(bedingt.wartepunkt.art, "bedingt");
  assert.deepEqual(bedingt.hinweise, []);

  const gateway = await setze("Gateway_Warten");
  assert.equal(gateway.wartepunkt.art, "ereignisgateway");
  assert.equal(gateway.wartepunkt.art_name, "Ereignisbasiertes Gateway");
  assert.deepEqual(gateway.wartepunkt.ereignisse.map((e) => [e.element_id, e.art]).sort(), [["Event_FristAbgelaufen", "zeit"], ["Event_UnterlagenEingegangen", "nachricht"]]);
  assert.deepEqual(gateway.hinweise, [], "am ereignisbasierten Gateway darf gewartet werden");

  const aufgabe = await setze("Task_AntragPruefen");
  assert.equal(aufgabe.wartepunkt.art, "aufgabe");
  assert.equal(aufgabe.wartepunkt.status, "offen", "Hinweis, keine Sperre");
  assert.match(aufgabe.hinweise[0], /kein empfangendes Zwischenereignis/);
  const ende = await setze("End_BescheidVersendet");
  assert.equal(ende.wartepunkt.art, "ende", "ein sendendes Endereignis ist keine Nachricht, auf die gewartet wird");
  assert.equal(ende.hinweise.length, 1);

  // Abfrage nach Art; das Gateway passt zu den Arten dahinter
  const suche = async (art) => (await ok("wartepunkte_suchen", { merkmal: "ARTEN-1", art })).wartepunkte.map((w) => w.element_id).sort();
  assert.deepEqual(await suche("nachricht"), ["Event_UnterlagenEingegangen", "Gateway_Warten"]);
  assert.deepEqual(await suche("zeit"), ["Event_FristAbgelaufen", "Gateway_Warten"]);
  assert.deepEqual(await suche("bedingt"), ["Event_HakenGesetzt"]);
  assert.deepEqual(await suche("aufgabe"), ["Task_AntragPruefen"]);
  const knapp = await ok("wartepunkte_suchen", { merkmal: "ARTEN-1", max: 2 });
  assert.deepEqual([knapp.gesamt, knapp.wartepunkte.length], [6, 2], "gesamt zeigt, dass gekürzt wurde");
  await abgelehnt("wartepunkte_suchen", { art: "brieftaube" }, /art muss/);

  // Lese-Schnittstelle: alle offenen ohne Umweg über ein fernes Datum, nach Art
  const lese = { kopf: { Authorization: "Bearer lese-token" } };
  const eigene = (r) => r.json.fristen.filter((x) => x.merkmal === "ARTEN-1");
  assert.equal(eigene(await http("/api/leitstand/fristen", lese)).length, 0, "nichts davon ist fällig");
  const alle = await http("/api/leitstand/fristen?alle=1", lese);
  assert.equal(alle.json.bis, null);
  assert.equal(eigene(alle).length, 6);
  const nurNachricht = eigene(await http("/api/leitstand/fristen?alle=1&art=nachricht", lese));
  assert.deepEqual(nurNachricht.map((x) => x.art).sort(), ["ereignisgateway", "nachricht"]);
  assert.equal((await http(`/api/leitstand/fristen?alle=1&bis=${SPAET}`, lese)).status, 400);
  assert.equal((await http("/api/leitstand/fristen?alle=vielleicht", lese)).status, 400);
  assert.equal((await http("/api/leitstand/fristen?art=brieftaube", lese)).status, 400);
  assert.equal((await ok("fristen_faellig", { alle: true, art: "bedingt" })).fristen.filter((x) => x.merkmal === "ARTEN-1").length, 1);

  // Fehlt das Element in der neuesten Version, gilt die Version, in der der Wartepunkt gesetzt wurde
  const ohne = structuredClone(beispiel);
  await ok("modell_speichern", { prozess_id: id, modell: ohne });
  const nachher = (await ok("lauf_lesen", { lauf_id: lauf })).wartepunkte.find((w) => w.element_id === "Event_HakenGesetzt");
  assert.equal(nachher.art, "bedingt");
  await ok("lauf_abbrechen", { lauf_id: lauf, grund: "Test beendet" });
});

test("Kanal am Wartepunkt: setzen, nachtragen, abfragen, Hinweis wenn er fehlt; Gateway nur mit Nachricht dahinter", async () => {
  const modell = structuredClone(beispiel);
  const id = (await ok("modell_speichern", { modell, name: "Kanäle" })).prozess_id;
  const lauf = (await ok("lauf_anlegen", { prozess_id: id, auftrag: "Kanäle prüfen" })).lauf;
  const setze = (element_id, kanal) => ok("wartepunkt_setzen", { lauf_id: lauf, element_id, worauf: "x", merkmal: "KANAL-1", kanal, frist: SPAET });
  const mail = await setze("Event_UnterlagenEingegangen", "Mail");
  assert.deepEqual([mail.wartepunkt.kanal, mail.wartepunkt.kanal_name, mail.hinweise], ["mail", "Mail", []]);
  assert.equal(mail.lauf.wartet_auf[0].kanal, "mail");
  await setze("Gateway_Warten", "gespraech");
  const zeit = await setze("Event_FristAbgelaufen");
  assert.deepEqual([zeit.wartepunkt.kanal, zeit.hinweise], ["", []], "ein Zeitereignis braucht keinen Kanal");
  const offen = await setze("Event_UnterlagenEingegangen");
  assert.match(offen.hinweise[0], /Kanal fehlt/);
  await abgelehnt("wartepunkt_setzen", { lauf_id: lauf, element_id: "Gateway_Warten", worauf: "x", kanal: "fax", frist: SPAET }, /kanal muss/);

  const suche = async (filter) => (await ok("wartepunkte_suchen", { merkmal: "KANAL-1", ...filter })).gesamt;
  assert.deepEqual([await suche({ kanal: "mail" }), await suche({ kanal: "gespraech" }), await suche({ kanal: "system" }), await suche({ kanal: "ohne" }), await suche({ kanal: "ohne", art: "zeit" })], [1, 1, 0, 2, 1]);
  await abgelehnt("wartepunkte_suchen", { kanal: "fax" }, /kanal muss/);

  const geaendert = await ok("wartepunkt_aendern", { wartepunkt_id: offen.wartepunkt.wartepunkt_id, kanal: "system" });
  assert.equal(geaendert.wartepunkt.kanal, "system");
  assert.equal((await ok("wartepunkt_aendern", { wartepunkt_id: offen.wartepunkt.wartepunkt_id, erkennung: "Haken gesetzt" })).wartepunkt.kanal, "system", "andere Änderungen lassen ihn stehen");
  const eintrag = (await ok("lauf_lesen", { lauf_id: lauf })).verlauf.find((e) => e.art === "wartepunkt_geaendert");
  assert.deepEqual(eintrag.daten.kanal, { alt: "", neu: "system" });

  const lese = { kopf: { Authorization: "Bearer lese-token" } };
  const eigene = async (q) => (await http(`/api/leitstand/fristen?alle=1${q}`, lese)).json.fristen.filter((x) => x.merkmal === "KANAL-1").map((x) => `${x.art}/${x.kanal}`).sort();
  assert.deepEqual(await eigene(""), ["ereignisgateway/gespraech", "nachricht/mail", "nachricht/system", "zeit/"]);
  assert.deepEqual(await eigene("&kanal=mail"), ["nachricht/mail"]);
  assert.deepEqual(await eigene("&art=nachricht&kanal=system"), ["nachricht/system"]);
  assert.equal((await http("/api/leitstand/fristen?alle=1&kanal=fax", lese)).status, 400);

  // Hinter dem Gateway liegt keine Nachricht mehr: Hinweis, keine Sperre
  modell.elemente.find((e) => e.id === "Event_UnterlagenEingegangen").art = "zeit";
  await ok("modell_speichern", { prozess_id: id, modell });
  const nurZeit = await setze("Gateway_Warten", "mail");
  assert.match(nurZeit.hinweise[0], /Nachrichtenereignis dahinter/);
  await ok("lauf_abbrechen", { lauf_id: lauf, grund: "Test beendet" });
});

test("Warten ohne Frist: nur mit Grund, nie am Zeitereignis, nie fällig, Wechsel in beide Richtungen", async () => {
  const id = (await ok("modell_speichern", { modell: structuredClone(beispiel), name: "Ohne Frist" })).prozess_id;
  const lauf = (await ok("lauf_anlegen", { prozess_id: id, auftrag: "Interne Übergabe" })).lauf;
  const basis = { lauf_id: lauf, element_id: "Event_UnterlagenEingegangen", worauf: "Freigabe durch Patrick", merkmal: "FRISTLOS-1", kanal: "gespraech" };
  await abgelehnt("wartepunkt_setzen", basis, /ohne_frist_grund/);
  await abgelehnt("wartepunkt_setzen", { ...basis, frist: SPAET, ohne_frist_grund: "x" }, /nicht beides/);
  await abgelehnt("wartepunkt_setzen", { ...basis, element_id: "Event_FristAbgelaufen", ohne_frist_grund: "x" }, /Zeitereignis/);

  const w = await ok("wartepunkt_setzen", { ...basis, ohne_frist_grund: "interne Übergabe" });
  assert.deepEqual([w.wartepunkt.frist, w.wartepunkt.ohne_frist_grund, w.wartepunkt.faellig, w.hinweise], [null, "interne Übergabe", false, []]);
  assert.deepEqual([w.lauf.stand, w.lauf.wartet_auf[0].frist, w.lauf.wartet_auf[0].faellig], ["wartet", null, false]);
  const gateway = await ok("wartepunkt_setzen", { ...basis, element_id: "Gateway_Warten", ohne_frist_grund: "Test" });
  assert.match(gateway.hinweise[0], /Zeitereignis/);
  await ok("wartepunkt_setzen", { ...basis, frist: SPAET });

  // Reihenfolge und Filter
  const suche = async (mehr = {}) => (await ok("wartepunkte_suchen", { merkmal: "FRISTLOS-1", ...mehr })).wartepunkte.map((x) => x.frist);
  assert.deepEqual(await suche(), [SPAET, null, null], "ohne Frist am Ende");
  assert.deepEqual(await suche({ ohne_frist: true }), [null, null]);

  // Fällige nie, alle schon
  const lese = { kopf: { Authorization: "Bearer lese-token" } };
  const eigene = async (q) => (await http(`/api/leitstand/fristen${q}`, lese)).json.fristen.filter((x) => x.merkmal === "FRISTLOS-1");
  assert.deepEqual((await eigene("?bis=9999-12-31")).map((x) => x.frist), [SPAET]);
  const alle = await eigene("?alle=1");
  assert.deepEqual(alle.map((x) => [x.frist, x.ohne_frist_grund]), [[SPAET, ""], [null, "interne Übergabe"], [null, "Test"]]);

  // Wechsel: Frist setzen, wieder entfernen, Grund ändern
  const wp = w.wartepunkt.wartepunkt_id;
  const mit = await ok("wartepunkt_aendern", { wartepunkt_id: wp, frist: SPAET });
  assert.deepEqual([mit.wartepunkt.frist, mit.wartepunkt.ohne_frist_grund], [SPAET, ""]);
  await abgelehnt("wartepunkt_aendern", { wartepunkt_id: wp, ohne_frist_grund: "" }, /ohne_frist_grund/);
  const ohne = await ok("wartepunkt_aendern", { wartepunkt_id: wp, ohne_frist_grund: "läuft gut" });
  assert.deepEqual([ohne.wartepunkt.frist, ohne.wartepunkt.ohne_frist_grund], [null, "läuft gut"]);
  await ok("wartepunkt_aendern", { wartepunkt_id: wp, ohne_frist_grund: "läuft sehr gut" });
  await ok("wartepunkt_aendern", { wartepunkt_id: wp, kanal: "mail" });
  const verlauf = (await ok("lauf_lesen", { lauf_id: lauf })).verlauf.filter((e) => e.wartepunkt_id === wp);
  assert.deepEqual(verlauf.map((e) => e.art), ["wartet", "frist_geaendert", "frist_geaendert", "wartepunkt_geaendert", "wartepunkt_geaendert"]);
  assert.match(verlauf[0].text, /ohne Frist \(interne Übergabe\)/);
  assert.deepEqual(verlauf[2].daten, { frist_alt: SPAET, frist_neu: null });

  const zeit = await ok("wartepunkt_setzen", { ...basis, element_id: "Event_FristAbgelaufen", frist: SPAET });
  await abgelehnt("wartepunkt_aendern", { wartepunkt_id: zeit.wartepunkt.wartepunkt_id, ohne_frist_grund: "x" }, /Zeitereignis/);
  const ende = await ok("lauf_abbrechen", { lauf_id: lauf, grund: "Test beendet" });
  assert.match(ende.hinweise[0], /ohne Frist/);
});

test("elementAngaben: Schreibweisen anderer Werkzeuge", () => {
  const a = elementAngaben(`<definitions><process id="P"><!-- <intermediateCatchEvent id="Weg"> -->
    <intermediateCatchEvent id='A' name="Antwort &gt; 3 &amp; mehr"><documentation>timerEventDefinition</documentation><extensionElements/><messageEventDefinition id="M"/></intermediateCatchEvent>
    <bpmn2:boundaryEvent attachedToRef="T" id="B"><bpmn2:timerEventDefinition/></bpmn2:boundaryEvent>
    <intermediateCatchEvent id="C"/><intermediateThrowEvent id="D"><messageEventDefinition/></intermediateThrowEvent>
    <eventBasedGateway id="G"/><sequenceFlow targetRef="A" sourceRef="G" id="F"/></process></definitions>`);
  assert.deepEqual(["A", "B", "C", "D", "G"].map((id) => a.get(id).art), ["nachricht", "zeit", "zwischen", "zwischen", "ereignisgateway"]);
  assert.equal(a.get("A").name, "Antwort > 3 & mehr");
  assert.deepEqual(a.get("G").nach, ["A"]);
  assert.equal(a.has("Weg"), false);
});

test("Ansicht: Leitstand nur nach Anmeldung, offene Läufe, Lauf, Läufe je Prozess, Zahlen im Register", async () => {
  assert.equal((await http("/api/leitstand/laeufe")).status, 401);
  assert.equal((await http("/api/anmelden", { method: "POST", body: { passwort: "geheim" } })).status, 200);

  const id = (await ok("modell_speichern", { modell: beispiel, name: "Ansichtsprozess" })).prozess_id;
  const mail = (await ok("modell_speichern", { modell: beispiel, name: "Ansicht Mail" })).prozess_id;
  const eltern = await ok("lauf_anlegen", { prozess_id: id, auftrag: "Elternlauf" });
  const kind = (await ok("aufruf_starten", { lauf_id: eltern.lauf, element_id: "Task_UnterlagenNachfordern", prozess_id: mail, auftrag: "Kindlauf" })).aufgerufener_lauf;
  await ok("wartepunkt_setzen", { lauf_id: eltern.lauf, element_id: "Gateway_Warten", worauf: "Antwort", frist: SPAET });
  const zu = await ok("lauf_anlegen", { prozess_id: id, auftrag: "Schon fertig" });
  await ok("lauf_abschliessen", { lauf_id: zu.lauf, endereignis_id: "End_BescheidVersendet", ohne_korrektur: true, notiz: "glatt" });

  const offene = await http("/api/leitstand/laeufe");
  assert.equal(offene.status, 200);
  const e = offene.json.laeufe.find((l) => l.lauf_id === eltern.lauf_id);
  const k = offene.json.laeufe.find((l) => l.lauf_id === kind.lauf_id);
  assert.equal(e.stand, "wartet");
  assert.equal(e.wartet_auf[0].element, "Ereignisbasiertes Gateway");
  assert.equal(k.aufgerufen_von.lauf_id, eltern.lauf_id, "Kind kennt den Elternlauf (die Ansicht hängt es darunter)");
  assert.ok(!offene.json.laeufe.some((l) => l.lauf_id === zu.lauf_id), "abgeschlossene nicht in den offenen");
  assert.ok(e.letzter_eintrag);

  const einzeln = await http(`/api/leitstand/laeufe/${encodeURIComponent(eltern.lauf)}`);
  assert.equal(einzeln.status, 200);
  assert.ok(einzeln.json.verlauf.length >= 3);
  assert.equal((await http("/api/leitstand/laeufe/L-99999")).status, 404);

  const jeProzess = await http(`/api/leitstand/prozesse/${encodeURIComponent(id)}/laeufe`);
  assert.equal(jeProzess.json.prozess, "Ansichtsprozess");
  assert.equal(jeProzess.json.gesamt, 2);
  assert.deepEqual(jeProzess.json.laeufe.map((l) => l.stand).sort(), ["abgeschlossen", "wartet"]);

  const register = await http("/api/arbeitsbereiche/allgemein/register");
  const karte = register.json.prozesse.find((p) => p.id === id);
  assert.deepEqual(karte.laeufe, { gesamt: 2, offen: 1 });
  assert.deepEqual(register.json.prozesse.find((p) => p.id === mail).laeufe, { gesamt: 1, offen: 1 });

  // Schreiben geht hier nicht: der Leitstand-Router kennt nur GET
  assert.equal((await http("/api/leitstand/laeufe", { method: "POST", body: {} })).status, 404);
  await ok("lauf_abbrechen", { lauf_id: kind.lauf, grund: "Test beendet" });
  await ok("lauf_abbrechen", { lauf_id: eltern.lauf, grund: "Test beendet" });
});
