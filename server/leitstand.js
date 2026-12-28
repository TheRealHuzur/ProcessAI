// Leitstand (Phase 13): Laufbuch für Prozesse, die Claude abarbeitet. Führt Buch, steuert nicht.
// Ein Lauf hat Bezüge (freie Kennungen), einen Verlauf und Wartepunkte (Frist als Tag in Berliner Zeit; ohne Frist nur mit Grund).
// Stand wird abgeleitet: "wartet", solange ein Wartepunkt offen ist, sonst "laeuft"; abgeschlossen und abgebrochen sind ausdrücklich.
// Läufe hängen nicht fest am Prozess (kein Fremdschlüssel): Sie überleben das Löschen, der Prozessname ist festgehalten.
// Elemente werden gegen die neueste Version des Prozesses geprüft, ihr Name wird festgehalten; die Version setzt der Leitstand selbst.
// Tabellen: Migration 5 bis 7 in server/db.js. Nur im Atelier; das Portal-Image enthält server/ nicht.
import crypto from "node:crypto";
import { neuesModdle } from "./modell-lesen.js";

export class LeitstandFehler extends Error {}

// Arten im Verlauf. frei: über lauf_eintragen schreibbar; element: Element des Modells nötig.
// Die übrigen schreibt der Leitstand selbst über das passende Werkzeug. Neue Arten nur hier ergänzen (keine Migration nötig).
export const ARTEN = {
  begonnen: { name: "Lauf begonnen" },
  schritt_erledigt: { name: "Schritt erledigt", frei: true, element: true },
  entscheidung: { name: "Entscheidung an einem Gateway", frei: true, element: true },
  zwischenstand: { name: "Zwischenstand", frei: true },
  notiz: { name: "Notiz", frei: true },
  wartet: { name: "Wartet" },
  frist_geaendert: { name: "Frist geändert" },
  wartepunkt_geaendert: { name: "Wartepunkt geändert" },
  treffer: { name: "Treffer" },
  warten_beendet: { name: "Warten beendet" },
  fortgesetzt: { name: "Fortgesetzt" },
  aufruf_gestartet: { name: "Aufruf gestartet" },
  aufruf_beendet: { name: "Aufruf beendet" },
  bezug: { name: "Bezug geändert" },
  abgeschlossen: { name: "Lauf abgeschlossen" },
  abgebrochen: { name: "Lauf abgebrochen" }
};
export const FREIE_ARTEN = Object.keys(ARTEN).filter((a) => ARTEN[a].frei);

// Wie ein Wartepunkt endet
export const WARTE_ERGEBNISSE = ["eingetroffen", "fristablauf", "entfallen"];

export const STAENDE = ["laeuft", "wartet", "abgeschlossen", "abgebrochen"];

const MAX_AUFTRAG = 300;
const MAX_TEXT = 4000;
const MAX_KURZ = 300;
const MAX_TREFFER_LISTE = 200;

// ---------- Hilfen ----------

function jetzt() {
  return new Date().toISOString();
}

// Tag in Berliner Zeit als JJJJ-MM-TT
export function berlinerTag(datum = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(datum);
}

function text(wert, { feld, max = MAX_TEXT, pflicht = false, mehrzeilig = true } = {}) {
  let t = wert == null ? "" : String(wert);
  t = t.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  t = mehrzeilig ? t.replace(/\n{3,}/g, "\n\n").trim() : t.replace(/\s+/g, " ").trim();
  if (pflicht && !t) throw new LeitstandFehler(`Bitte ${feld} angeben.`);
  if (t.length > max) throw new LeitstandFehler(`${feld} ist zu lang (höchstens ${max} Zeichen).`);
  return t;
}

// Gültiger Kalendertag JJJJ-MM-TT
export function tagAus(wert, feld = "frist") {
  const t = String(wert ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) {
    throw new LeitstandFehler(`${feld} muss ein Tag im Format JJJJ-MM-TT sein, z. B. 2027-01-01.`);
  }
  return t;
}

// Zeitpunkt zum Nachtragen: Tag (JJJJ-MM-TT, gespeichert als 12:00 UTC dieses Tages) oder ISO-Zeitpunkt; nie in der Zukunft
function zeitpunktAus(wert, feld) {
  if (wert == null || wert === "") return null;
  const t = String(wert).trim();
  const nun = jetzt();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const tag = tagAus(t, feld);
    if (tag > berlinerTag()) throw new LeitstandFehler(`${feld} liegt in der Zukunft. Nachtragen geht nur für Vergangenes.`);
    const iso = `${tag}T12:00:00.000Z`;
    return iso > nun ? nun : iso;
  }
  const d = new Date(t);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(t) || Number.isNaN(d.getTime())) throw new LeitstandFehler(`${feld} muss ein Tag (JJJJ-MM-TT) oder ein Zeitpunkt (ISO 8601) sein.`);
  if (d.getTime() > Date.now() + 5 * 60 * 1000) throw new LeitstandFehler(`${feld} liegt in der Zukunft. Nachtragen geht nur für Vergangenes.`);
  const iso = d.toISOString();
  return iso > nun ? nun : iso;
}

// Tag JJJJ-MM-TT als TT.MM.JJJJ für Texte im Verlauf
const deTag = (tag) => tag.split("-").reverse().join(".");
const fristWort = (w) => (w.frist ? `Frist ${deTag(w.frist)}` : "ohne Frist");

function bezuegeAus(wert) {
  if (wert == null || wert === "") return [];
  if (typeof wert === "string") {
    try {
      wert = JSON.parse(wert);
    } catch {
      throw new LeitstandFehler("bezuege ist kein gültiges JSON.");
    }
  }
  if (!Array.isArray(wert)) throw new LeitstandFehler('bezuege muss eine Liste sein, z. B. [{ "art": "Vorgangsakte", "wert": "VA-0076" }].');
  const gesehen = new Set();
  const ergebnis = [];
  for (const b of wert) {
    const art = text(b?.art, { feld: "art des Bezugs", max: 60, pflicht: true, mehrzeilig: false });
    const w = text(b?.wert, { feld: "wert des Bezugs", max: 120, pflicht: true, mehrzeilig: false });
    const schluessel = `${art.toLowerCase()}\u0000${w.toLowerCase()}`;
    if (gesehen.has(schluessel)) continue;
    gesehen.add(schluessel);
    ergebnis.push({ art, wert: w });
  }
  return ergebnis;
}

// Alle Flussknoten eines BPMN-XML (auch in Teilprozessen): id → { name, typ }
async function elementeAusXml(xml) {
  const { rootElement } = await neuesModdle().fromXML(xml);
  const elemente = new Map();
  const besucht = new Set();
  const gehe = (obj) => {
    if (!obj || typeof obj !== "object" || besucht.has(obj)) return;
    besucht.add(obj);
    if (typeof obj.$instanceOf === "function" && obj.$instanceOf("bpmn:FlowNode") && obj.id) {
      const name = (obj.name || "").replace(/\s+/g, " ").trim();
      elemente.set(obj.id, { name: name || artName(obj.$type), typ: obj.$type, ende: obj.$instanceOf("bpmn:EndEvent") });
    }
    for (const kind of obj.flowElements || []) gehe(kind);
  };
  for (const r of rootElement.rootElements || []) gehe(r);
  return elemente;
}

// Ersatzname für Elemente ohne Namen im Modell: die Art des Elements (nach lokalem BPMN-Typ, z. B. eventBasedGateway)
const ART_NAMEN = {
  startEvent: "Startereignis",
  intermediateCatchEvent: "Zwischenereignis",
  intermediateThrowEvent: "Zwischenereignis",
  boundaryEvent: "Angeheftetes Zwischenereignis",
  endEvent: "Endereignis",
  task: "Aufgabe",
  userTask: "Aufgabe",
  manualTask: "Aufgabe",
  serviceTask: "Aufgabe",
  scriptTask: "Aufgabe",
  sendTask: "Aufgabe",
  receiveTask: "Aufgabe",
  businessRuleTask: "Aufgabe",
  subProcess: "Teilprozess",
  callActivity: "Aufrufaktivität",
  exclusiveGateway: "Exklusives Gateway",
  parallelGateway: "Paralleles Gateway",
  eventBasedGateway: "Ereignisbasiertes Gateway",
  inclusiveGateway: "Inklusives Gateway",
  complexGateway: "Komplexes Gateway"
};
const OHNE_NAMEN = "Element ohne Namen";

export function artName(typ) {
  const lokal = String(typ || "").replace(/^.*:/, "");
  return ART_NAMEN[lokal.charAt(0).toLowerCase() + lokal.slice(1)] || OHNE_NAMEN;
}

// Art eines Elements (Phase 17.3): Sie bestimmt, auf welchem Weg das erwartete Ereignis erkannt wird.
// Empfangende Zwischenereignisse tragen ihre Ereignisart, alles andere die Elementart mit denselben Wörtern wie prozess_lesen.
const EREIGNIS_ARTEN = { timerEventDefinition: "zeit", messageEventDefinition: "nachricht", conditionalEventDefinition: "bedingt" };
const EMPFANGEND = new Set(["intermediateCatchEvent", "boundaryEvent"]);
const ELEMENT_ARTEN = {
  startEvent: "start",
  intermediateCatchEvent: "zwischen",
  intermediateThrowEvent: "zwischen",
  boundaryEvent: "zwischen",
  endEvent: "ende",
  task: "aufgabe",
  userTask: "aufgabe",
  manualTask: "aufgabe",
  serviceTask: "aufgabe",
  scriptTask: "aufgabe",
  sendTask: "aufgabe",
  receiveTask: "aufgabe",
  businessRuleTask: "aufgabe",
  subProcess: "teilprozess",
  callActivity: "aufrufaktivitaet",
  exclusiveGateway: "xor",
  parallelGateway: "und",
  eventBasedGateway: "ereignisgateway",
  inclusiveGateway: "oder",
  complexGateway: "komplex"
};
const EREIGNIS_ART_NAMEN = { zeit: "Zeitereignis", nachricht: "Nachrichtenereignis", bedingt: "Bedingtes Ereignis" };
const UNBEKANNT = "unbekannt";
// Wonach sich Wartepunkte abfragen lassen
export const WARTE_ARTEN = [...Object.keys(EREIGNIS_ART_NAMEN), ...new Set(Object.values(ELEMENT_ARTEN)), UNBEKANNT];

// Kanal eines Wartepunkts: wo das Ereignis eintrifft. Die Art trennt nur Zeit und Nachricht (auch ein Stand im System ist eine
// Nachricht, Patrick 28.12.2026), deshalb steht der Kanal am Wartepunkt. "ohne" gibt es nur als Filter.
export const KANAELE = { mail: "Mail", system: "System", gespraech: "Gespräch" };
export const OHNE_KANAL = "ohne";

// id → { typ, name, art, nach } aller Elemente eines BPMN-XML, ohne Parser (die lesenden Wege sind synchron).
// typ ist der lokale BPMN-Typ, nach sind die Ziele der ausgehenden Sequenzflüsse.
export function elementAngaben(xml) {
  const angaben = new Map();
  const fluesse = [];
  let ereignis = null;
  const entschluesselt = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(x?)([0-9a-f]+);/gi, (_, x, z) => String.fromCodePoint(parseInt(z, x ? 16 : 10))).replace(/&amp;/g, "&");
  const attribut = (text, name) => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(text);
    return m ? entschluesselt(m[1] ?? m[2]) : "";
  };
  const ohneTexte = String(xml).replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  const muster = /<(\/?)(?:[\w.-]+:)?([A-Za-z]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (let m = muster.exec(ohneTexte); m; m = muster.exec(ohneTexte)) {
    const [, schluss, typ, rest] = m;
    if (schluss) {
      if (EMPFANGEND.has(typ)) ereignis = null;
      continue;
    }
    if (EREIGNIS_ARTEN[typ] && ereignis) ereignis.art = EREIGNIS_ARTEN[typ];
    if (typ === "sequenceFlow") fluesse.push([attribut(rest, "sourceRef"), attribut(rest, "targetRef")]);
    const id = attribut(rest, "id");
    if (!id || angaben.has(id)) continue;
    const eintrag = { typ, name: attribut(rest, "name").replace(/\s+/g, " ").trim(), art: ELEMENT_ARTEN[typ] || UNBEKANNT, nach: [] };
    angaben.set(id, eintrag);
    if (EMPFANGEND.has(typ) && !/\/\s*$/.test(rest)) ereignis = eintrag;
  }
  for (const [von, nach] of fluesse) angaben.get(von)?.nach.push(nach);
  return angaben;
}

function likeMuster(wert) {
  return `%${String(wert).replace(/[\\%_]/g, (z) => `\\${z}`)}%`;
}

// ---------- Leitstand ----------

// db: DatabaseSync; holeProzess und holeVersion: aus dem Repository (holeProzess mit neuester Version unter "aktuell")
export function erstelleLeitstand(db, { holeProzess, holeVersion }) {
  const s = {
    neuerLauf: db.prepare(`
      INSERT INTO laeufe (id, nummer, prozess_id, prozess_name, auftrag, status, begonnen, version_beginn, aufruf_lauf_id, aufruf_element_id, aufruf_element_name, letzter_eintrag, erfasst)
      VALUES (?, (SELECT COALESCE(MAX(nummer), 0) + 1 FROM laeufe), ?, ?, ?, 'offen', ?, ?, ?, ?, ?, ?, ?)`),
    lauf: db.prepare("SELECT * FROM laeufe WHERE id = ?"),
    laufNummer: db.prepare("SELECT * FROM laeufe WHERE nummer = ?"),
    laufEnde: db.prepare(`
      UPDATE laeufe SET status = ?, beendet = ?, end_element_id = ?, end_element_name = ?, ohne_korrektur = ?, abschluss_notiz = ?
      WHERE id = ? AND status = 'offen'`),
    laufBeruehrt: db.prepare("UPDATE laeufe SET letzter_eintrag = MAX(letzter_eintrag, ?) WHERE id = ?"),
    prozessName: db.prepare("UPDATE laeufe SET prozess_name = ? WHERE prozess_id = ? AND prozess_name <> ?"),
    bezuege: db.prepare("SELECT art, wert FROM lauf_bezuege WHERE lauf_id = ? ORDER BY art COLLATE NOCASE, wert COLLATE NOCASE"),
    bezugNeu: db.prepare("INSERT OR IGNORE INTO lauf_bezuege (lauf_id, art, wert) VALUES (?, ?, ?)"),
    bezugWeg: db.prepare("DELETE FROM lauf_bezuege WHERE lauf_id = ? AND art = ? COLLATE NOCASE AND wert = ? COLLATE NOCASE"),
    neuerEintrag: db.prepare(`
      INSERT INTO lauf_eintraege (id, lauf_id, nr, zeit, erfasst, art, element_id, element_name, version, text, wartepunkt_id, aufgerufener_lauf_id, erkannt_von, daten)
      VALUES (?, ?, (SELECT COALESCE(MAX(nr), 0) + 1 FROM lauf_eintraege WHERE lauf_id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    eintraege: db.prepare("SELECT * FROM lauf_eintraege WHERE lauf_id = ? ORDER BY zeit, nr"),
    letzteStelle: db.prepare("SELECT element_id, element_name, art, zeit FROM lauf_eintraege WHERE lauf_id = ? AND element_id IS NOT NULL ORDER BY zeit DESC, nr DESC LIMIT 1"),
    letzteVersionImLauf: db.prepare("SELECT version FROM lauf_eintraege WHERE lauf_id = ? AND version IS NOT NULL ORDER BY nr DESC LIMIT 1"),
    neuerWartepunkt: db.prepare(`
      INSERT INTO wartepunkte (id, lauf_id, element_id, element_name, version, worauf, merkmal, erkennung, frist, bei_fristablauf, weiter_element_id, weiter_element_name, kanal, ohne_frist_grund, status, gesetzt, erfasst)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'offen', ?, ?)`),
    wartepunkt: db.prepare("SELECT * FROM wartepunkte WHERE id = ?"),
    wartepunkteLauf: db.prepare("SELECT * FROM wartepunkte WHERE lauf_id = ? ORDER BY gesetzt, erfasst"),
    offeneWartepunkteLauf: db.prepare("SELECT * FROM wartepunkte WHERE lauf_id = ? AND status = 'offen' ORDER BY frist IS NULL, frist"),
    wartepunktAendern: db.prepare(`
      UPDATE wartepunkte SET worauf = ?, merkmal = ?, erkennung = ?, frist = ?, bei_fristablauf = ?, weiter_element_id = ?, weiter_element_name = ?, kanal = ?, ohne_frist_grund = ?
      WHERE id = ? AND status = 'offen'`),
    wartepunktSchliessen: db.prepare("UPDATE wartepunkte SET status = 'geschlossen', ergebnis = ?, geschlossen = ?, schluss_notiz = ? WHERE id = ? AND status = 'offen'"),
    trefferZahl: db.prepare("SELECT COUNT(*) AS n FROM lauf_eintraege WHERE wartepunkt_id = ? AND art = 'treffer'"),
    kinder: db.prepare("SELECT * FROM laeufe WHERE aufruf_lauf_id = ? ORDER BY begonnen, nummer"),
    laeufeProzess: db.prepare("SELECT * FROM laeufe WHERE prozess_id = ? ORDER BY begonnen DESC, nummer DESC LIMIT ?"),
    anzahlLaeufeProzess: db.prepare("SELECT COUNT(*) AS n FROM laeufe WHERE prozess_id = ?"),
    zahlenJeProzess: db.prepare("SELECT prozess_id, COUNT(*) AS gesamt, SUM(status = 'offen') AS offen FROM laeufe GROUP BY prozess_id"),
    faellig: db.prepare(`
      SELECT w.*, l.nummer, l.prozess_id, l.prozess_name, l.auftrag FROM wartepunkte w JOIN laeufe l ON l.id = w.lauf_id
      WHERE w.status = 'offen' AND l.status = 'offen' AND (? IS NULL OR w.frist <= ?) ORDER BY w.frist IS NULL, w.frist, l.nummer`),
    bereichVonProzess: db.prepare("SELECT p.arbeitsbereich_id, a.name FROM prozesse p LEFT JOIN arbeitsbereiche a ON a.id = p.arbeitsbereich_id WHERE p.id = ?"),
    auswertungProzesse: db.prepare(`
      SELECT prozess_id, MAX(prozess_name) AS prozess_name, COUNT(*) AS laeufe,
             SUM(status = 'offen') AS offen, SUM(status = 'abgeschlossen') AS abgeschlossen, SUM(status = 'abgebrochen') AS abgebrochen,
             SUM(status = 'abgeschlossen' AND ohne_korrektur = 1) AS ohne_korrektur, SUM(status = 'abgeschlossen' AND ohne_korrektur = 0) AS mit_korrektur,
             SUM(aufruf_lauf_id IS NOT NULL) AS als_aufruf
      FROM laeufe WHERE begonnen >= ? GROUP BY prozess_id ORDER BY laeufe DESC, prozess_name COLLATE NOCASE`),
    auswertungAufrufe: db.prepare(`
      SELECT k.prozess_id, MAX(k.prozess_name) AS prozess_name, e.prozess_id AS von_prozess_id, MAX(e.prozess_name) AS von_prozess_name,
             k.aufruf_element_id AS von_element_id, MAX(k.aufruf_element_name) AS von_element_name, COUNT(*) AS aufrufe,
             SUM(k.status = 'abgebrochen') AS abgebrochen
      FROM laeufe k JOIN laeufe e ON e.id = k.aufruf_lauf_id WHERE k.begonnen >= ?
      GROUP BY k.prozess_id, e.prozess_id, k.aufruf_element_id ORDER BY aufrufe DESC`),
    auswertungEnden: db.prepare(`
      SELECT prozess_id, end_element_id, MAX(end_element_name) AS end_element_name, COUNT(*) AS anzahl,
             SUM(ohne_korrektur = 1) AS ohne_korrektur, SUM(ohne_korrektur = 0) AS mit_korrektur
      FROM laeufe WHERE status = 'abgeschlossen' AND begonnen >= ? GROUP BY prozess_id, end_element_id ORDER BY anzahl DESC`)
  };

  // Anzeigename eines Elements: gespeicherter Name, sonst die Art aus der neuesten Version (Einträge vor dem Ersatznamen)
  const angabenCache = new Map();
  function neuesteAngaben(prozessId) {
    const prozess = holeProzess(prozessId);
    if (!prozess || !prozess.aktuell) return null;
    let eintrag = angabenCache.get(prozessId);
    if (!eintrag || eintrag.version !== prozess.aktuell.version) {
      eintrag = { version: prozess.aktuell.version, angaben: elementAngaben(prozess.aktuell.bpmn_xml) };
      angabenCache.set(prozessId, eintrag);
    }
    return eintrag;
  }
  function anzeige(prozessId, elementId, name) {
    if (name) return name;
    if (!elementId) return "";
    const neueste = neuesteAngaben(prozessId);
    return neueste ? artName(neueste.angaben.get(elementId)?.typ) : OHNE_NAMEN;
  }

  // Art der Wartestelle aus der neuesten Version; fehlt das Element dort, aus der Version, in der der Wartepunkt gesetzt wurde.
  // Am ereignisbasierten Gateway kommen die Ereignisse dahinter mit: Dort wartet der Lauf auf jedes davon.
  function artAngaben(prozessId, elementId, version) {
    const neueste = neuesteAngaben(prozessId);
    let angaben = neueste?.angaben;
    if (!angaben?.has(elementId)) {
      const alt = neueste && version != null && version !== neueste.version ? holeVersion(prozessId, version) : null;
      angaben = alt ? elementAngaben(alt.bpmn_xml) : null;
    }
    const e = angaben?.get(elementId);
    if (!e) return { art: UNBEKANNT, art_name: "Unbekannt (Element nicht mehr im Modell)" };
    const benannt = (x) => ({ art: x.art, art_name: EREIGNIS_ART_NAMEN[x.art] || artName(x.typ) });
    return {
      ...benannt(e),
      ...(e.typ === "eventBasedGateway"
        ? { ereignisse: e.nach.filter((id) => angaben.has(id)).map((id) => ({ element_id: id, element: angaben.get(id).name || artName(angaben.get(id).typ), ...benannt(angaben.get(id)) })) }
        : {})
    };
  }
  // Gewartet wird an empfangenden Zwischenereignissen und am ereignisbasierten Gateway, hinter dem ein Nachrichtenereignis liegt.
  const istWartestelle = (prozessId, elementId) => {
    const angaben = neuesteAngaben(prozessId)?.angaben;
    const e = angaben?.get(elementId);
    if (e?.typ === "eventBasedGateway") return e.nach.some((id) => angaben.get(id)?.art === "nachricht");
    return EMPFANGEND.has(e?.typ);
  };

  const istFaellig = (w) => w.frist !== null && w.frist <= berlinerTag();

  function kanalAus(wert, { filter = false } = {}) {
    const kanal = String(wert ?? "").trim().toLowerCase();
    if (!kanal || KANAELE[kanal] || (filter && kanal === OHNE_KANAL)) return kanal;
    throw new LeitstandFehler(`kanal muss einer davon sein: ${[...Object.keys(KANAELE), ...(filter ? [OHNE_KANAL] : [])].join(", ")}.`);
  }
  const kanalAngaben = (w) => ({ kanal: w.kanal, kanal_name: KANAELE[w.kanal] || "" });

  // Filter nach Art; ein ereignisbasiertes Gateway passt auch zu den Arten der Ereignisse dahinter
  function artFilter(wert) {
    const art = String(wert ?? "").trim().toLowerCase();
    if (!art) return () => true;
    if (!WARTE_ARTEN.includes(art)) throw new LeitstandFehler(`art muss eine davon sein: ${WARTE_ARTEN.join(", ")}.`);
    return (w) => w.art === art || (w.ereignisse || []).some((e) => e.art === art);
  }
  // Element eines gespeicherten Wartepunkts oder Laufs für einen neuen Eintrag, mit Ersatzname
  const elementVon = (prozessId, id, name) => (id ? { id, name: anzeige(prozessId, id, name) } : null);

  function inTransaktion(fn) {
    db.exec("BEGIN");
    try {
      const ergebnis = fn();
      db.exec("COMMIT");
      return ergebnis;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  // Lauf über id (UUID), Nummer (12) oder "L-12"
  function holeLaufRoh(wert) {
    const t = String(wert ?? "").trim();
    const nr = /^(?:L-?)?(\d+)$/i.exec(t);
    const lauf = nr ? s.laufNummer.get(Number(nr[1])) : s.lauf.get(t);
    if (!lauf) throw new LeitstandFehler(`Lauf "${t}" nicht gefunden. laeufe_suchen zeigt die Läufe.`);
    return lauf;
  }

  function offenerLauf(wert) {
    const lauf = holeLaufRoh(wert);
    if (lauf.status !== "offen") throw new LeitstandFehler(`Lauf L-${lauf.nummer} ist schon ${lauf.status}. Ein beendeter Lauf nimmt keine Einträge mehr an.`);
    return lauf;
  }

  function offenerWartepunkt(id) {
    const w = s.wartepunkt.get(String(id ?? "").trim());
    if (!w) throw new LeitstandFehler(`Wartepunkt "${String(id ?? "").trim()}" nicht gefunden. lauf_lesen oder wartepunkte_suchen zeigen die Wartepunkte.`);
    if (w.status !== "offen") throw new LeitstandFehler("Der Wartepunkt ist schon geschlossen.");
    const lauf = s.lauf.get(w.lauf_id);
    if (lauf.status !== "offen") throw new LeitstandFehler(`Lauf L-${lauf.nummer} ist schon ${lauf.status}.`);
    return { w, lauf };
  }

  // Neueste Version des Prozesses mit ihren Elementen; null, wenn der Prozess gelöscht ist
  async function stand(prozessId, { pflicht = true } = {}) {
    const prozess = holeProzess(prozessId);
    if (!prozess || !prozess.aktuell) {
      if (pflicht) throw new LeitstandFehler(`Den Prozess "${prozessId}" gibt es nicht (mehr). prozesse_auflisten zeigt alle Prozesse.`);
      return null;
    }
    // Umbenennungen nachziehen, damit Listen den aktuellen Namen zeigen
    s.prozessName.run(prozess.name, prozess.id, prozess.name);
    return { prozess, version: prozess.aktuell.version, elemente: await elementeAusXml(prozess.aktuell.bpmn_xml) };
  }

  function element(st, id, feld) {
    const eid = String(id ?? "").trim();
    if (!eid) throw new LeitstandFehler(`Bitte ${feld} angeben (id eines Elements aus prozess_lesen).`);
    const e = st.elemente.get(eid);
    if (!e) throw new LeitstandFehler(`${feld}: Das Element "${eid}" gibt es in Version ${st.version} von „${st.prozess.name}“ nicht. prozess_lesen zeigt die ids.`);
    return { id: eid, name: e.name, ende: e.ende };
  }

  function optionalesElement(st, id, feld) {
    return id == null || String(id).trim() === "" ? null : element(st, id, feld);
  }

  function eintrag(laufId, { art, zeit = null, element: el = null, version = null, text: t = "", wartepunktId = null, aufgerufenerLaufId = null, erkanntVon = "", daten = null }) {
    const erfasst = jetzt();
    const wann = zeit || erfasst;
    const id = crypto.randomUUID();
    s.neuerEintrag.run(id, laufId, laufId, wann, erfasst, art, el?.id || null, el?.name || "", version, t, wartepunktId, aufgerufenerLaufId, erkanntVon, daten ? JSON.stringify(daten) : "");
    s.laufBeruehrt.run(wann, laufId);
    return id;
  }

  function standVon(lauf) {
    if (lauf.status !== "offen") return lauf.status;
    return s.offeneWartepunkteLauf.all(lauf.id).length ? "wartet" : "laeuft";
  }

  function bereich(lauf) {
    const b = s.bereichVonProzess.get(lauf.prozess_id);
    return b ? { arbeitsbereich_id: b.arbeitsbereich_id, arbeitsbereich: b.name || "" } : { arbeitsbereich_id: null, arbeitsbereich: "", prozess_geloescht: true };
  }

  function wartepunktAusgabe(w, { mitLauf = null } = {}) {
    const prozessId = (mitLauf || s.lauf.get(w.lauf_id)).prozess_id;
    return {
      wartepunkt_id: w.id,
      ...(mitLauf ? { lauf_id: mitLauf.id, lauf: `L-${mitLauf.nummer}`, prozess_id: mitLauf.prozess_id, prozess: mitLauf.prozess_name, auftrag: mitLauf.auftrag } : {}),
      status: w.status,
      element_id: w.element_id,
      element: anzeige(prozessId, w.element_id, w.element_name),
      ...artAngaben(prozessId, w.element_id, w.version),
      ...kanalAngaben(w),
      worauf: w.worauf,
      merkmal: w.merkmal,
      erkennung: w.erkennung,
      frist: w.frist,
      ohne_frist_grund: w.ohne_frist_grund,
      faellig: w.status === "offen" && istFaellig(w),
      bei_fristablauf: w.bei_fristablauf,
      weiter_bei_element_id: w.weiter_element_id,
      weiter_bei: anzeige(prozessId, w.weiter_element_id, w.weiter_element_name),
      seit: w.gesetzt,
      erfasst: w.erfasst,
      nachgetragen: w.gesetzt !== w.erfasst,
      version: w.version,
      treffer: s.trefferZahl.get(w.id).n,
      ...(w.status !== "offen" ? { ergebnis: w.ergebnis, geschlossen: w.geschlossen, notiz: w.schluss_notiz } : {})
    };
  }

  // Kurzfassung für Listen
  function laufKurz(lauf) {
    const offen = s.offeneWartepunkteLauf.all(lauf.id);
    const eltern = lauf.aufruf_lauf_id ? s.lauf.get(lauf.aufruf_lauf_id) : null;
    const stelle = s.letzteStelle.get(lauf.id);
    return {
      lauf_id: lauf.id,
      lauf: `L-${lauf.nummer}`,
      prozess_id: lauf.prozess_id,
      prozess: lauf.prozess_name,
      ...bereich(lauf),
      auftrag: lauf.auftrag,
      stand: standVon(lauf),
      begonnen: lauf.begonnen,
      letzter_eintrag: lauf.letzter_eintrag,
      ...(lauf.beendet ? { beendet: lauf.beendet } : {}),
      bezuege: s.bezuege.all(lauf.id).map(({ art, wert }) => ({ art, wert })),
      ...(stelle ? { stelle: { element_id: stelle.element_id, element: anzeige(lauf.prozess_id, stelle.element_id, stelle.element_name), art: stelle.art, art_name: ARTEN[stelle.art]?.name || stelle.art, zeit: stelle.zeit } } : {}),
      wartet_auf: offen.map((w) => ({ wartepunkt_id: w.id, element: anzeige(lauf.prozess_id, w.element_id, w.element_name), ...artAngaben(lauf.prozess_id, w.element_id, w.version), ...kanalAngaben(w), worauf: w.worauf, merkmal: w.merkmal, frist: w.frist, ohne_frist_grund: w.ohne_frist_grund, faellig: istFaellig(w) })),
      ...(eltern ? { aufgerufen_von: { lauf_id: eltern.id, lauf: `L-${eltern.nummer}`, prozess: eltern.prozess_name, schritt_id: lauf.aufruf_element_id, schritt: anzeige(eltern.prozess_id, lauf.aufruf_element_id, lauf.aufruf_element_name) } } : {}),
      aufrufe: s.kinder.all(lauf.id).map((k) => ({ lauf_id: k.id, lauf: `L-${k.nummer}`, prozess: k.prozess_name, stand: standVon(k) })),
      ...(lauf.status === "abgeschlossen"
        ? { abschluss: { endereignis_id: lauf.end_element_id, endereignis: anzeige(lauf.prozess_id, lauf.end_element_id, lauf.end_element_name), ohne_korrektur: lauf.ohne_korrektur === 1, notiz: lauf.abschluss_notiz } }
        : {}),
      ...(lauf.status === "abgebrochen" ? { abbruch: { grund: lauf.abschluss_notiz } } : {})
    };
  }

  function laufVoll(lauf) {
    return {
      ...laufKurz(lauf),
      erfasst: lauf.erfasst,
      nachgetragen: lauf.begonnen !== lauf.erfasst,
      version_beginn: lauf.version_beginn,
      wartepunkte: s.wartepunkteLauf.all(lauf.id).map((w) => wartepunktAusgabe(w)),
      verlauf: s.eintraege.all(lauf.id).map((e) => ({
        nr: e.nr,
        zeit: e.zeit,
        erfasst: e.erfasst,
        nachgetragen: e.zeit !== e.erfasst,
        art: e.art,
        art_name: ARTEN[e.art]?.name || e.art,
        ...(e.element_id ? { element_id: e.element_id, element: anzeige(lauf.prozess_id, e.element_id, e.element_name) } : {}),
        version: e.version,
        text: e.text,
        ...(e.wartepunkt_id ? { wartepunkt_id: e.wartepunkt_id } : {}),
        ...(e.aufgerufener_lauf_id ? { aufgerufener_lauf_id: e.aufgerufener_lauf_id } : {}),
        ...(e.erkannt_von ? { erkannt_von: e.erkannt_von } : {}),
        ...(e.daten ? { daten: JSON.parse(e.daten) } : {})
      }))
    };
  }

  // Einen Lauf beenden (abgeschlossen oder abgebrochen): offene Wartepunkte entfallen mit, beim aufrufenden Lauf steht "Aufruf beendet"
  function beende(lauf, { status, endElement = null, ohneKorrektur = null, notiz, version }) {
    const zeit = jetzt();
    const entfallen = [];
    for (const w of s.offeneWartepunkteLauf.all(lauf.id)) {
      s.wartepunktSchliessen.run("entfallen", zeit, `Mit dem Lauf ${status}.`, w.id);
      eintrag(lauf.id, { art: "warten_beendet", element: elementVon(lauf.prozess_id, w.element_id, w.element_name), version, text: `Wartepunkt entfällt, Lauf ${status}.`, wartepunktId: w.id, daten: { ergebnis: "entfallen" } });
      entfallen.push({ wartepunkt_id: w.id, element_id: w.element_id, element: anzeige(lauf.prozess_id, w.element_id, w.element_name), worauf: w.worauf, frist: w.frist, ergebnis: "entfallen" });
    }
    s.laufEnde.run(status, zeit, endElement?.id || null, endElement?.name || "", ohneKorrektur == null ? null : ohneKorrektur ? 1 : 0, notiz, lauf.id);
    eintrag(lauf.id, { art: status, element: endElement, version, text: notiz, daten: status === "abgeschlossen" ? { ohne_korrektur: ohneKorrektur } : null });
    if (lauf.aufruf_lauf_id) {
      const eltern = s.lauf.get(lauf.aufruf_lauf_id);
      if (eltern && eltern.status === "offen") {
        eintrag(eltern.id, {
          art: "aufruf_beendet",
          element: elementVon(eltern.prozess_id, lauf.aufruf_element_id, lauf.aufruf_element_name),
          text: `L-${lauf.nummer} „${lauf.prozess_name}“ ${status}${endElement ? `: ${endElement.name || endElement.id}` : ""}.`,
          aufgerufenerLaufId: lauf.id
        });
      }
    }
    const offeneAufrufe = s.kinder.all(lauf.id).filter((k) => k.status === "offen").map((k) => `L-${k.nummer}`);
    return { entfallen, offeneAufrufe };
  }

  function neuerLauf({ st, auftrag, bezuege, beginn, textStart, aufruf = null }) {
    const id = crypto.randomUUID();
    const erfasst = jetzt();
    const begonnen = beginn || erfasst;
    s.neuerLauf.run(id, st.prozess.id, st.prozess.name, auftrag, begonnen, st.version, aufruf?.laufId || null, aufruf?.element.id || null, aufruf?.element.name || "", begonnen, erfasst);
    for (const b of bezuege) s.bezugNeu.run(id, b.art, b.wert);
    eintrag(id, { art: "begonnen", zeit: beginn || null, version: st.version, text: textStart || auftrag });
    return s.lauf.get(id);
  }

  return {
    // ---------- Schreiben ----------

    async laufAnlegen({ prozessId, auftrag, bezuege, beginn, text: t }) {
      const st = await stand(prozessId);
      const werte = {
        auftrag: text(auftrag, { feld: "auftrag", max: MAX_AUFTRAG, pflicht: true, mehrzeilig: false }),
        bezuege: bezuegeAus(bezuege),
        beginn: zeitpunktAus(beginn, "beginn"),
        textStart: text(t, { feld: "text" })
      };
      const lauf = inTransaktion(() => neuerLauf({ st, ...werte }));
      return laufVoll(lauf);
    },

    async aufrufStarten({ laufId, elementId, prozessId, auftrag, bezuege, text: t }) {
      const eltern = offenerLauf(laufId);
      const stEltern = await stand(eltern.prozess_id);
      const schritt = element(stEltern, elementId, "element_id (aufrufender Schritt)");
      const st = await stand(prozessId);
      const werte = {
        auftrag: text(auftrag, { feld: "auftrag", max: MAX_AUFTRAG, pflicht: true, mehrzeilig: false }),
        bezuege: bezuegeAus(bezuege),
        textStart: text(t, { feld: "text" })
      };
      const kind = inTransaktion(() => {
        const k = neuerLauf({ st, ...werte, beginn: null, aufruf: { laufId: eltern.id, element: schritt } });
        eintrag(eltern.id, { art: "aufruf_gestartet", element: schritt, version: stEltern.version, text: `L-${k.nummer} „${st.prozess.name}“: ${werte.auftrag}`, aufgerufenerLaufId: k.id });
        return k;
      });
      return { aufgerufener_lauf: laufVoll(kind), aufrufender_lauf: laufKurz(s.lauf.get(eltern.id)) };
    },

    async eintragen({ laufId, art, elementId, text: t, zeitpunkt }) {
      const lauf = offenerLauf(laufId);
      const a = String(art ?? "").trim();
      if (!ARTEN[a]?.frei) {
        throw new LeitstandFehler(`art "${a}" geht hier nicht. Erlaubt: ${FREIE_ARTEN.join(", ")}. Warten, Treffer, Fortsetzen, Aufrufe und das Ende haben eigene Werkzeuge.`);
      }
      const st = await stand(lauf.prozess_id, { pflicht: false });
      if (!st && elementId) throw new LeitstandFehler("Der Prozess ist gelöscht; Einträge gehen nur noch ohne element_id.");
      const el = st ? (ARTEN[a].element ? element(st, elementId, "element_id") : optionalesElement(st, elementId, "element_id")) : null;
      const werte = { text: text(t, { feld: "text", pflicht: !el }), zeit: zeitpunktAus(zeitpunkt, "zeitpunkt") };
      inTransaktion(() => eintrag(lauf.id, { art: a, element: el, version: st?.version ?? null, text: werte.text, zeit: werte.zeit }));
      return laufKurz(s.lauf.get(lauf.id));
    },

    setzeBezug({ laufId, art, wert, entfernen = false }) {
      const lauf = offenerLauf(laufId);
      const [b] = bezuegeAus([{ art, wert }]);
      inTransaktion(() => {
        if (entfernen) {
          if (s.bezugWeg.run(lauf.id, b.art, b.wert).changes === 0) throw new LeitstandFehler(`Den Bezug ${b.art} ${b.wert} hat der Lauf nicht.`);
          eintrag(lauf.id, { art: "bezug", text: `Bezug entfernt: ${b.art} ${b.wert}` });
        } else if (s.bezugNeu.run(lauf.id, b.art, b.wert).changes > 0) {
          eintrag(lauf.id, { art: "bezug", text: `Bezug ergänzt: ${b.art} ${b.wert}` });
        }
      });
      return laufKurz(s.lauf.get(lauf.id));
    },

    // Weiter mit der neuesten Version; meldet, wenn sich die Version geändert hat oder eine Wartestelle dort fehlt
    async fortsetzen({ laufId, elementId, text: t }) {
      const lauf = offenerLauf(laufId);
      const st = await stand(lauf.prozess_id);
      const el = optionalesElement(st, elementId, "element_id");
      const notiz = text(t, { feld: "text" });
      const vorher = s.letzteVersionImLauf.get(lauf.id)?.version ?? lauf.version_beginn;
      const hinweise = [];
      if (vorher != null && vorher !== st.version) hinweise.push(`Der Prozess hat inzwischen Version ${st.version} (zuletzt im Lauf: Version ${vorher}). Weiter gilt Version ${st.version}; vorher prozess_lesen.`);
      for (const w of s.offeneWartepunkteLauf.all(lauf.id)) {
        if (!st.elemente.has(w.element_id)) hinweise.push(`Wartepunkt ${w.id}: Die Wartestelle „${anzeige(lauf.prozess_id, w.element_id, w.element_name)}“ gibt es in Version ${st.version} nicht mehr.`);
        if (w.weiter_element_id && !st.elemente.has(w.weiter_element_id)) hinweise.push(`Wartepunkt ${w.id}: Die Stelle zum Weitermachen „${anzeige(lauf.prozess_id, w.weiter_element_id, w.weiter_element_name)}“ gibt es in Version ${st.version} nicht mehr.`);
      }
      inTransaktion(() => eintrag(lauf.id, { art: "fortgesetzt", element: el, version: st.version, text: notiz, daten: vorher != null && vorher !== st.version ? { version_vorher: vorher } : null }));
      return { ...laufVoll(s.lauf.get(lauf.id)), hinweise };
    },

    async abschliessen({ laufId, endereignisId, ohneKorrektur, notiz }) {
      const lauf = offenerLauf(laufId);
      if (typeof ohneKorrektur !== "boolean") throw new LeitstandFehler("Bitte ohne_korrektur angeben: true, wenn der Lauf ohne Korrektur durch Patrick durchlief, sonst false.");
      const st = await stand(lauf.prozess_id, { pflicht: false });
      if (!st) throw new LeitstandFehler("Der Prozess ist gelöscht; ein Abschluss mit Endereignis geht nicht mehr. lauf_abbrechen beendet den Lauf.");
      const ende = element(st, endereignisId, "endereignis_id");
      if (!ende.ende) throw new LeitstandFehler(`„${ende.name || ende.id}“ ist kein Endereignis. prozess_lesen zeigt die Endereignisse (typ "ende").`);
      const n = text(notiz, { feld: "notiz", max: MAX_KURZ * 2, pflicht: true });
      const folgen = inTransaktion(() => beende(lauf, { status: "abgeschlossen", endElement: ende, ohneKorrektur, notiz: n, version: st.version }));
      return { ...laufVoll(s.lauf.get(lauf.id)), geschlossene_wartepunkte: folgen.entfallen, ...hinweiseBeimEnde(folgen) };
    },

    async abbrechen({ laufId, grund }) {
      const lauf = offenerLauf(laufId);
      const g = text(grund, { feld: "grund", max: MAX_KURZ * 2, pflicht: true });
      const st = await stand(lauf.prozess_id, { pflicht: false });
      const folgen = inTransaktion(() => beende(lauf, { status: "abgebrochen", notiz: g, version: st?.version ?? null }));
      return { ...laufVoll(s.lauf.get(lauf.id)), geschlossene_wartepunkte: folgen.entfallen, ...hinweiseBeimEnde(folgen) };
    },

    async wartepunktSetzen({ laufId, elementId, worauf, merkmal, erkennung, kanal, frist, ohneFristGrund, beiFristablauf, weiterBeiElementId, seit }) {
      const lauf = offenerLauf(laufId);
      const st = await stand(lauf.prozess_id);
      const el = element(st, elementId, "element_id");
      const weiter = optionalesElement(st, weiterBeiElementId, "weiter_bei_element_id");
      const ohneFrist = text(ohneFristGrund, { feld: "ohne_frist_grund", max: MAX_KURZ });
      const mitFrist = frist != null && String(frist).trim() !== "";
      if (!mitFrist && !ohneFrist) throw new LeitstandFehler("Kein Warten ohne Frist: Bitte frist als Tag angeben (JJJJ-MM-TT). Soll bewusst ohne Frist gewartet werden, ohne_frist_grund angeben.");
      if (mitFrist && ohneFrist) throw new LeitstandFehler("Bitte entweder frist oder ohne_frist_grund angeben, nicht beides.");
      const stelle = artAngaben(lauf.prozess_id, el.id, st.version);
      if (ohneFrist && stelle.art === "zeit") throw new LeitstandFehler("Am Zeitereignis ist die Frist das Datum, auf das gewartet wird. Bitte frist angeben.");
      const w = {
        worauf: text(worauf, { feld: "worauf", max: MAX_KURZ, pflicht: true }),
        merkmal: text(merkmal, { feld: "merkmal", max: 200, mehrzeilig: false }),
        erkennung: text(erkennung, { feld: "erkennung", max: MAX_KURZ * 2 }),
        kanal: kanalAus(kanal),
        frist: mitFrist ? tagAus(frist) : null,
        beiFristablauf: text(beiFristablauf, { feld: "bei_fristablauf", max: MAX_KURZ * 2 }),
        seit: zeitpunktAus(seit, "seit")
      };
      const id = crypto.randomUUID();
      inTransaktion(() => {
        const erfasst = jetzt();
        s.neuerWartepunkt.run(id, lauf.id, el.id, el.name, st.version, w.worauf, w.merkmal, w.erkennung, w.frist, w.beiFristablauf, weiter?.id || null, weiter?.name || "", w.kanal, ohneFrist, w.seit || erfasst, erfasst);
        eintrag(lauf.id, { art: "wartet", zeit: w.seit, element: el, version: st.version, text: `Wartet auf ${w.worauf}, ${fristWort(w)}${ohneFrist ? ` (${ohneFrist})` : ""}.`, wartepunktId: id });
      });
      const hinweise = w.frist && w.frist < berlinerTag() ? [`Die Frist ${w.frist} ist schon abgelaufen; der Wartepunkt ist sofort fällig.`] : [];
      if (!istWartestelle(lauf.prozess_id, el.id)) {
        hinweise.push(`„${el.name}“ (${stelle.art_name}) ist kein empfangendes Zwischenereignis und kein ereignisbasiertes Gateway mit einem Nachrichtenereignis dahinter. Der Wartepunkt ist gesetzt. Gewartet wird sonst nur an diesen Stellen; fehlt das Ereignis im Modell, dort ergänzen.`);
      }
      if (ohneFrist && (stelle.ereignisse || []).some((e) => e.art === "zeit")) {
        hinweise.push("Hinter dem Gateway liegt auch ein Zeitereignis. Ohne Frist meldet sich dieses Datum nicht.");
      }
      if (!w.kanal && stelle.art !== "zeit") {
        hinweise.push("Der Kanal fehlt (mail, system oder gespraech): wo das Ereignis eintrifft. Er steht in der Arbeitshilfe; mit wartepunkt_aendern ergänzen.");
      }
      return { wartepunkt: wartepunktAusgabe(s.wartepunkt.get(id)), lauf: laufKurz(s.lauf.get(lauf.id)), hinweise };
    },

    async wartepunktAendern({ wartepunktId, frist, ohneFristGrund, worauf, merkmal, erkennung, kanal, beiFristablauf, weiterBeiElementId, grund }) {
      const { w, lauf } = offenerWartepunkt(wartepunktId);
      const neu = { worauf: w.worauf, merkmal: w.merkmal, erkennung: w.erkennung, frist: w.frist, bei_fristablauf: w.bei_fristablauf, weiter_element_id: w.weiter_element_id, weiter_element_name: w.weiter_element_name, kanal: w.kanal, ohne_frist_grund: w.ohne_frist_grund };
      if (worauf !== undefined) neu.worauf = text(worauf, { feld: "worauf", max: MAX_KURZ, pflicht: true });
      if (merkmal !== undefined) neu.merkmal = text(merkmal, { feld: "merkmal", max: 200, mehrzeilig: false });
      if (erkennung !== undefined) neu.erkennung = text(erkennung, { feld: "erkennung", max: MAX_KURZ * 2 });
      if (kanal !== undefined) neu.kanal = kanalAus(kanal);
      if (frist !== undefined && ohneFristGrund !== undefined) throw new LeitstandFehler("Bitte entweder frist oder ohne_frist_grund angeben, nicht beides.");
      if (frist !== undefined) {
        neu.frist = tagAus(frist);
        neu.ohne_frist_grund = "";
      }
      if (ohneFristGrund !== undefined) {
        if (artAngaben(lauf.prozess_id, w.element_id, w.version).art === "zeit") throw new LeitstandFehler("Am Zeitereignis ist die Frist das Datum, auf das gewartet wird. Sie lässt sich ändern, aber nicht entfernen.");
        neu.ohne_frist_grund = text(ohneFristGrund, { feld: "ohne_frist_grund", max: MAX_KURZ, pflicht: true });
        neu.frist = null;
      }
      if (beiFristablauf !== undefined) neu.bei_fristablauf = text(beiFristablauf, { feld: "bei_fristablauf", max: MAX_KURZ * 2 });
      const st = await stand(lauf.prozess_id, { pflicht: weiterBeiElementId !== undefined && weiterBeiElementId !== "" });
      if (weiterBeiElementId !== undefined) {
        const weiter = st ? optionalesElement(st, weiterBeiElementId, "weiter_bei_element_id") : null;
        neu.weiter_element_id = weiter?.id || null;
        neu.weiter_element_name = weiter?.name || "";
      }
      const g = text(grund, { feld: "grund", max: MAX_KURZ * 2 });
      const geaendert = Object.keys(neu).filter((k) => k !== "weiter_element_name" && neu[k] !== w[k]);
      if (!geaendert.length) throw new LeitstandFehler("Es gibt nichts zu ändern: alle Angaben sind schon so.");
      const version = st?.version ?? null;
      const wp = elementVon(lauf.prozess_id, w.element_id, w.element_name);
      inTransaktion(() => {
        s.wartepunktAendern.run(neu.worauf, neu.merkmal, neu.erkennung, neu.frist, neu.bei_fristablauf, neu.weiter_element_id, neu.weiter_element_name, neu.kanal, neu.ohne_frist_grund, w.id);
        if (neu.frist !== w.frist) {
          eintrag(lauf.id, { art: "frist_geaendert", element: wp, version, text: `${neu.frist && w.frist ? `Frist von ${deTag(w.frist)} auf ${deTag(neu.frist)} geändert` : neu.frist ? `Frist ${deTag(neu.frist)} gesetzt, vorher ohne Frist` : `Wartet jetzt ohne Frist (${neu.ohne_frist_grund}), vorher ${deTag(w.frist)}`}.${g ? ` ${g}` : ""}`, wartepunktId: w.id, daten: { frist_alt: w.frist, frist_neu: neu.frist } });
        }
        const sonst = geaendert.filter((k) => k !== "frist" && !(k === "ohne_frist_grund" && neu.frist !== w.frist));
        if (sonst.length) {
          const daten = Object.fromEntries(sonst.map((k) => [k, { alt: w[k], neu: neu[k] }]));
          eintrag(lauf.id, { art: "wartepunkt_geaendert", element: wp, version, text: `Geändert: ${sonst.join(", ")}.${g ? ` ${g}` : ""}`, wartepunktId: w.id, daten });
        }
      });
      return { wartepunkt: wartepunktAusgabe(s.wartepunkt.get(w.id)), lauf: laufKurz(s.lauf.get(lauf.id)) };
    },

    async wartepunktSchliessen({ wartepunktId, ergebnis, text: t }) {
      const { w, lauf } = offenerWartepunkt(wartepunktId);
      const e = String(ergebnis ?? "").trim();
      if (!WARTE_ERGEBNISSE.includes(e)) throw new LeitstandFehler(`ergebnis muss eines davon sein: ${WARTE_ERGEBNISSE.join(", ")}.`);
      const notiz = text(t, { feld: "text", pflicht: true });
      const st = await stand(lauf.prozess_id, { pflicht: false });
      inTransaktion(() => {
        s.wartepunktSchliessen.run(e, jetzt(), notiz, w.id);
        eintrag(lauf.id, { art: "warten_beendet", element: elementVon(lauf.prozess_id, w.element_id, w.element_name), version: st?.version ?? null, text: notiz, wartepunktId: w.id, daten: { ergebnis: e } });
      });
      return { wartepunkt: wartepunktAusgabe(s.wartepunkt.get(w.id)), lauf: laufKurz(s.lauf.get(lauf.id)) };
    },

    // Ein Treffer ist ein Hinweis; der Wartepunkt bleibt offen, bis Claude ihn prüft und schließt
    async trefferVermerken({ wartepunktId, erkanntVon, text: t }) {
      const { w, lauf } = offenerWartepunkt(wartepunktId);
      const von = text(erkanntVon, { feld: "erkannt_von", max: 60, pflicht: true, mehrzeilig: false });
      const notiz = text(t, { feld: "text", pflicht: true });
      const st = await stand(lauf.prozess_id, { pflicht: false });
      inTransaktion(() => eintrag(lauf.id, { art: "treffer", element: elementVon(lauf.prozess_id, w.element_id, w.element_name), version: st?.version ?? null, text: notiz, wartepunktId: w.id, erkanntVon: von }));
      return { wartepunkt: wartepunktAusgabe(s.wartepunkt.get(w.id)), lauf: laufKurz(s.lauf.get(lauf.id)), hinweis: "Der Wartepunkt bleibt offen. Nach der Prüfung mit wartepunkt_schliessen schließen." };
    },

    // ---------- Lesen ----------

    lauf(laufId) {
      return laufVoll(holeLaufRoh(laufId));
    },

    // stand: offen (läuft und wartet), laeuft, wartet, abgeschlossen, abgebrochen, alle
    suchen({ stand: st = "offen", prozessId, bezug, merkmal, text: t, max = 50 } = {}) {
      const erlaubt = ["offen", "alle", ...STAENDE];
      const gesucht = String(st || "offen").trim();
      if (!erlaubt.includes(gesucht)) throw new LeitstandFehler(`stand muss eines davon sein: ${erlaubt.join(", ")}.`);
      const bedingungen = [];
      const werte = [];
      if (gesucht === "offen" || gesucht === "laeuft" || gesucht === "wartet") bedingungen.push("l.status = 'offen'");
      else if (gesucht !== "alle") { bedingungen.push("l.status = ?"); werte.push(gesucht); }
      if (gesucht === "wartet") bedingungen.push("EXISTS (SELECT 1 FROM wartepunkte w WHERE w.lauf_id = l.id AND w.status = 'offen')");
      if (gesucht === "laeuft") bedingungen.push("NOT EXISTS (SELECT 1 FROM wartepunkte w WHERE w.lauf_id = l.id AND w.status = 'offen')");
      if (prozessId) { bedingungen.push("l.prozess_id = ?"); werte.push(String(prozessId).trim()); }
      if (bezug) {
        bedingungen.push("EXISTS (SELECT 1 FROM lauf_bezuege b WHERE b.lauf_id = l.id AND (b.wert LIKE ? ESCAPE '\\' OR (b.art || ' ' || b.wert) LIKE ? ESCAPE '\\'))");
        werte.push(likeMuster(bezug), likeMuster(bezug));
      }
      if (merkmal) {
        bedingungen.push("EXISTS (SELECT 1 FROM wartepunkte w WHERE w.lauf_id = l.id AND w.merkmal LIKE ? ESCAPE '\\')");
        werte.push(likeMuster(merkmal));
      }
      if (t) {
        const m = likeMuster(t);
        bedingungen.push(`(l.auftrag LIKE ? ESCAPE '\\' OR l.prozess_name LIKE ? ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM lauf_bezuege b WHERE b.lauf_id = l.id AND (b.art LIKE ? ESCAPE '\\' OR b.wert LIKE ? ESCAPE '\\'))
          OR EXISTS (SELECT 1 FROM wartepunkte w WHERE w.lauf_id = l.id AND (w.worauf LIKE ? ESCAPE '\\' OR w.merkmal LIKE ? ESCAPE '\\' OR w.erkennung LIKE ? ESCAPE '\\'))
          OR EXISTS (SELECT 1 FROM lauf_eintraege e WHERE e.lauf_id = l.id AND e.text LIKE ? ESCAPE '\\'))`);
        werte.push(m, m, m, m, m, m, m, m);
      }
      const grenze = Math.min(Math.max(Number(max) || 50, 1), MAX_TREFFER_LISTE);
      const sql = `SELECT l.* FROM laeufe l ${bedingungen.length ? `WHERE ${bedingungen.join(" AND ")}` : ""} ORDER BY l.letzter_eintrag DESC, l.nummer DESC LIMIT ${grenze}`;
      return db.prepare(sql).all(...werte).map(laufKurz);
    },

    laeufeDesProzesses(prozessId, { max = 50 } = {}) {
      const id = String(prozessId ?? "").trim();
      const grenze = Math.min(Math.max(Number(max) || 50, 1), MAX_TREFFER_LISTE);
      return { gesamt: s.anzahlLaeufeProzess.get(id).n, laeufe: s.laeufeProzess.all(id, grenze).map(laufKurz) };
    },

    // Zahl der Läufe je Prozess (gesamt und offen) für die Karten im Prozessregister
    zahlenJeProzess() {
      return new Map(s.zahlenJeProzess.all().map((z) => [z.prozess_id, { gesamt: Number(z.gesamt), offen: Number(z.offen || 0) }]));
    },

    anzahlLaeufe(prozessId) {
      return s.anzahlLaeufeProzess.get(String(prozessId ?? "")).n;
    },

    // Wartepunkte (Standard: nur offene) nach Merkmal, Bezug oder Text
    // Ergebnis: { gesamt, wartepunkte }; gesamt zählt alle Passenden, auch über max hinaus
    wartepunkteSuchen({ merkmal, bezug, text: t, art, kanal, ohneFrist = false, nurOffen = true, max = 100 } = {}) {
      const passt = artFilter(art);
      const k = kanalAus(kanal, { filter: true });
      const bedingungen = [];
      const werte = [];
      if (k) { bedingungen.push("w.kanal = ?"); werte.push(k === OHNE_KANAL ? "" : k); }
      if (ohneFrist) bedingungen.push("w.frist IS NULL");
      if (nurOffen) bedingungen.push("w.status = 'offen' AND l.status = 'offen'");
      if (merkmal) { bedingungen.push("w.merkmal LIKE ? ESCAPE '\\'"); werte.push(likeMuster(merkmal)); }
      if (bezug) {
        bedingungen.push("EXISTS (SELECT 1 FROM lauf_bezuege b WHERE b.lauf_id = l.id AND (b.wert LIKE ? ESCAPE '\\' OR (b.art || ' ' || b.wert) LIKE ? ESCAPE '\\'))");
        werte.push(likeMuster(bezug), likeMuster(bezug));
      }
      if (t) {
        const m = likeMuster(t);
        bedingungen.push("(w.worauf LIKE ? ESCAPE '\\' OR w.merkmal LIKE ? ESCAPE '\\' OR w.erkennung LIKE ? ESCAPE '\\' OR w.element_name LIKE ? ESCAPE '\\' OR l.auftrag LIKE ? ESCAPE '\\')");
        werte.push(m, m, m, m, m);
      }
      const grenze = Math.min(Math.max(Number(max) || 100, 1), MAX_TREFFER_LISTE);
      const sql = `SELECT w.* FROM wartepunkte w JOIN laeufe l ON l.id = w.lauf_id ${bedingungen.length ? `WHERE ${bedingungen.join(" AND ")}` : ""} ORDER BY w.frist IS NULL, w.frist, l.nummer`;
      const alle = db.prepare(sql).all(...werte);
      const treffer = art ? alle.filter((w) => passt(artAngaben(s.lauf.get(w.lauf_id).prozess_id, w.element_id, w.version))) : alle;
      return {
        gesamt: treffer.length,
        wartepunkte: treffer.slice(0, grenze).map((w) => {
          const lauf = s.lauf.get(w.lauf_id);
          return { ...wartepunktAusgabe(w, { mitLauf: lauf }), bezuege: s.bezuege.all(lauf.id).map((b) => ({ art: b.art, wert: b.wert })) };
        })
      };
    },

    // Offene Wartepunkte offener Läufe mit Frist bis einschließlich bis (Standard: heute, Berliner Zeit).
    // alle: true liefert alle offenen Wartepunkte ohne Blick auf die Frist, auch die ohne Frist (bis und deren frist sind dann null). art und kanal filtern wie in wartepunkteSuchen.
    // Wartepunkt-ID und Frist zusammen erkennen ein To-do wieder; nach verlängerter Frist ist es ein neues.
    faelligeFristen({ bis, alle = false, art, kanal } = {}) {
      const ohneBis = bis == null || bis === "";
      if (alle && !ohneBis) throw new LeitstandFehler("Bitte entweder bis oder alle angeben, nicht beides.");
      const passt = artFilter(art);
      const k = kanalAus(kanal, { filter: true });
      const tag = alle ? null : ohneBis ? berlinerTag() : tagAus(bis, "bis");
      return {
        bis: tag,
        heute: berlinerTag(),
        fristen: s.faellig.all(tag, tag).filter((w) => !k || w.kanal === (k === OHNE_KANAL ? "" : k)).map((w) => ({
          wartepunkt_id: w.id,
          frist: w.frist,
          ohne_frist_grund: w.ohne_frist_grund,
          lauf_id: w.lauf_id,
          lauf: `L-${w.nummer}`,
          prozess_id: w.prozess_id,
          prozess: w.prozess_name,
          auftrag: w.auftrag,
          bezuege: s.bezuege.all(w.lauf_id).map(({ art, wert }) => ({ art, wert })),
          element: anzeige(w.prozess_id, w.element_id, w.element_name),
          ...artAngaben(w.prozess_id, w.element_id, w.version),
          ...kanalAngaben(w),
          worauf: w.worauf,
          merkmal: w.merkmal,
          erkennung: w.erkennung,
          bei_fristablauf: w.bei_fristablauf,
          weiter_bei: anzeige(w.prozess_id, w.weiter_element_id, w.weiter_element_name),
          seit: w.gesetzt
        })).filter(passt)
      };
    },

    // Wie oft lief welcher Prozess, abgebrochene getrennt; wie oft rief welcher Prozess an welchem Schritt einen anderen auf
    auswertung({ seit } = {}) {
      const ab = seit == null || seit === "" ? "" : tagAus(seit, "seit");
      const zahl = (n) => Number(n || 0);
      const enden = new Map();
      for (const r of s.auswertungEnden.all(ab)) {
        if (!enden.has(r.prozess_id)) enden.set(r.prozess_id, []);
        enden.get(r.prozess_id).push({ endereignis_id: r.end_element_id, endereignis: anzeige(r.prozess_id, r.end_element_id, r.end_element_name), anzahl: zahl(r.anzahl), ohne_korrektur: zahl(r.ohne_korrektur), mit_korrektur: zahl(r.mit_korrektur) });
      }
      return {
        ...(ab ? { seit: ab } : {}),
        prozesse: s.auswertungProzesse.all(ab).map((r) => ({
          prozess_id: r.prozess_id,
          prozess: r.prozess_name,
          laeufe: zahl(r.laeufe),
          offen: zahl(r.offen),
          abgeschlossen: zahl(r.abgeschlossen),
          abgebrochen: zahl(r.abgebrochen),
          ohne_korrektur: zahl(r.ohne_korrektur),
          mit_korrektur: zahl(r.mit_korrektur),
          davon_als_aufruf: zahl(r.als_aufruf),
          endereignisse: enden.get(r.prozess_id) || []
        })),
        aufrufe: s.auswertungAufrufe.all(ab).map((r) => ({
          prozess_id: r.prozess_id,
          prozess: r.prozess_name,
          von_prozess_id: r.von_prozess_id,
          von_prozess: r.von_prozess_name,
          von_schritt_id: r.von_element_id,
          von_schritt: anzeige(r.von_prozess_id, r.von_element_id, r.von_element_name),
          aufrufe: zahl(r.aufrufe),
          abgebrochen: zahl(r.abgebrochen)
        }))
      };
    }
  };

  function hinweiseBeimEnde({ entfallen, offeneAufrufe }) {
    const hinweise = [];
    if (entfallen.length) hinweise.push(`Mit dem Lauf geschlossen (entfallen): ${entfallen.map((w) => `${w.wartepunkt_id} an „${w.element || w.element_id}“, ${fristWort(w)}`).join("; ")}.`);
    if (offeneAufrufe.length) hinweise.push(`Aufgerufene Läufe sind noch offen: ${offeneAufrufe.join(", ")}. Der Leitstand beendet sie nicht selbst.`);
    return hinweise.length ? { hinweise } : {};
  }
}
