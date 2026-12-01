// Modul Modellierung (ID modellierung): BPMN modellieren ohne KI, Prozesse im Prozessregister des Mandanten
// speichern und wieder öffnen, Handbuch aus dem gespeicherten Modell. Das Register gliedert der Kunde selbst in
// Ordner, höchstens MAX_TIEFE Ebenen. Jede Speicherung ist eine neue Version (für den Kunden noch unsichtbar).
// Löschen eines Prozesses blendet ihn nur aus; Modell und Versionen bleiben auf dem Server (wie beim Logbuch).
// Editor und Register-Ansicht kommen aus kern/modellierung/, das Handbuch aus kern/handbuch/.
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import BpmnModdle from "bpmn-moddle";
import "../../../kern/modellierung/wissen.js";
import { leseHandbuch, pdfAusGliederung, HandbuchFehler } from "../../../kern/handbuch/index.js";

export const MAX_TIEFE = 3;
const MAX_XML = "10mb";
const MAX_NAME = 150;
const MAX_ORDNERNAME = 80;
export const MAX_BESCHREIBUNG = 300;
const ERSTELLT_MIT = "Erstellt mit dem ProzessPilot von Wissen und Werkzeug";
const FUSSHINWEIS = "Wissen und Werkzeug";
const PPWissen = globalThis.PPWissen;

// Nur anhängen, nie ändern
const MIGRATIONEN = [
  `CREATE TABLE mo_ordner (
     id TEXT PRIMARY KEY,
     mandant_id TEXT NOT NULL REFERENCES mandanten(id),
     eltern_id TEXT REFERENCES mo_ordner(id),
     name TEXT NOT NULL,
     erstellt TEXT NOT NULL,
     geaendert TEXT NOT NULL
   );
   CREATE UNIQUE INDEX idx_mo_ordner_name ON mo_ordner(mandant_id, IFNULL(eltern_id, ''), name COLLATE NOCASE);
   CREATE TABLE mo_prozesse (
     id TEXT PRIMARY KEY,
     mandant_id TEXT NOT NULL REFERENCES mandanten(id),
     ordner_id TEXT REFERENCES mo_ordner(id),
     name TEXT NOT NULL,
     beschreibung TEXT NOT NULL DEFAULT '',
     erstellt TEXT NOT NULL,
     geaendert TEXT NOT NULL,
     geloescht TEXT
   );
   CREATE INDEX idx_mo_prozesse_mandant ON mo_prozesse(mandant_id, geloescht);
   CREATE TABLE mo_versionen (
     id TEXT PRIMARY KEY,
     prozess_id TEXT NOT NULL REFERENCES mo_prozesse(id),
     mandant_id TEXT NOT NULL REFERENCES mandanten(id),
     version INTEGER NOT NULL,
     bpmn_xml TEXT NOT NULL,
     groesse INTEGER NOT NULL,
     erstellt TEXT NOT NULL,
     UNIQUE (prozess_id, version)
   );`
];

class EingabeFehler extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Einzeiliger Text ohne Steuerzeichen und doppelte Leerzeichen
function einzeilig(wert) {
  return String(wert ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

// Mehrzeiliger Text: Zeilenumbrüche bleiben, sonst keine Steuerzeichen
function mehrzeilig(wert) {
  return String(wert ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

function pflichtname(wert, max, was) {
  const name = einzeilig(wert);
  if (!name) throw new EingabeFehler(`Bitte einen Namen für ${was} eingeben.`);
  if (name.length > max) throw new EingabeFehler(`Der Name ist zu lang (höchstens ${max} Zeichen).`);
  return name;
}

function datumHeute() {
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());
}

// Liest das Modell wie der Editor; unlesbares XML oder fehlende Definitionen sind ein Eingabefehler
export async function pruefeXml(xml) {
  const text = String(xml ?? "").replace(/^﻿/, "");
  if (!text.trim()) throw new EingabeFehler("Das Modell ist leer.");
  let ergebnis;
  try {
    ergebnis = await new BpmnModdle({ pp: PPWissen.descriptor }).fromXML(text);
  } catch {
    throw new EingabeFehler("Das Modell ist kein lesbares BPMN.");
  }
  if (!ergebnis.rootElement || ergebnis.rootElement.$type !== "bpmn:Definitions") throw new EingabeFehler("Das Modell ist kein lesbares BPMN.");
  return text;
}

function abfragen(db) {
  return {
    ordner: db.prepare("SELECT id, eltern_id AS elternId, name FROM mo_ordner WHERE mandant_id = ? ORDER BY name COLLATE NOCASE"),
    einOrdner: db.prepare("SELECT * FROM mo_ordner WHERE id = ? AND mandant_id = ?"),
    ordnerNamePasst: db.prepare("SELECT id FROM mo_ordner WHERE mandant_id = ? AND IFNULL(eltern_id, '') = ? AND name = ? COLLATE NOCASE AND id <> ?"),
    ordnerAnlegen: db.prepare("INSERT INTO mo_ordner (id, mandant_id, eltern_id, name, erstellt, geaendert) VALUES (?, ?, ?, ?, ?, ?)"),
    ordnerUmbenennen: db.prepare("UPDATE mo_ordner SET name = ?, geaendert = ? WHERE id = ? AND mandant_id = ?"),
    unterordner: db.prepare("SELECT COUNT(*) AS n FROM mo_ordner WHERE eltern_id = ? AND mandant_id = ?"),
    prozesseImOrdner: db.prepare("SELECT COUNT(*) AS n FROM mo_prozesse WHERE ordner_id = ? AND mandant_id = ? AND geloescht IS NULL"),
    geloeschteLoesen: db.prepare("UPDATE mo_prozesse SET ordner_id = NULL WHERE ordner_id = ? AND mandant_id = ? AND geloescht IS NOT NULL"),
    ordnerLoeschen: db.prepare("DELETE FROM mo_ordner WHERE id = ? AND mandant_id = ?"),
    prozesse: db.prepare(`SELECT id, name, beschreibung, ordner_id AS ordnerId, geaendert FROM mo_prozesse
                          WHERE mandant_id = ? AND geloescht IS NULL ORDER BY name COLLATE NOCASE`),
    einProzess: db.prepare("SELECT * FROM mo_prozesse WHERE id = ? AND mandant_id = ? AND geloescht IS NULL"),
    neuesteVersion: db.prepare("SELECT version, bpmn_xml, erstellt FROM mo_versionen WHERE prozess_id = ? ORDER BY version DESC LIMIT 1"),
    naechsteVersion: db.prepare("SELECT IFNULL(MAX(version), 0) + 1 AS v FROM mo_versionen WHERE prozess_id = ?"),
    prozessAnlegen: db.prepare("INSERT INTO mo_prozesse (id, mandant_id, ordner_id, name, beschreibung, erstellt, geaendert) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    prozessAendern: db.prepare("UPDATE mo_prozesse SET ordner_id = ?, name = ?, beschreibung = ?, geaendert = ? WHERE id = ? AND mandant_id = ?"),
    versionAnlegen: db.prepare("INSERT INTO mo_versionen (id, prozess_id, mandant_id, version, bpmn_xml, groesse, erstellt) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    prozessLoeschen: db.prepare("UPDATE mo_prozesse SET geloescht = ? WHERE id = ? AND mandant_id = ? AND geloescht IS NULL")
  };
}

// Ebene eines Ordners: 1 = oberste Ebene im Register
function tiefe(q, mandantId, ordnerId) {
  let t = 0;
  for (let o = q.einOrdner.get(ordnerId, mandantId); o; o = o.eltern_id ? q.einOrdner.get(o.eltern_id, mandantId) : null) {
    t += 1;
    if (t > MAX_TIEFE + 1) break;
  }
  return t;
}

function eigenerOrdner(q, mandantId, ordnerId) {
  if (ordnerId === null || ordnerId === undefined || ordnerId === "") return null;
  const o = q.einOrdner.get(String(ordnerId), mandantId);
  if (!o) throw new EingabeFehler("Ordner nicht gefunden.", 404);
  return o;
}

function inTransaktion(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const ergebnis = fn();
    db.exec("COMMIT");
    return ergebnis;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function fehlerAntwort(res, error, was) {
  if (error instanceof EingabeFehler) return res.status(error.status).json({ fehler: error.message });
  console.error(`${was} fehlgeschlagen:`, error);
  return res.status(500).json({ fehler: `Unerwarteter Fehler: ${was}.` });
}

function router({ db, kern }) {
  const q = abfragen(db);
  const r = express.Router();
  const json = express.json({ limit: "50kb" });
  const protokoll = (req, aktion, details = "", ergebnis = "ok") =>
    kern.protokolliere({ mandantId: req.mandant.id, modulId: "modellierung", aktion, ergebnis, details: details.slice(0, 300) });

  r.get("/register", (req, res) => {
    res.json({ ordner: q.ordner.all(req.mandant.id), prozesse: q.prozesse.all(req.mandant.id), maxTiefe: MAX_TIEFE });
  });

  // ---------- Ordner ----------
  r.post("/ordner", json, (req, res) => {
    try {
      const name = pflichtname(req.body && req.body.name, MAX_ORDNERNAME, "den Ordner");
      const eltern = eigenerOrdner(q, req.mandant.id, req.body && req.body.elternId);
      if (eltern && tiefe(q, req.mandant.id, eltern.id) >= MAX_TIEFE) throw new EingabeFehler(`Ordner gehen höchstens ${MAX_TIEFE} Ebenen tief.`);
      if (q.ordnerNamePasst.get(req.mandant.id, eltern ? eltern.id : "", name, "")) throw new EingabeFehler("Einen Ordner mit diesem Namen gibt es hier schon.", 409);
      const id = crypto.randomUUID();
      const zeit = new Date().toISOString();
      q.ordnerAnlegen.run(id, req.mandant.id, eltern ? eltern.id : null, name, zeit, zeit);
      protokoll(req, "ordner angelegt", name);
      return res.status(201).json({ ordner: { id, elternId: eltern ? eltern.id : null, name } });
    } catch (error) {
      return fehlerAntwort(res, error, "Ordner anlegen");
    }
  });

  r.patch("/ordner/:id", json, (req, res) => {
    try {
      const o = eigenerOrdner(q, req.mandant.id, req.params.id);
      const name = pflichtname(req.body && req.body.name, MAX_ORDNERNAME, "den Ordner");
      if (q.ordnerNamePasst.get(req.mandant.id, o.eltern_id || "", name, o.id)) throw new EingabeFehler("Einen Ordner mit diesem Namen gibt es hier schon.", 409);
      q.ordnerUmbenennen.run(name, new Date().toISOString(), o.id, req.mandant.id);
      protokoll(req, "ordner umbenannt", `${o.name} → ${name}`);
      return res.json({ ordner: { id: o.id, elternId: o.eltern_id, name } });
    } catch (error) {
      return fehlerAntwort(res, error, "Ordner umbenennen");
    }
  });

  r.delete("/ordner/:id", (req, res) => {
    try {
      const o = eigenerOrdner(q, req.mandant.id, req.params.id);
      if (q.unterordner.get(o.id, req.mandant.id).n > 0) throw new EingabeFehler("Der Ordner enthält noch Ordner. Löschen geht nur bei einem leeren Ordner.", 409);
      if (q.prozesseImOrdner.get(o.id, req.mandant.id).n > 0) throw new EingabeFehler("Im Ordner liegen noch Prozesse. Löschen geht nur bei einem leeren Ordner.", 409);
      inTransaktion(db, () => {
        // Ausgeblendete Prozesse bleiben erhalten, hängen danach aber an keinem Ordner mehr
        q.geloeschteLoesen.run(o.id, req.mandant.id);
        q.ordnerLoeschen.run(o.id, req.mandant.id);
      });
      protokoll(req, "ordner geloescht", o.name);
      return res.json({ ok: true });
    } catch (error) {
      return fehlerAntwort(res, error, "Ordner löschen");
    }
  });

  // ---------- Prozesse ----------
  r.get("/prozesse/:id", (req, res) => {
    const p = q.einProzess.get(String(req.params.id), req.mandant.id);
    if (!p) return res.status(404).json({ fehler: "Prozess nicht gefunden." });
    const v = q.neuesteVersion.get(p.id);
    return res.json({ prozess: { id: p.id, name: p.name, beschreibung: p.beschreibung, ordnerId: p.ordner_id, geaendert: p.geaendert, version: v ? v.version : 0, bpmnXml: v ? v.bpmn_xml : "" } });
  });

  // { prozessId?, name, beschreibung, ordnerId, bpmnXml }: immer eine neue Version
  r.post("/prozesse", express.json({ limit: MAX_XML }), async (req, res) => {
    try {
      const body = req.body || {};
      const name = pflichtname(body.name, MAX_NAME, "den Prozess");
      const beschreibung = mehrzeilig(body.beschreibung);
      if (beschreibung.length > MAX_BESCHREIBUNG) throw new EingabeFehler(`Die Beschreibung ist zu lang (höchstens ${MAX_BESCHREIBUNG} Zeichen).`);
      const xml = await pruefeXml(body.bpmnXml);
      const ordner = eigenerOrdner(q, req.mandant.id, body.ordnerId);
      const vorhanden = body.prozessId ? q.einProzess.get(String(body.prozessId), req.mandant.id) : null;
      if (body.prozessId && !vorhanden) throw new EingabeFehler("Prozess nicht gefunden.", 404);
      const zeit = new Date().toISOString();
      const ergebnis = inTransaktion(db, () => {
        const id = vorhanden ? vorhanden.id : crypto.randomUUID();
        if (vorhanden) q.prozessAendern.run(ordner ? ordner.id : null, name, beschreibung, zeit, id, req.mandant.id);
        else q.prozessAnlegen.run(id, req.mandant.id, ordner ? ordner.id : null, name, beschreibung, zeit, zeit);
        const version = q.naechsteVersion.get(id).v;
        q.versionAnlegen.run(crypto.randomUUID(), id, req.mandant.id, version, xml, Buffer.byteLength(xml), zeit);
        return { id, version };
      });
      protokoll(req, "prozess gespeichert", `${name} (Version ${ergebnis.version})`);
      return res.status(vorhanden ? 200 : 201).json({ prozess: { id: ergebnis.id, name, beschreibung, ordnerId: ordner ? ordner.id : null, geaendert: zeit, version: ergebnis.version } });
    } catch (error) {
      return fehlerAntwort(res, error, "Prozess speichern");
    }
  });

  // Blendet den Prozess für den Kunden aus; Modell und Versionen bleiben erhalten
  r.delete("/prozesse/:id", (req, res) => {
    const p = q.einProzess.get(String(req.params.id), req.mandant.id);
    if (!p) return res.status(404).json({ fehler: "Prozess nicht gefunden." });
    q.prozessLoeschen.run(new Date().toISOString(), p.id, req.mandant.id);
    protokoll(req, "prozess geloescht", p.name);
    return res.json({ ok: true });
  });

  // Handbuch aus der neuesten gespeicherten Version
  r.get("/prozesse/:id/handbuch", async (req, res) => {
    const p = q.einProzess.get(String(req.params.id), req.mandant.id);
    if (!p) return res.status(404).json({ fehler: "Prozess nicht gefunden." });
    const v = q.neuesteVersion.get(p.id);
    if (!v) return res.status(404).json({ fehler: "Der Prozess ist noch nicht gespeichert." });
    try {
      const gliederung = await leseHandbuch(v.bpmn_xml);
      const pdf = await pdfAusGliederung(gliederung, {
        name: p.name,
        version: v.version,
        stand: datumHeute(),
        organisation: req.mandant.name,
        erstelltMit: ERSTELLT_MIT,
        fusshinweis: FUSSHINWEIS
      });
      protokoll(req, "handbuch erstellt", `${p.name} (Version ${v.version})`);
      const datei = `${p.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "Prozess"} Handbuch.pdf`;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="handbuch.pdf"; filename*=UTF-8''${encodeURIComponent(datei)}`);
      return res.send(Buffer.from(pdf));
    } catch (error) {
      const meldung = error instanceof HandbuchFehler ? error.message : "Unerwarteter Fehler beim Erstellen des Handbuchs.";
      if (!(error instanceof HandbuchFehler)) console.error("Handbuch fehlgeschlagen:", error);
      protokoll(req, "handbuch erstellt", `${p.name}: ${meldung}`, "fehler");
      return res.status(422).json({ fehler: meldung });
    }
  });

  return r;
}

// Nur für die Verwaltung (unter /api/verwaltung/m/modellierung): alle Prozesse aller Mandanten, auch ausgeblendete
function verwaltung({ db }) {
  const liste = db.prepare(`SELECT p.id, p.name, p.beschreibung, p.mandant_id AS mandantId, m.name AS organisation, o.name AS ordner,
                                   p.erstellt, p.geaendert, p.geloescht,
                                   (SELECT MAX(version) FROM mo_versionen v WHERE v.prozess_id = p.id) AS versionen
                            FROM mo_prozesse p JOIN mandanten m ON m.id = p.mandant_id LEFT JOIN mo_ordner o ON o.id = p.ordner_id
                            ORDER BY p.geaendert DESC`);
  const xml = db.prepare("SELECT p.name, v.bpmn_xml FROM mo_prozesse p JOIN mo_versionen v ON v.prozess_id = p.id WHERE p.id = ? ORDER BY v.version DESC LIMIT 1");
  const r = express.Router();
  r.get("/prozesse", (req, res) => res.json({ prozesse: liste.all() }));
  r.get("/prozesse/:id/xml", (req, res) => {
    const z = xml.get(String(req.params.id));
    if (!z) return res.status(404).json({ fehler: "Prozess nicht gefunden." });
    const datei = `${z.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "prozess"}.bpmn`;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="prozess.bpmn"; filename*=UTF-8''${encodeURIComponent(datei)}`);
    return res.send(z.bpmn_xml);
  });
  return r;
}

export default {
  id: "modellierung",
  name: "Modellierung",
  beschreibung: "Prozesse als BPMN modellieren, Arbeitshilfen an die Schritte hängen und im eigenen Prozessregister ablegen.",
  icon: "workflow",
  knopf: "Prozesse modellieren",
  migrationen: MIGRATIONEN,
  oberflaeche: path.join(path.dirname(fileURLToPath(import.meta.url)), "oberflaeche"),
  router,
  verwaltung
};
