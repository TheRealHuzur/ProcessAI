// SQLite-Datenbank (in Node eingebaut). Schema-Versionen über PRAGMA user_version.
// Weitere Tabellen für Version 2 und 3 siehe docs/datenmodell.md.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { erstelleLeitstand } from "./leitstand.js";

export const MIGRATIONEN = [
  `CREATE TABLE prozesse (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     erstellt TEXT NOT NULL,
     geaendert TEXT NOT NULL
   );
   CREATE TABLE prozess_versionen (
     id TEXT PRIMARY KEY,
     prozess_id TEXT NOT NULL REFERENCES prozesse(id) ON DELETE CASCADE,
     version INTEGER NOT NULL,
     bpmn_xml TEXT NOT NULL,
     quelltext TEXT NOT NULL DEFAULT '',
     ki_modell TEXT NOT NULL DEFAULT '',
     ki_json TEXT NOT NULL DEFAULT '',
     pruefung_json TEXT NOT NULL DEFAULT '',
     notiz TEXT NOT NULL DEFAULT '',
     erstellt TEXT NOT NULL,
     UNIQUE (prozess_id, version)
   );
   CREATE INDEX idx_versionen_prozess ON prozess_versionen(prozess_id, version DESC);`,
  // Kommentare und Ergänzungsvorschläge am Schritt (Phase 8). element_name hält den Namen zum Zeitpunkt des Eintrags fest.
  `CREATE TABLE kommentare (
     id TEXT PRIMARY KEY,
     prozess_id TEXT NOT NULL REFERENCES prozesse(id) ON DELETE CASCADE,
     element_id TEXT NOT NULL,
     element_name TEXT NOT NULL DEFAULT '',
     art TEXT NOT NULL CHECK (art IN ('kommentar', 'vorschlag')),
     text TEXT NOT NULL,
     verfasst_von TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'uebernommen', 'erledigt', 'abgelehnt')),
     entschieden_von TEXT NOT NULL DEFAULT '',
     entschieden TEXT,
     version_uebernommen INTEGER,
     erstellt TEXT NOT NULL
   );
   CREATE INDEX idx_kommentare_prozess ON kommentare(prozess_id, element_id);
   CREATE INDEX idx_kommentare_status ON kommentare(status, erstellt);`,
  // Arbeitsbereiche: jeder Prozess gehört zu genau einem; vorhandene Prozesse landen in "Allgemein".
  `CREATE TABLE arbeitsbereiche (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL COLLATE NOCASE UNIQUE,
     erstellt TEXT NOT NULL
   );
   INSERT INTO arbeitsbereiche (id, name, erstellt) VALUES ('allgemein', 'Allgemein', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
   ALTER TABLE prozesse ADD COLUMN arbeitsbereich_id TEXT REFERENCES arbeitsbereiche(id);
   UPDATE prozesse SET arbeitsbereich_id = 'allgemein';
   CREATE INDEX idx_prozesse_bereich ON prozesse(arbeitsbereich_id, geaendert DESC);`,
  // Prozessregister: Ordner je Arbeitsbereich (höchstens MAX_ORDNER_TIEFE Ebenen) und Kurzbeschreibung für die Karte.
  // ordner_id NULL = oberste Ebene des Registers.
  `CREATE TABLE ordner (
     id TEXT PRIMARY KEY,
     arbeitsbereich_id TEXT NOT NULL REFERENCES arbeitsbereiche(id),
     eltern_id TEXT REFERENCES ordner(id),
     name TEXT NOT NULL,
     erstellt TEXT NOT NULL,
     geaendert TEXT NOT NULL
   );
   CREATE UNIQUE INDEX idx_ordner_name ON ordner(arbeitsbereich_id, IFNULL(eltern_id, ''), name COLLATE NOCASE);
   ALTER TABLE prozesse ADD COLUMN ordner_id TEXT REFERENCES ordner(id);
   ALTER TABLE prozesse ADD COLUMN beschreibung TEXT NOT NULL DEFAULT '';
   CREATE INDEX idx_prozesse_ordner ON prozesse(ordner_id);`,
  // Leitstand (Phase 13, server/leitstand.js): Läufe, Bezüge, Verlauf, Wartepunkte.
  // laeufe.prozess_id bewusst ohne Fremdschlüssel: Läufe überleben das Löschen des Prozesses, der Name ist festgehalten.
  // status offen/abgeschlossen/abgebrochen; "läuft" oder "wartet" ergibt sich aus offenen Wartepunkten. Zeiten ISO, frist als Tag JJJJ-MM-TT.
  `CREATE TABLE laeufe (
     id TEXT PRIMARY KEY,
     nummer INTEGER NOT NULL UNIQUE,
     prozess_id TEXT NOT NULL,
     prozess_name TEXT NOT NULL,
     auftrag TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'abgeschlossen', 'abgebrochen')),
     begonnen TEXT NOT NULL,
     beendet TEXT,
     version_beginn INTEGER,
     aufruf_lauf_id TEXT REFERENCES laeufe(id),
     aufruf_element_id TEXT,
     aufruf_element_name TEXT NOT NULL DEFAULT '',
     end_element_id TEXT,
     end_element_name TEXT NOT NULL DEFAULT '',
     ohne_korrektur INTEGER,
     abschluss_notiz TEXT NOT NULL DEFAULT '',
     letzter_eintrag TEXT NOT NULL,
     erfasst TEXT NOT NULL
   );
   CREATE INDEX idx_laeufe_status ON laeufe(status, letzter_eintrag DESC);
   CREATE INDEX idx_laeufe_prozess ON laeufe(prozess_id, begonnen DESC);
   CREATE INDEX idx_laeufe_aufruf ON laeufe(aufruf_lauf_id);
   CREATE TABLE lauf_bezuege (
     lauf_id TEXT NOT NULL REFERENCES laeufe(id),
     art TEXT NOT NULL COLLATE NOCASE,
     wert TEXT NOT NULL COLLATE NOCASE,
     PRIMARY KEY (lauf_id, art, wert)
   );
   CREATE INDEX idx_bezuege_wert ON lauf_bezuege(wert);
   CREATE TABLE lauf_eintraege (
     id TEXT PRIMARY KEY,
     lauf_id TEXT NOT NULL REFERENCES laeufe(id),
     nr INTEGER NOT NULL,
     zeit TEXT NOT NULL,
     erfasst TEXT NOT NULL,
     art TEXT NOT NULL,
     element_id TEXT,
     element_name TEXT NOT NULL DEFAULT '',
     version INTEGER,
     text TEXT NOT NULL DEFAULT '',
     wartepunkt_id TEXT,
     aufgerufener_lauf_id TEXT,
     erkannt_von TEXT NOT NULL DEFAULT '',
     daten TEXT NOT NULL DEFAULT '',
     UNIQUE (lauf_id, nr)
   );
   CREATE INDEX idx_eintraege_lauf ON lauf_eintraege(lauf_id, zeit);
   CREATE INDEX idx_eintraege_wartepunkt ON lauf_eintraege(wartepunkt_id);
   CREATE TABLE wartepunkte (
     id TEXT PRIMARY KEY,
     lauf_id TEXT NOT NULL REFERENCES laeufe(id),
     element_id TEXT NOT NULL,
     element_name TEXT NOT NULL DEFAULT '',
     version INTEGER,
     worauf TEXT NOT NULL,
     merkmal TEXT NOT NULL DEFAULT '',
     erkennung TEXT NOT NULL DEFAULT '',
     frist TEXT NOT NULL,
     bei_fristablauf TEXT NOT NULL DEFAULT '',
     weiter_element_id TEXT,
     weiter_element_name TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'geschlossen')),
     ergebnis TEXT,
     gesetzt TEXT NOT NULL,
     erfasst TEXT NOT NULL,
     geschlossen TEXT,
     schluss_notiz TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX idx_wartepunkte_offen ON wartepunkte(status, frist);
   CREATE INDEX idx_wartepunkte_lauf ON wartepunkte(lauf_id);`,
  // 6: Kanal am Wartepunkt (Phase 17.3): wo das Ereignis eintrifft; leer heißt nicht angegeben. Erlaubte Werte prüft server/leitstand.js.
  `ALTER TABLE wartepunkte ADD COLUMN kanal TEXT NOT NULL DEFAULT '';`,
  // 7: Wartepunkte ohne Frist (Phase 17.3), nur mit Grund. SQLite kann NOT NULL nicht ändern, deshalb wird die Tabelle neu gebaut.
  `CREATE TABLE wartepunkte_neu (
     id TEXT PRIMARY KEY,
     lauf_id TEXT NOT NULL REFERENCES laeufe(id),
     element_id TEXT NOT NULL,
     element_name TEXT NOT NULL DEFAULT '',
     version INTEGER,
     worauf TEXT NOT NULL,
     merkmal TEXT NOT NULL DEFAULT '',
     erkennung TEXT NOT NULL DEFAULT '',
     kanal TEXT NOT NULL DEFAULT '',
     frist TEXT,
     ohne_frist_grund TEXT NOT NULL DEFAULT '',
     bei_fristablauf TEXT NOT NULL DEFAULT '',
     weiter_element_id TEXT,
     weiter_element_name TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'geschlossen')),
     ergebnis TEXT,
     gesetzt TEXT NOT NULL,
     erfasst TEXT NOT NULL,
     geschlossen TEXT,
     schluss_notiz TEXT NOT NULL DEFAULT '',
     CHECK ((frist IS NULL) = (ohne_frist_grund <> ''))
   );
   INSERT INTO wartepunkte_neu (id, lauf_id, element_id, element_name, version, worauf, merkmal, erkennung, kanal, frist, bei_fristablauf,
                                weiter_element_id, weiter_element_name, status, ergebnis, gesetzt, erfasst, geschlossen, schluss_notiz)
     SELECT id, lauf_id, element_id, element_name, version, worauf, merkmal, erkennung, kanal, frist, bei_fristablauf,
            weiter_element_id, weiter_element_name, status, ergebnis, gesetzt, erfasst, geschlossen, schluss_notiz FROM wartepunkte;
   DROP TABLE wartepunkte;
   ALTER TABLE wartepunkte_neu RENAME TO wartepunkte;
   CREATE INDEX idx_wartepunkte_offen ON wartepunkte(status, frist);
   CREATE INDEX idx_wartepunkte_lauf ON wartepunkte(lauf_id);`
];

// Prozessregister: Ordnerebenen, Länge von Ordnernamen und Kurzbeschreibung (wie im Portal-Modul Modellierung)
export const MAX_ORDNER_TIEFE = 3;
export const MAX_ORDNER_NAME = 80;
export const MAX_KURZBESCHREIBUNG = 300;

// Arbeitsbereich für neue Prozesse ohne Angabe
export const STANDARD_BEREICH = "allgemein";

export function oeffneDatenbank(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "prozesspilot.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

  const stand = db.prepare("PRAGMA user_version").get().user_version;
  for (let i = stand; i < MIGRATIONEN.length; i += 1) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONEN[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return createRepository(db);
}

export const MAX_BEREICH_NAME = 60;

// Bereinigter Name eines Arbeitsbereichs oder "" bei leerem oder zu langem Namen (App und MCP)
export function bereichsName(wert) {
  const name = String(wert || "").replace(/\s+/g, " ").trim();
  return name.length > 0 && name.length <= MAX_BEREICH_NAME ? name : "";
}

// Fehler im Prozessregister mit HTTP-Status für die Antwort
export class OrdnerFehler extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Bereinigter Ordnername; leer oder zu lang ergibt einen OrdnerFehler
export function ordnerNameAus(wert) {
  const name = String(wert ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!name) throw new OrdnerFehler("Bitte einen Namen für den Ordner eingeben.");
  if (name.length > MAX_ORDNER_NAME) throw new OrdnerFehler(`Der Name ist zu lang (höchstens ${MAX_ORDNER_NAME} Zeichen).`);
  return name;
}

// Kurzbeschreibung für die Karte: Zeilenumbrüche bleiben, sonst keine Steuerzeichen; zu lang ergibt einen OrdnerFehler
export function kurzbeschreibungAus(wert) {
  const text = String(wert ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > MAX_KURZBESCHREIBUNG) throw new OrdnerFehler(`Die Kurzbeschreibung ist zu lang (höchstens ${MAX_KURZBESCHREIBUNG} Zeichen).`);
  return text;
}

function jetzt() {
  return new Date().toISOString();
}

function createRepository(db) {
  const stmts = {
    liste: db.prepare(`
      SELECT p.id, p.name, p.beschreibung, p.erstellt, p.geaendert, p.arbeitsbereich_id, a.name AS arbeitsbereich,
             p.ordner_id, o.name AS ordner,
             (SELECT MAX(version) FROM prozess_versionen v WHERE v.prozess_id = p.id) AS version
      FROM prozesse p LEFT JOIN arbeitsbereiche a ON a.id = p.arbeitsbereich_id LEFT JOIN ordner o ON o.id = p.ordner_id ORDER BY p.geaendert DESC`),
    listeBereich: db.prepare(`
      SELECT p.id, p.name, p.beschreibung, p.erstellt, p.geaendert, p.arbeitsbereich_id, a.name AS arbeitsbereich,
             p.ordner_id, o.name AS ordner,
             (SELECT MAX(version) FROM prozess_versionen v WHERE v.prozess_id = p.id) AS version
      FROM prozesse p LEFT JOIN arbeitsbereiche a ON a.id = p.arbeitsbereich_id LEFT JOIN ordner o ON o.id = p.ordner_id
      WHERE p.arbeitsbereich_id = ? ORDER BY p.geaendert DESC`),
    bereiche: db.prepare(`
      SELECT a.id, a.name, a.erstellt, (SELECT COUNT(*) FROM prozesse p WHERE p.arbeitsbereich_id = a.id) AS prozesse
      FROM arbeitsbereiche a ORDER BY a.name COLLATE NOCASE`),
    bereich: db.prepare("SELECT * FROM arbeitsbereiche WHERE id = ?"),
    bereichNachName: db.prepare("SELECT * FROM arbeitsbereiche WHERE name = ?"),
    neuerBereich: db.prepare("INSERT INTO arbeitsbereiche (id, name, erstellt) VALUES (?, ?, ?)"),
    bereichUmbenennen: db.prepare("UPDATE arbeitsbereiche SET name = ? WHERE id = ?"),
    // Im neuen Bereich gibt es den alten Ordner nicht: der Prozess landet dort auf der obersten Ebene
    prozessVerschieben: db.prepare("UPDATE prozesse SET arbeitsbereich_id = ?, ordner_id = NULL WHERE id = ?"),
    ordnerBereich: db.prepare("SELECT id, eltern_id AS elternId, name FROM ordner WHERE arbeitsbereich_id = ? ORDER BY name COLLATE NOCASE"),
    prozesseRegister: db.prepare(`
      SELECT id, name, beschreibung, ordner_id AS ordnerId, geaendert FROM prozesse
      WHERE arbeitsbereich_id = ? ORDER BY name COLLATE NOCASE`),
    einOrdner: db.prepare("SELECT * FROM ordner WHERE id = ?"),
    ordnerNameVergeben: db.prepare(`
      SELECT id FROM ordner WHERE arbeitsbereich_id = ? AND IFNULL(eltern_id, '') = ? AND name = ? COLLATE NOCASE AND id <> ?`),
    neuerOrdner: db.prepare("INSERT INTO ordner (id, arbeitsbereich_id, eltern_id, name, erstellt, geaendert) VALUES (?, ?, ?, ?, ?, ?)"),
    ordnerUmbenennen: db.prepare("UPDATE ordner SET name = ?, geaendert = ? WHERE id = ?"),
    unterordner: db.prepare("SELECT COUNT(*) AS n FROM ordner WHERE eltern_id = ?"),
    prozesseImOrdner: db.prepare("SELECT COUNT(*) AS n FROM prozesse WHERE ordner_id = ?"),
    ordnerLoeschen: db.prepare("DELETE FROM ordner WHERE id = ?"),
    prozessEinordnen: db.prepare("UPDATE prozesse SET ordner_id = ? WHERE id = ?"),
    prozessBeschreiben: db.prepare("UPDATE prozesse SET beschreibung = ? WHERE id = ?"),
    ordnerAlle: db.prepare("SELECT id, arbeitsbereich_id, eltern_id, name FROM ordner"),
    prozess: db.prepare("SELECT * FROM prozesse WHERE id = ?"),
    letzteVersion: db.prepare("SELECT * FROM prozess_versionen WHERE prozess_id = ? ORDER BY version DESC LIMIT 1"),
    version: db.prepare("SELECT * FROM prozess_versionen WHERE prozess_id = ? AND version = ?"),
    versionen: db.prepare("SELECT id, version, ki_modell, notiz, erstellt FROM prozess_versionen WHERE prozess_id = ? ORDER BY version DESC"),
    naechsteVersion: db.prepare("SELECT COALESCE(MAX(version), 0) + 1 AS n FROM prozess_versionen WHERE prozess_id = ?"),
    neuerProzess: db.prepare("INSERT INTO prozesse (id, name, erstellt, geaendert, arbeitsbereich_id, ordner_id, beschreibung) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    prozessAktualisieren: db.prepare("UPDATE prozesse SET name = ?, geaendert = ? WHERE id = ?"),
    neueVersion: db.prepare(`
      INSERT INTO prozess_versionen (id, prozess_id, version, bpmn_xml, quelltext, ki_modell, ki_json, pruefung_json, notiz, erstellt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    loeschen: db.prepare("DELETE FROM prozesse WHERE id = ?"),
    kommentareProzess: db.prepare("SELECT * FROM kommentare WHERE prozess_id = ? ORDER BY erstellt"),
    kommentar: db.prepare("SELECT * FROM kommentare WHERE id = ?"),
    offeneKommentare: db.prepare(`
      SELECT k.*, p.name AS prozess_name FROM kommentare k JOIN prozesse p ON p.id = k.prozess_id
      WHERE k.status = 'offen' ORDER BY k.erstellt`),
    offeneKommentareBereich: db.prepare(`
      SELECT k.*, p.name AS prozess_name FROM kommentare k JOIN prozesse p ON p.id = k.prozess_id
      WHERE k.status = 'offen' AND p.arbeitsbereich_id = ? ORDER BY k.erstellt`),
    neuerKommentar: db.prepare(`
      INSERT INTO kommentare (id, prozess_id, element_id, element_name, art, text, verfasst_von, erstellt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    kommentarEntscheiden: db.prepare(`
      UPDATE kommentare SET status = ?, text = ?, entschieden_von = ?, entschieden = ?, version_uebernommen = ?
      WHERE id = ? AND status = 'offen'`)
  };

  function eigenerOrdner(arbeitsbereichId, ordnerId) {
    const o = stmts.einOrdner.get(String(ordnerId || ""));
    if (!o || o.arbeitsbereich_id !== arbeitsbereichId) throw new OrdnerFehler("Ordner nicht gefunden.", 404);
    return o;
  }

  // Ebene eines Ordners: 1 = oberste Ebene im Register
  function ordnerTiefe(ordnerId) {
    let t = 0;
    for (let o = stmts.einOrdner.get(ordnerId); o && t <= MAX_ORDNER_TIEFE; o = o.eltern_id ? stmts.einOrdner.get(o.eltern_id) : null) t += 1;
    return t;
  }

  const repo = {
    // Ohne Angabe alle Prozesse, sonst nur die eines Arbeitsbereichs
    listeProzesse({ arbeitsbereichId = null } = {}) {
      return arbeitsbereichId ? stmts.listeBereich.all(arbeitsbereichId) : stmts.liste.all();
    },

    listeArbeitsbereiche() {
      return stmts.bereiche.all();
    },

    holeArbeitsbereich(id) {
      return stmts.bereich.get(String(id || "")) || null;
    },

    // Namen sind ohne Rücksicht auf Groß- und Kleinschreibung eindeutig; null, wenn der Name schon vergeben ist
    legeArbeitsbereichAn(name) {
      if (stmts.bereichNachName.get(name)) return null;
      const id = crypto.randomUUID();
      stmts.neuerBereich.run(id, name, jetzt());
      return stmts.bereich.get(id);
    },

    // "fehlt", "doppelt" oder der geänderte Bereich
    benenneArbeitsbereichUm(id, name) {
      if (!stmts.bereich.get(id)) return "fehlt";
      const anderer = stmts.bereichNachName.get(name);
      if (anderer && anderer.id !== id) return "doppelt";
      stmts.bereichUmbenennen.run(name, id);
      return stmts.bereich.get(id);
    },

    // Ordnet einen Prozess einem anderen Arbeitsbereich zu; ändert weder Version noch Änderungszeit
    verschiebeProzess(prozessId, arbeitsbereichId) {
      return stmts.prozessVerschieben.run(arbeitsbereichId, prozessId).changes > 0;
    },

    holeProzess(id) {
      const prozess = stmts.prozess.get(id);
      if (!prozess) return null;
      return { ...prozess, aktuell: stmts.letzteVersion.get(id) || null, versionen: stmts.versionen.all(id) };
    },

    holeVersion(prozessId, version) {
      return stmts.version.get(prozessId, version) || null;
    },

    // Legt den Prozess an, falls nötig, und speichert eine neue Version.
    // arbeitsbereichId gilt nur für neue Prozesse; bestehende bleiben in ihrem Bereich.
    // ordnerId und beschreibung: undefined lässt den bisherigen Stand (MCP), sonst neu setzen (null = oberste Ebene).
    // Der Ordner muss zum Bereich des Prozesses gehören, sonst OrdnerFehler und nichts wird gespeichert.
    speichereVersion({ prozessId, name, arbeitsbereichId = null, ordnerId, beschreibung, bpmnXml, quelltext = "", kiModell = "", kiJson = "", pruefungJson = "", notiz = "" }) {
      const zeit = jetzt();
      db.exec("BEGIN");
      try {
        let id = prozessId;
        const vorhanden = id ? stmts.prozess.get(id) : null;
        const bereich = vorhanden ? vorhanden.arbeitsbereich_id : (arbeitsbereichId || STANDARD_BEREICH);
        if (ordnerId) {
          const o = stmts.einOrdner.get(ordnerId);
          if (!o || o.arbeitsbereich_id !== bereich) throw new OrdnerFehler("Den gewählten Ordner gibt es in diesem Arbeitsbereich nicht. Bitte neu wählen.", 400);
        }
        if (!vorhanden) {
          id = crypto.randomUUID();
          stmts.neuerProzess.run(id, name || "Neuer Prozess", zeit, zeit, bereich, ordnerId || null, beschreibung || "");
        } else {
          stmts.prozessAktualisieren.run(name || vorhanden.name, zeit, id);
          if (ordnerId !== undefined) stmts.prozessEinordnen.run(ordnerId || null, id);
          if (beschreibung !== undefined) stmts.prozessBeschreiben.run(beschreibung, id);
        }
        const version = stmts.naechsteVersion.get(id).n;
        stmts.neueVersion.run(crypto.randomUUID(), id, version, bpmnXml, quelltext, kiModell, kiJson, pruefungJson, notiz, zeit);
        db.exec("COMMIT");
        return { id, version };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    // ---------- Prozessregister (Ordner je Arbeitsbereich) ----------

    // Schnittstelle des Bausteins kern/modellierung/register.js
    register(arbeitsbereichId) {
      return {
        ordner: stmts.ordnerBereich.all(arbeitsbereichId),
        prozesse: stmts.prozesseRegister.all(arbeitsbereichId),
        maxTiefe: MAX_ORDNER_TIEFE
      };
    },

    holeOrdner(id) {
      return stmts.einOrdner.get(String(id || "")) || null;
    },

    // Pfad je Ordner-id, z. B. "Bauamt / Anträge"
    ordnerPfade() {
      const alle = new Map(stmts.ordnerAlle.all().map((o) => [o.id, o]));
      const pfade = new Map();
      for (const o of alle.values()) {
        const teile = [];
        for (let x = o, n = 0; x && n <= MAX_ORDNER_TIEFE; x = alle.get(x.eltern_id), n += 1) teile.unshift(x.name);
        pfade.set(o.id, teile.join(" / "));
      }
      return pfade;
    },

    // Ordner und/oder Kurzbeschreibung eines Prozesses setzen, ohne neue Version (wie das Verschieben in einen Bereich).
    // undefined lässt den Wert, ordnerId null = oberste Ebene. false, wenn es den Prozess nicht gibt.
    ordneProzessEin(prozessId, { ordnerId, beschreibung }) {
      const prozess = stmts.prozess.get(prozessId);
      if (!prozess) return false;
      if (ordnerId) {
        const o = stmts.einOrdner.get(ordnerId);
        if (!o || o.arbeitsbereich_id !== prozess.arbeitsbereich_id) throw new OrdnerFehler("Den Ordner gibt es im Arbeitsbereich des Prozesses nicht.", 400);
      }
      db.exec("BEGIN");
      try {
        if (ordnerId !== undefined) stmts.prozessEinordnen.run(ordnerId || null, prozessId);
        if (beschreibung !== undefined) stmts.prozessBeschreiben.run(beschreibung, prozessId);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return true;
    },

    legeOrdnerAn(arbeitsbereichId, { name, elternId = null }) {
      const eltern = elternId ? eigenerOrdner(arbeitsbereichId, elternId) : null;
      if (eltern && ordnerTiefe(eltern.id) >= MAX_ORDNER_TIEFE) throw new OrdnerFehler(`Ordner gehen höchstens ${MAX_ORDNER_TIEFE} Ebenen tief.`, 400);
      if (stmts.ordnerNameVergeben.get(arbeitsbereichId, eltern ? eltern.id : "", name, "")) throw new OrdnerFehler("Einen Ordner mit diesem Namen gibt es hier schon.", 409);
      const id = crypto.randomUUID();
      const zeit = jetzt();
      stmts.neuerOrdner.run(id, arbeitsbereichId, eltern ? eltern.id : null, name, zeit, zeit);
      return { id, elternId: eltern ? eltern.id : null, name };
    },

    benenneOrdnerUm(arbeitsbereichId, ordnerId, name) {
      const o = eigenerOrdner(arbeitsbereichId, ordnerId);
      if (stmts.ordnerNameVergeben.get(arbeitsbereichId, o.eltern_id || "", name, o.id)) throw new OrdnerFehler("Einen Ordner mit diesem Namen gibt es hier schon.", 409);
      stmts.ordnerUmbenennen.run(name, jetzt(), o.id);
      return { id: o.id, elternId: o.eltern_id, name };
    },

    // Nur leere Ordner; Prozesse und Unterordner bleiben unangetastet
    loescheOrdner(arbeitsbereichId, ordnerId) {
      const o = eigenerOrdner(arbeitsbereichId, ordnerId);
      if (stmts.unterordner.get(o.id).n > 0) throw new OrdnerFehler("Der Ordner enthält noch Ordner. Löschen geht nur bei einem leeren Ordner.", 409);
      if (stmts.prozesseImOrdner.get(o.id).n > 0) throw new OrdnerFehler("Im Ordner liegen noch Prozesse. Löschen geht nur bei einem leeren Ordner.", 409);
      stmts.ordnerLoeschen.run(o.id);
      return true;
    },

    listeKommentare(prozessId) {
      return stmts.kommentareProzess.all(prozessId);
    },

    holeKommentar(id) {
      return stmts.kommentar.get(id) || null;
    },

    // Offene Kommentare und Vorschläge aller Prozesse oder eines Arbeitsbereichs, älteste zuerst
    offeneKommentare({ arbeitsbereichId = null } = {}) {
      return arbeitsbereichId ? stmts.offeneKommentareBereich.all(arbeitsbereichId) : stmts.offeneKommentare.all();
    },

    speichereKommentar({ prozessId, elementId, elementName = "", art, text, verfasstVon = "" }) {
      const id = crypto.randomUUID();
      stmts.neuerKommentar.run(id, prozessId, elementId, elementName, art, text, verfasstVon, jetzt());
      return stmts.kommentar.get(id);
    },

    // Nur offene Einträge lassen sich entscheiden; false, wenn schon entschieden
    entscheideKommentar(id, { status, text, entschiedenVon = "", versionUebernommen = null }) {
      return stmts.kommentarEntscheiden.run(status, text, entschiedenVon, jetzt(), versionUebernommen, id).changes > 0;
    },

    loescheProzess(id) {
      return stmts.loeschen.run(id).changes > 0;
    },

    schliessen() {
      db.close();
    }
  };
  // Laufbuch (Phase 13); liest Prozesse über das Repository
  repo.leitstand = erstelleLeitstand(db, { holeProzess: (id) => repo.holeProzess(id), holeVersion: (id, version) => repo.holeVersion(id, version) });
  return repo;
}
