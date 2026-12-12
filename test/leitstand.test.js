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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const beispiel = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "examples", "antrag-beispielmodell.json"), "utf8"));

const { erstelleApp } = await import("../server/index.js");
const { oeffneDatenbank, MIGRATIONEN } = await import("../server/db.js");
const { berlinerTag } = await import("../server/leitstand.js");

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
  assert.equal(MIGRATIONEN.length, 5);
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
  const w1 = await ok("wartepunkt_setzen", {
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
