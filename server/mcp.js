// MCP-Schnittstelle für Claude Desktop: Prozesse anlegen, lesen, ändern, Arbeitshilfen pflegen.
// Streamable HTTP ohne Sitzung: jede Anfrage ist ein JSON-RPC-Aufruf, die Antwort kommt als JSON.
// Zugang über MCP_TOKEN, Kopfzeile x-api-token (Claude) oder Authorization: Bearer (andere Programme).
// Jede Speicherung ist eine neue Version. Endgültig entfernt nur prozess_loeschen.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { config, findModel, verfuegbareModelle, ROOT_DIR } from "./config.js";
import { erzeugeModell, aendereModell, bauenAusJson, zuXml, vergleicheModelle } from "./pipeline.js";
import { normalisiereModell } from "./modell.js";
import { systemPrompt } from "./prompt.js";
import { LlmError } from "./llm.js";
import { erzeugeHandbuch, HandbuchFehler } from "./handbuch.js";
import { PPWissen } from "./wissen.js";
import { leseModellAusXml, neuesModdle } from "./modell-lesen.js";
import { LeitstandFehler, FREIE_ARTEN, WARTE_ERGEBNISSE, WARTE_ARTEN, KANAELE, OHNE_KANAL, STAENDE } from "./leitstand.js";
import { OrdnerFehler, ordnerNameAus, kurzbeschreibungAus, bereichsName, MAX_BEREICH_NAME, MAX_ORDNER_TIEFE, MAX_KURZBESCHREIBUNG, STANDARD_BEREICH } from "./db.js";
import { stelleVersionWiederHer } from "./versionen.js";

const PROTOKOLLE = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const QUELLE = "claude-desktop";
const LINK_GUELTIG_MS = 60 * 60 * 1000;

const ANWEISUNGEN = `ProzessPilot macht aus Prozessbeschreibungen BPMN-2.0-Modelle und hängt Wissen an die Schritte (Arbeitshilfe, Dokumente und Vorlagen, Ansprechpersonen, Rechtsgrundlagen).
Regeln: Rollen statt Personennamen. Nichts erfinden und nichts weglassen; Unklares gehört als Frage in "unklarheiten". Nur die Elemente des Basis-Levels.
Jede Speicherung ist eine neue Version, alte Versionen bleiben erhalten (version_wiederherstellen). Nur prozess_loeschen entfernt einen Prozess endgültig mit allen Versionen.
Zwei Wege zum Modell: prozess_erzeugen und prozess_aendern lassen die KI der App arbeiten. modell_speichern nimmt ein Modell, das du selbst baust; lies dafür vorher anleitung_lesen.
Vor jeder Änderung prozess_lesen. modell_speichern und prozess_aendern ordnen das Diagramm neu an. arbeitshilfen_setzen ändert nur die Angaben an Schritten und lässt die Anordnung stehen.
Prozesse liegen in Arbeitsbereichen (arbeitsbereiche_auflisten, arbeitsbereich_anlegen). Neue Prozesse ohne arbeitsbereich_id landen im Bereich "Allgemein"; prozess_verschieben legt einen Prozess in einen anderen Bereich.
Jeder Bereich hat ein Prozessregister: Ordner bis ${MAX_ORDNER_TIEFE} Ebenen und je Prozess eine kurzbeschreibung für die Karte (register_lesen). Die kurzbeschreibung ist nicht die Arbeitshilfe (die heißt im Modell "beschreibung"). prozess_einordnen setzt Ordner und kurzbeschreibung ohne neue Version.
Leitstand: Arbeitest du einen Prozess ab (z. B. aus dem Bereich Workbuddy), führe ein Laufbuch. lauf_anlegen zu Beginn, unterwegs lauf_eintragen (Schritt erledigt, Entscheidung, Zwischenstand, Notiz) mit element_id aus prozess_lesen. Wartet der Lauf, wartepunkt_setzen mit Frist (ohne Frist nur mit ohne_frist_grund, für interne Übergaben) und Kanal (mail, system, gespraech; steht in der Arbeitshilfe), am Zwischenereignis oder am ereignisbasierten Gateway davor: Die art der Wartestelle (zeit, nachricht) kommt aus dem Modell, der Kanal sagt, wo das Ereignis eintrifft; geht es weiter, wartepunkt_schliessen und lauf_fortsetzen (immer mit der neuesten Prozessversion). Ruft ein Prozess einen anderen auf, aufruf_starten: der Aufruf ist ein eigener Lauf. Am Ende lauf_abschliessen (Endereignis, ohne_korrektur, Notiz) oder lauf_abbrechen. Der Leitstand führt Buch und steuert nicht; es gibt kein Löschen. Offenes zeigen laeufe_suchen, wartepunkte_suchen und fristen_faellig.`;

export class WerkzeugFehler extends Error {}

// ---------- Hilfen ----------

function textAus(wert) {
  return typeof wert === "string" ? wert.trim() : wert == null ? "" : String(wert).trim();
}

function liste(wert) {
  return Array.isArray(wert) ? wert.map(textAus).filter(Boolean) : [];
}

function jsonOderNull(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function gleich(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signatur(prozessId, version, bis) {
  return crypto.createHmac("sha256", config.mcpToken).update(`handbuch.${prozessId}.${version}.${bis}`).digest("base64url");
}

function versionsNummer(wert) {
  if (wert == null || wert === "") return null;
  const n = Number(wert);
  if (!Number.isInteger(n) || n < 1) throw new WerkzeugFehler("version muss eine ganze Zahl ab 1 sein.");
  return n;
}

function ladeStand(db, prozessId, version = null) {
  const prozess = db.holeProzess(textAus(prozessId));
  if (!prozess) throw new WerkzeugFehler(`Prozess "${textAus(prozessId)}" nicht gefunden. prozesse_auflisten zeigt alle Prozesse.`);
  const stand = version ? db.holeVersion(prozess.id, version) : prozess.aktuell;
  if (!stand) throw new WerkzeugFehler(version ? `Version ${version} gibt es nicht.` : "Der Prozess hat keine Version.");
  return { prozess, stand };
}

// Modell aus dem gespeicherten XML; offene Fragen stehen nicht im XML, sondern im gespeicherten KI-JSON
async function modellAusStand(stand) {
  let gelesen;
  try {
    gelesen = await leseModellAusXml(stand.bpmn_xml);
  } catch {
    return { modell: null, abweichungen: ["Das gespeicherte XML ist nicht lesbar."] };
  }
  const ki = jsonOderNull(stand.ki_json);
  if (gelesen.modell && ki) {
    gelesen.modell.unklarheiten = liste(ki.unklarheiten);
    gelesen.modell.nicht_modelliert = liste(ki.nicht_modelliert ?? ki.nichtModelliert);
  }
  return gelesen;
}

function pruefeVerluste(abweichungen, verlusteAkzeptieren) {
  if (abweichungen.length && !verlusteAkzeptieren) {
    throw new WerkzeugFehler(`Beim Neuaufbau gingen Teile des Modells verloren:\n- ${abweichungen.join("\n- ")}\nMit verluste_akzeptieren: true trotzdem ausführen.`);
  }
}

function waehleKiModell(id) {
  const gesucht = textAus(id);
  if (gesucht) {
    const model = findModel(gesucht);
    if (!model) throw new WerkzeugFehler(`KI-Modell "${gesucht}" ist nicht verfügbar. ki_modelle_auflisten zeigt die verfügbaren.`);
    return model;
  }
  return verfuegbareModelle()[0] || config.models[0];
}

function modellAusEingabe(wert) {
  let roh = wert;
  if (typeof roh === "string") {
    try {
      roh = JSON.parse(roh);
    } catch {
      throw new WerkzeugFehler("modell ist kein gültiges JSON.");
    }
  }
  if (!roh || typeof roh !== "object" || !Array.isArray(roh.elemente) || roh.elemente.length === 0) {
    throw new WerkzeugFehler("modell braucht mindestens ein Element in \"elemente\". Das Format steht in anleitung_lesen.");
  }
  return roh;
}

// Fehlt bei einem Element das Feld beschreibung oder wissen, gilt der bisherige Stand (über die id).
// Ein leerer Wert ("" bzw. leere Listen) löscht dagegen bewusst.
function uebernehmeFehlendeAngaben(roh, alt) {
  const altById = new Map(alt.elemente.map((e) => [e.id, e]));
  return {
    ...roh,
    elemente: roh.elemente.map((e) => {
      const vorher = e && altById.get(textAus(e.id));
      if (!vorher) return e;
      return {
        ...(vorher.beschreibung && !("beschreibung" in e) ? { beschreibung: vorher.beschreibung } : {}),
        ...(vorher.wissen && !("wissen" in e) ? { wissen: vorher.wissen } : {}),
        ...e
      };
    })
  };
}

function pruefungAus(ergebnis) {
  return { fehler: [...ergebnis.probleme, ...ergebnis.pruefung.fehler], hinweise: ergebnis.pruefung.hinweise };
}

// id eines vorhandenen Arbeitsbereichs oder null ohne Angabe
function bereichAus(db, wert) {
  const id = textAus(wert);
  if (!id) return null;
  if (!db.holeArbeitsbereich(id)) throw new WerkzeugFehler(`Arbeitsbereich "${id}" nicht gefunden. arbeitsbereiche_auflisten zeigt alle Bereiche.`);
  return id;
}

// Bereinigter Name für einen Arbeitsbereich; leer oder zu lang ist ein Fehler
function bereichName(wert) {
  const name = bereichsName(wert);
  if (!name) throw new WerkzeugFehler(`Bitte einen Namen mit höchstens ${MAX_BEREICH_NAME} Zeichen angeben.`);
  return name;
}

// Ordner und Kurzbeschreibung aus den Argumenten; nur was übergeben ist, kommt mit (undefined lässt den Stand).
// ordner_id "" oder null = oberste Ebene. bereichId: Bereich, in dem der Prozess liegt oder landet (Ordner wird gleich geprüft).
function registerAngaben(db, args, bereichId) {
  const angaben = {};
  if ("ordner_id" in args) {
    const ordnerId = textAus(args.ordner_id) || null;
    if (ordnerId) {
      const o = db.holeOrdner(ordnerId);
      if (!o) throw new WerkzeugFehler(`Ordner "${ordnerId}" nicht gefunden. register_lesen zeigt die Ordner eines Bereichs.`);
      if (bereichId && o.arbeitsbereich_id !== bereichId) throw new WerkzeugFehler(`Ordner "${o.name}" liegt in einem anderen Arbeitsbereich als der Prozess.`);
    }
    angaben.ordnerId = ordnerId;
  }
  if ("kurzbeschreibung" in args) angaben.beschreibung = kurzbeschreibungAus(args.kurzbeschreibung);
  return angaben;
}

// Prozesszeile für Claude: kurzbeschreibung statt beschreibung, Ordner als Pfad
function prozessZeile(p, pfade) {
  const { beschreibung, ordner, ...rest } = p;
  return { ...rest, kurzbeschreibung: beschreibung || "", ordner: p.ordner_id ? pfade.get(p.ordner_id) || ordner || "" : "" };
}

function aenderungKurz(vergleich) {
  if (!vergleich) return undefined;
  const { neu, geaendert, entfernt, unveraendert } = vergleich;
  return { neu, geaendert, entfernt, unveraendert };
}

// ---------- Werkzeuge ----------

const NUR_LESEN = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const SCHREIBEN = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const PROZESS_ID = { type: "string", description: "id des Prozesses aus prozesse_auflisten" };
const VERSION = { type: "integer", minimum: 1, description: "Versionsnummer; ohne Angabe die neueste" };
const BEREICH_NEU = { type: "string", description: "id aus arbeitsbereiche_auflisten; gilt nur für einen neuen Prozess, ohne Angabe \"Allgemein\"" };
const NOTIZ = { type: "string", description: "Kurze Notiz zur Version, erscheint in der Versionsliste" };
const VERLUSTE = { type: "boolean", description: "Nur nötig, wenn prozess_lesen Abweichungen meldet (z. B. Inhalt aufgeklappter Teilprozesse, fremde Elemente). true nimmt den Verlust in Kauf." };
const ORDNER_ID = { type: "string", description: "id aus register_lesen; \"\" = oberste Ebene des Registers. Der Ordner muss im Arbeitsbereich des Prozesses liegen." };
const KURZBESCHREIBUNG = { type: "string", description: `Kurzbeschreibung für die Karte im Prozessregister, höchstens ${MAX_KURZBESCHREIBUNG} Zeichen; "" löscht sie. Nicht die Arbeitshilfe.` };
const ANGABEN_LISTE = (titel) => ({ type: "array", items: { type: "string" }, description: `${titel}, ein Eintrag je Angabe. Ersetzt die bisherige Liste; [] leert sie.` });

// Rollenliste für Schwimmbahnen (Arbeitsbereich Workbuddy): eigene Datei, nur für Claude über MCP,
// nicht im Prompt der KI der App und nicht im Regelwerk. Bei jedem Aufruf frisch gelesen.
const ROLLENLISTE_PFAD = path.join(ROOT_DIR, "docs", "rollenliste.md");

function rollenliste() {
  try {
    return fs.readFileSync(ROLLENLISTE_PFAD, "utf8").trim();
  } catch (error) {
    console.error("Rollenliste konnte nicht gelesen werden:", error.message);
    return "ROLLENLISTE FÜR SCHWIMMBAHNEN: nicht lesbar. Frag Patrick, bevor du im Arbeitsbereich Workbuddy Bahnen benennst.";
  }
}

function werkzeuge({ db, llm }) {
  const llmOption = llm ? { llm } : {};

  return [
    {
      name: "anleitung_lesen",
      title: "Anleitung und Regelwerk lesen",
      description: "Liefert das JSON-Format des Prozessmodells, die Arbeitsweise, die Rollenliste für Schwimmbahnen im Arbeitsbereich Workbuddy und das vollständige BPMN-Regelwerk. Vor modell_speichern lesen.",
      inputSchema: { type: "object", properties: {} },
      annotations: NUR_LESEN,
      run: async () => `ANLEITUNG FÜR DICH ALS CLAUDE DESKTOP
Unten steht die Anleitung, die auch die KI der App bekommt. Für dich gilt sie mit diesen Abweichungen:
- Du antwortest nicht mit JSON, sondern übergibst das Modell an modell_speichern (Parameter modell).
- "beschreibung" ist die Arbeitshilfe zum Schritt. Fülle sie nur mit dem, was der Mensch dir dazu gesagt oder gegeben hat.
- An Aufgaben und Teilprozessen darf zusätzlich "wissen" stehen: { "dokumente": [], "ansprechpersonen": [], "rechtsgrundlagen": [] }, je eine Angabe pro Eintrag, Ansprechpersonen als Rolle.
- Lässt du beim Speichern eines bestehenden Prozesses "beschreibung" oder "wissen" an einem Element weg, bleibt der bisherige Stand erhalten. Ein leerer Wert löscht.
- Prüfe mit nur_pruefen: true, bis "fehler" leer ist, und speichere dann. Hinweise sind Korrekturen, die die App selbst gemacht hat.
- Für reine Wissenspflege ohne Änderung am Ablauf nimm arbeitshilfen_setzen, dann bleibt die Anordnung im Diagramm stehen.

${rollenliste()}

${systemPrompt()}`
    },
    {
      name: "arbeitsbereiche_auflisten",
      title: "Arbeitsbereiche auflisten",
      description: "Alle Arbeitsbereiche mit id, Name und Zahl der Prozesse. Jeder Prozess gehört zu genau einem Bereich.",
      inputSchema: { type: "object", properties: {} },
      annotations: NUR_LESEN,
      run: async () => ({ arbeitsbereiche: db.listeArbeitsbereiche() })
    },
    {
      name: "arbeitsbereich_anlegen",
      title: "Arbeitsbereich anlegen",
      description: `Legt einen neuen, leeren Arbeitsbereich mit eigenem Prozessregister an. Namen sind eindeutig (ohne Rücksicht auf Groß- und Kleinschreibung), höchstens ${MAX_BEREICH_NAME} Zeichen. Prozesse kommen mit prozess_verschieben oder beim Anlegen (arbeitsbereich_id) hinein.`,
      inputSchema: { type: "object", properties: { name: { type: "string", description: `Name des Bereichs, höchstens ${MAX_BEREICH_NAME} Zeichen` } }, required: ["name"] },
      annotations: SCHREIBEN,
      run: async (args) => {
        const name = bereichName(args.name);
        const bereich = db.legeArbeitsbereichAn(name);
        if (!bereich) throw new WerkzeugFehler(`Den Arbeitsbereich "${name}" gibt es schon. arbeitsbereiche_auflisten zeigt seine id.`);
        return { arbeitsbereich: { id: bereich.id, name: bereich.name } };
      }
    },
    {
      name: "arbeitsbereich_umbenennen",
      title: "Arbeitsbereich umbenennen",
      description: "Gibt einem Arbeitsbereich einen neuen Namen. Prozesse und Ordner bleiben, wo sie sind; die id bleibt gleich.",
      inputSchema: {
        type: "object",
        properties: { arbeitsbereich_id: { type: "string", description: "id aus arbeitsbereiche_auflisten" }, name: { type: "string", description: `Neuer Name, höchstens ${MAX_BEREICH_NAME} Zeichen` } },
        required: ["arbeitsbereich_id", "name"]
      },
      annotations: { ...SCHREIBEN, idempotentHint: true },
      run: async (args) => {
        const id = bereichAus(db, args.arbeitsbereich_id);
        if (!id) throw new WerkzeugFehler("Bitte arbeitsbereich_id angeben.");
        const name = bereichName(args.name);
        const ergebnis = db.benenneArbeitsbereichUm(id, name);
        if (ergebnis === "doppelt") throw new WerkzeugFehler(`Den Arbeitsbereich "${name}" gibt es schon.`);
        return { arbeitsbereich: { id: ergebnis.id, name: ergebnis.name } };
      }
    },
    {
      name: "register_lesen",
      title: "Prozessregister eines Arbeitsbereichs lesen",
      description: `Ordner des Bereichs (höchstens ${MAX_ORDNER_TIEFE} Ebenen) mit id, Name, Eltern-Ordner und Pfad, dazu die Prozesse mit kurzbeschreibung und Ordner, wie sie im Register der App stehen.`,
      inputSchema: { type: "object", properties: { arbeitsbereich_id: { type: "string", description: "id aus arbeitsbereiche_auflisten; ohne Angabe \"Allgemein\"" } } },
      annotations: NUR_LESEN,
      run: async (args) => {
        const bereichId = bereichAus(db, args.arbeitsbereich_id) || STANDARD_BEREICH;
        const { ordner, prozesse } = db.register(bereichId);
        const pfade = db.ordnerPfade();
        return {
          arbeitsbereich_id: bereichId,
          arbeitsbereich: db.holeArbeitsbereich(bereichId)?.name || "",
          max_tiefe: MAX_ORDNER_TIEFE,
          ordner: ordner.map((o) => ({ id: o.id, name: o.name, eltern_id: o.elternId || null, pfad: pfade.get(o.id) || o.name })),
          prozesse: prozesse.map((p) => ({ id: p.id, name: p.name, kurzbeschreibung: p.beschreibung || "", ordner_id: p.ordnerId || null, ordner: p.ordnerId ? pfade.get(p.ordnerId) || "" : "" }))
        };
      }
    },
    {
      name: "ordner_anlegen",
      title: "Ordner im Prozessregister anlegen",
      description: `Legt einen Ordner im Register eines Arbeitsbereichs an, auf oberster Ebene oder in einem anderen Ordner (höchstens ${MAX_ORDNER_TIEFE} Ebenen). Namen sind je Ebene eindeutig.`,
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Name des Ordners, höchstens 80 Zeichen" },
          arbeitsbereich_id: { type: "string", description: "id aus arbeitsbereiche_auflisten; ohne Angabe \"Allgemein\", bei eltern_id dessen Bereich" },
          eltern_id: { type: "string", description: "id des übergeordneten Ordners aus register_lesen; ohne Angabe oberste Ebene" }
        },
        required: ["name"]
      },
      annotations: SCHREIBEN,
      run: async (args) => {
        const elternId = textAus(args.eltern_id) || null;
        const eltern = elternId ? db.holeOrdner(elternId) : null;
        if (elternId && !eltern) throw new WerkzeugFehler(`Ordner "${elternId}" nicht gefunden. register_lesen zeigt die Ordner eines Bereichs.`);
        const angegeben = bereichAus(db, args.arbeitsbereich_id);
        if (eltern && angegeben && angegeben !== eltern.arbeitsbereich_id) throw new WerkzeugFehler("eltern_id liegt in einem anderen Arbeitsbereich.");
        const bereichId = eltern ? eltern.arbeitsbereich_id : angegeben || STANDARD_BEREICH;
        const ordner = db.legeOrdnerAn(bereichId, { name: ordnerNameAus(args.name), elternId });
        return { ordner: { id: ordner.id, name: ordner.name, eltern_id: ordner.elternId, pfad: db.ordnerPfade().get(ordner.id) }, arbeitsbereich_id: bereichId };
      }
    },
    {
      name: "ordner_umbenennen",
      title: "Ordner umbenennen",
      description: "Gibt einem Ordner im Prozessregister einen neuen Namen. Prozesse und Unterordner bleiben, wo sie sind.",
      inputSchema: { type: "object", properties: { ordner_id: { type: "string", description: "id aus register_lesen" }, name: { type: "string", description: "Neuer Name, höchstens 80 Zeichen" } }, required: ["ordner_id", "name"] },
      annotations: { ...SCHREIBEN, idempotentHint: true },
      run: async (args) => {
        const o = db.holeOrdner(textAus(args.ordner_id));
        if (!o) throw new WerkzeugFehler(`Ordner "${textAus(args.ordner_id)}" nicht gefunden.`);
        const ordner = db.benenneOrdnerUm(o.arbeitsbereich_id, o.id, ordnerNameAus(args.name));
        return { ordner: { id: ordner.id, name: ordner.name, eltern_id: ordner.elternId || null, pfad: db.ordnerPfade().get(ordner.id) } };
      }
    },
    {
      name: "ordner_loeschen",
      title: "Leeren Ordner löschen",
      description: "Löscht einen Ordner im Prozessregister, aber nur, wenn er leer ist (keine Unterordner, keine Prozesse). Prozesse vorher mit prozess_einordnen woanders hinlegen. Nur auf ausdrücklichen Wunsch verwenden.",
      inputSchema: { type: "object", properties: { ordner_id: { type: "string", description: "id aus register_lesen" } }, required: ["ordner_id"] },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const o = db.holeOrdner(textAus(args.ordner_id));
        if (!o) throw new WerkzeugFehler(`Ordner "${textAus(args.ordner_id)}" nicht gefunden.`);
        const pfad = db.ordnerPfade().get(o.id);
        db.loescheOrdner(o.arbeitsbereich_id, o.id);
        return { geloescht: true, ordner_id: o.id, pfad };
      }
    },
    {
      name: "prozess_einordnen",
      title: "Prozess einordnen und kurz beschreiben",
      description: "Legt einen Prozess in einen Ordner seines Arbeitsbereichs und/oder setzt seine kurzbeschreibung für die Karte im Register. Ändert das Modell nicht und legt keine neue Version an. Nur übergebene Felder ändern sich.",
      inputSchema: { type: "object", properties: { prozess_id: PROZESS_ID, ordner_id: ORDNER_ID, kurzbeschreibung: KURZBESCHREIBUNG }, required: ["prozess_id"] },
      annotations: { ...SCHREIBEN, idempotentHint: true },
      run: async (args) => {
        const prozess = db.holeProzess(textAus(args.prozess_id));
        if (!prozess) throw new WerkzeugFehler(`Prozess "${textAus(args.prozess_id)}" nicht gefunden. prozesse_auflisten zeigt alle Prozesse.`);
        const angaben = registerAngaben(db, args, prozess.arbeitsbereich_id);
        if (!("ordnerId" in angaben) && !("beschreibung" in angaben)) throw new WerkzeugFehler("Bitte ordner_id oder kurzbeschreibung angeben.");
        db.ordneProzessEin(prozess.id, angaben);
        const nachher = db.holeProzess(prozess.id);
        return {
          prozess_id: prozess.id,
          name: prozess.name,
          ordner_id: nachher.ordner_id || null,
          ordner: nachher.ordner_id ? db.ordnerPfade().get(nachher.ordner_id) || "" : "",
          kurzbeschreibung: nachher.beschreibung || ""
        };
      }
    },
    {
      name: "prozess_verschieben",
      title: "Prozess in einen anderen Arbeitsbereich verschieben",
      description: "Legt einen Prozess in einen anderen Arbeitsbereich. Dort liegt er auf der obersten Ebene des Registers, mit ordner_id gleich in einem Ordner des Zielbereichs. Modell, Versionen, Kommentare und kurzbeschreibung bleiben; es entsteht keine neue Version.",
      inputSchema: {
        type: "object",
        properties: {
          prozess_id: PROZESS_ID,
          arbeitsbereich_id: { type: "string", description: "id des Zielbereichs aus arbeitsbereiche_auflisten" },
          ordner_id: { type: "string", description: "id eines Ordners im Zielbereich aus register_lesen; ohne Angabe oberste Ebene" }
        },
        required: ["prozess_id", "arbeitsbereich_id"]
      },
      annotations: { ...SCHREIBEN, idempotentHint: true },
      run: async (args) => {
        const prozess = db.holeProzess(textAus(args.prozess_id));
        if (!prozess) throw new WerkzeugFehler(`Prozess "${textAus(args.prozess_id)}" nicht gefunden. prozesse_auflisten zeigt alle Prozesse.`);
        const zielId = bereichAus(db, args.arbeitsbereich_id);
        if (!zielId) throw new WerkzeugFehler("Bitte arbeitsbereich_id angeben.");
        if (zielId === prozess.arbeitsbereich_id) {
          throw new WerkzeugFehler(`Der Prozess liegt schon im Arbeitsbereich "${db.holeArbeitsbereich(zielId).name}". Für einen anderen Ordner im selben Bereich prozess_einordnen verwenden.`);
        }
        // Zielordner vor dem Verschieben prüfen, damit bei einem Fehler nichts geändert ist
        const { ordnerId = null } = registerAngaben(db, { ordner_id: args.ordner_id }, zielId);
        const von = db.holeArbeitsbereich(prozess.arbeitsbereich_id)?.name || "";
        db.verschiebeProzess(prozess.id, zielId);
        if (ordnerId) db.ordneProzessEin(prozess.id, { ordnerId });
        return {
          prozess_id: prozess.id,
          name: prozess.name,
          von_arbeitsbereich: von,
          arbeitsbereich_id: zielId,
          arbeitsbereich: db.holeArbeitsbereich(zielId).name,
          ordner_id: ordnerId,
          ordner: ordnerId ? db.ordnerPfade().get(ordnerId) || "" : ""
        };
      }
    },
    {
      name: "prozesse_auflisten",
      title: "Prozesse auflisten",
      description: "Gespeicherte Prozesse mit id, Name, kurzbeschreibung, Arbeitsbereich, Ordner (als Pfad), neuester Versionsnummer und Zeitpunkten, zuletzt geänderte zuerst. Mit arbeitsbereich_id nur die Prozesse dieses Bereichs.",
      inputSchema: { type: "object", properties: { arbeitsbereich_id: { type: "string", description: "id aus arbeitsbereiche_auflisten; ohne Angabe alle Prozesse" } } },
      annotations: NUR_LESEN,
      run: async (args) => {
        const pfade = db.ordnerPfade();
        return { prozesse: db.listeProzesse({ arbeitsbereichId: bereichAus(db, args.arbeitsbereich_id) }).map((p) => prozessZeile(p, pfade)) };
      }
    },
    {
      name: "prozess_lesen",
      title: "Prozess lesen",
      description: "Ein Prozess in einer Version: Modell als JSON (mit Arbeitshilfen und weiteren Angaben), offene Fragen, aktuelle Regelprüfung, Versionsliste, ursprüngliche Beschreibung. abweichungen nennt, was beim Neuaufbau verloren ginge.",
      inputSchema: {
        type: "object",
        properties: { prozess_id: PROZESS_ID, version: VERSION, mit_xml: { type: "boolean", description: "true liefert zusätzlich das BPMN-XML" } },
        required: ["prozess_id"]
      },
      annotations: NUR_LESEN,
      run: async (args) => {
        const { prozess, stand } = ladeStand(db, args.prozess_id, versionsNummer(args.version));
        const { modell, abweichungen } = await modellAusStand(stand);
        const pruefung = modell ? pruefungAus(bauenAusJson(modell)) : null;
        return {
          prozess_id: prozess.id,
          name: prozess.name,
          arbeitsbereich_id: prozess.arbeitsbereich_id,
          arbeitsbereich: db.holeArbeitsbereich(prozess.arbeitsbereich_id)?.name || "",
          ordner_id: prozess.ordner_id || null,
          ordner: prozess.ordner_id ? db.ordnerPfade().get(prozess.ordner_id) || "" : "",
          kurzbeschreibung: prozess.beschreibung || "",
          version: stand.version,
          neueste_version: prozess.aktuell?.version ?? stand.version,
          gespeichert: stand.erstellt,
          ki_modell: stand.ki_modell,
          notiz: stand.notiz,
          ursprungstext: stand.quelltext,
          modell,
          abweichungen,
          pruefung,
          versionen: prozess.versionen.map(({ version, ki_modell, notiz, erstellt }) => ({ version, ki_modell, notiz, erstellt })),
          ...(args.mit_xml ? { bpmn_xml: stand.bpmn_xml } : {})
        };
      }
    },
    {
      name: "prozess_erzeugen",
      title: "Prozess von der App-KI erzeugen",
      description: "Die KI der App macht aus einer Prozessbeschreibung ein Modell (mit Regelprüfung, Korrekturrunde und Anordnung) und speichert es als neuen Prozess. Kann eine Minute dauern.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: `Prozessbeschreibung in normaler Sprache, 20 bis ${config.maxTextLength} Zeichen` },
          prozessname: { type: "string", description: "Name des Prozesses; ohne Angabe benennt die KI ihn" },
          ki_modell: { type: "string", description: "id aus ki_modelle_auflisten; ohne Angabe das Standardmodell der App" },
          arbeitsbereich_id: BEREICH_NEU,
          ordner_id: ORDNER_ID,
          kurzbeschreibung: KURZBESCHREIBUNG
        },
        required: ["text"]
      },
      annotations: { ...SCHREIBEN, openWorldHint: true },
      run: async (args) => {
        const text = textAus(args.text);
        const prozessname = textAus(args.prozessname);
        if (text.length < 20) throw new WerkzeugFehler("Die Prozessbeschreibung ist zu kurz.");
        if (text.length > config.maxTextLength) throw new WerkzeugFehler(`Die Prozessbeschreibung ist zu lang (höchstens ${config.maxTextLength} Zeichen).`);
        const model = waehleKiModell(args.ki_modell);
        const arbeitsbereichId = bereichAus(db, args.arbeitsbereich_id);
        // Vor dem KI-Aufruf prüfen, damit nicht eine Minute umsonst gerechnet wird
        const register = registerAngaben(db, args, arbeitsbereichId || STANDARD_BEREICH);
        const beginn = Date.now();
        const ergebnis = await erzeugeModell({ text, prozessname, model, ...llmOption });
        const name = prozessname || ergebnis.prozessname || "Neuer Prozess";
        const gespeichert = db.speichereVersion({
          prozessId: null,
          name,
          arbeitsbereichId,
          ...register,
          bpmnXml: ergebnis.xml,
          quelltext: text,
          kiModell: model.id,
          kiJson: JSON.stringify(ergebnis.modellJson),
          pruefungJson: JSON.stringify(ergebnis.pruefung),
          notiz: "Erzeugt über Claude Desktop"
        });
        return {
          prozess_id: gespeichert.id,
          version: gespeichert.version,
          name,
          ki_modell: model.id,
          dauer_ms: Date.now() - beginn,
          pruefung: ergebnis.pruefung,
          unklarheiten: ergebnis.unklarheiten,
          nicht_modelliert: ergebnis.nichtModelliert,
          korrigiert: ergebnis.korrigiert
        };
      }
    },
    {
      name: "prozess_aendern",
      title: "Prozess von der App-KI ändern",
      description: "Die KI der App setzt eine Änderungsanweisung am neuesten Stand um (Regelprüfung und Anordnung wie beim Erzeugen) und speichert eine neue Version. Arbeitshilfen und weitere Angaben bleiben erhalten. Mit frage beantwortest du eine offene Frage aus unklarheiten. Fragt die KI zurück, wird nichts gespeichert.",
      inputSchema: {
        type: "object",
        properties: {
          prozess_id: PROZESS_ID,
          anweisung: { type: "string", description: "Was sich ändern soll, 3 bis 2000 Zeichen; bei frage die Antwort darauf" },
          element_id: { type: "string", description: "Bezug auf ein Element; \"das\" oder \"dieser Schritt\" in der Anweisung meinen dann dieses" },
          frage: { type: "string", description: "Die offene Frage aus unklarheiten, die anweisung beantwortet" },
          ki_modell: { type: "string", description: "id aus ki_modelle_auflisten; ohne Angabe das Standardmodell der App" },
          verluste_akzeptieren: VERLUSTE
        },
        required: ["prozess_id", "anweisung"]
      },
      annotations: { ...SCHREIBEN, openWorldHint: true },
      run: async (args) => {
        const anweisung = textAus(args.anweisung);
        if (anweisung.length < 3) throw new WerkzeugFehler("Bitte sag, was sich ändern soll.");
        if (anweisung.length > 2000) throw new WerkzeugFehler("Die Anweisung ist zu lang (höchstens 2000 Zeichen).");
        const { prozess, stand } = ladeStand(db, args.prozess_id);
        const { modell, abweichungen } = await modellAusStand(stand);
        if (!modell || modell.elemente.length === 0) throw new WerkzeugFehler("Der Prozess hat kein Modell, das geändert werden kann.");
        pruefeVerluste(abweichungen, args.verluste_akzeptieren);
        const elementId = textAus(args.element_id);
        const element = elementId ? modell.elemente.find((e) => e.id === elementId) : null;
        if (elementId && !element) throw new WerkzeugFehler(`Element "${elementId}" gibt es im Modell nicht.`);
        const bezug = { elementId, elementName: element?.name || "", frage: textAus(args.frage) };
        const model = waehleKiModell(args.ki_modell);
        const ergebnis = await aendereModell({ modellJson: modell, anweisung, bezug, model, ...llmOption });
        const { texte, rueckfrage } = ergebnis.aenderung;
        const antwort = { aenderungen: texte, rueckfrage, aenderung: aenderungKurz(ergebnis.aenderung), pruefung: ergebnis.pruefung, unklarheiten: ergebnis.unklarheiten };
        if (ergebnis.aenderung.unveraendert) {
          return { gespeichert: false, prozess_id: prozess.id, version: stand.version, ...antwort };
        }
        const gespeichert = db.speichereVersion({
          prozessId: prozess.id,
          name: prozess.name,
          bpmnXml: ergebnis.xml,
          quelltext: stand.quelltext,
          kiModell: model.id,
          kiJson: JSON.stringify(ergebnis.modellJson),
          pruefungJson: JSON.stringify(ergebnis.pruefung),
          notiz: `Über Claude Desktop geändert: ${anweisung}`.slice(0, 500)
        });
        return { gespeichert: true, prozess_id: gespeichert.id, version: gespeichert.version, ...antwort };
      }
    },
    {
      name: "modell_speichern",
      title: "Eigenes Modell prüfen und speichern",
      description: "Nimmt ein Prozessmodell als JSON (Format in anleitung_lesen), prüft es gegen das Regelwerk, ordnet es an und speichert es: ohne prozess_id als neuen Prozess, mit prozess_id als neue Version. nur_pruefen: true prüft nur. Fehlende beschreibung oder wissen an bestehenden Elementen werden übernommen.",
      inputSchema: {
        type: "object",
        properties: {
          modell: { type: "object", description: "Prozessmodell mit prozessname, pool, rollen, externe, elemente, fluesse, nachrichten, daten, unklarheiten, nicht_modelliert", additionalProperties: true },
          prozess_id: { type: "string", description: "Bestehender Prozess; ohne Angabe wird ein neuer angelegt" },
          name: { type: "string", description: "Name des Prozesses in der Liste; ohne Angabe bleibt der bisherige bzw. gilt prozessname" },
          arbeitsbereich_id: BEREICH_NEU,
          ordner_id: { ...ORDNER_ID, description: `${ORDNER_ID.description} Ohne Angabe bleibt der bisherige Ordner.` },
          kurzbeschreibung: { ...KURZBESCHREIBUNG, description: `${KURZBESCHREIBUNG.description} Ohne Angabe bleibt die bisherige.` },
          notiz: NOTIZ,
          nur_pruefen: { type: "boolean", description: "true: nur prüfen und Unterschiede zeigen, nichts speichern" },
          verluste_akzeptieren: VERLUSTE
        },
        required: ["modell"]
      },
      annotations: SCHREIBEN,
      run: async (args) => {
        let roh = modellAusEingabe(args.modell);
        const arbeitsbereichId = bereichAus(db, args.arbeitsbereich_id);
        let vorher = null;
        if (textAus(args.prozess_id)) {
          vorher = ladeStand(db, args.prozess_id);
          const { modell: alt, abweichungen } = await modellAusStand(vorher.stand);
          if (alt) {
            if (!args.nur_pruefen) pruefeVerluste(abweichungen, args.verluste_akzeptieren);
            roh = uebernehmeFehlendeAngaben(roh, alt);
            vorher.modell = normalisiereModell(alt).modell;
          }
        }
        const register = registerAngaben(db, args, vorher ? vorher.prozess.arbeitsbereich_id : arbeitsbereichId || STANDARD_BEREICH);
        const ergebnis = bauenAusJson(roh);
        if (ergebnis.modell.elemente.length === 0) throw new WerkzeugFehler("Kein Element des Modells ist gültig.");
        const pruefung = pruefungAus(ergebnis);
        const aenderung = aenderungKurz(vorher?.modell ? vergleicheModelle(vorher.modell, ergebnis.modell) : null);
        if (args.nur_pruefen) return { gespeichert: false, pruefung, aenderung };

        const gespeichert = db.speichereVersion({
          prozessId: vorher?.prozess.id || null,
          name: textAus(args.name) || vorher?.prozess.name || ergebnis.modell.prozessname,
          arbeitsbereichId,
          ...register,
          bpmnXml: zuXml(ergebnis.modell),
          quelltext: vorher?.stand.quelltext || "",
          kiModell: QUELLE,
          kiJson: JSON.stringify(roh),
          pruefungJson: JSON.stringify(pruefung),
          notiz: textAus(args.notiz) || "Modell über Claude Desktop gespeichert"
        });
        return { gespeichert: true, prozess_id: gespeichert.id, version: gespeichert.version, pruefung, aenderung };
      }
    },
    {
      name: "arbeitshilfen_setzen",
      title: "Arbeitshilfen und Angaben an Schritten setzen",
      description: "Setzt an einzelnen Elementen die Arbeitshilfe und an Aufgaben und Teilprozessen die weiteren Angaben, direkt im gespeicherten Modell, ohne KI und ohne neue Anordnung. Nur übergebene Felder ändern sich. Alle Einträge zusammen ergeben eine neue Version.",
      inputSchema: {
        type: "object",
        properties: {
          prozess_id: PROZESS_ID,
          eintraege: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                element_id: { type: "string", description: "id des Elements aus prozess_lesen (auch innerhalb aufgeklappter Teilprozesse)" },
                arbeitshilfe: { type: "string", description: "Text der Arbeitshilfe (BPMN-Feld documentation); \"\" löscht sie" },
                dokumente: ANGABEN_LISTE("Dokumente und Vorlagen"),
                ansprechpersonen: ANGABEN_LISTE("Ansprechpersonen als Rolle"),
                rechtsgrundlagen: ANGABEN_LISTE("Rechtsgrundlagen")
              },
              required: ["element_id"]
            }
          },
          notiz: NOTIZ
        },
        required: ["prozess_id", "eintraege"]
      },
      annotations: SCHREIBEN,
      run: async (args) => {
        const eintraege = Array.isArray(args.eintraege) ? args.eintraege : [];
        if (eintraege.length === 0) throw new WerkzeugFehler("eintraege ist leer.");
        const { prozess, stand } = ladeStand(db, args.prozess_id);
        const moddle = neuesModdle();
        const { rootElement, elementsById } = await moddle.fromXML(stand.bpmn_xml);
        const geaendert = [];
        for (const eintrag of eintraege) {
          const id = textAus(eintrag?.element_id);
          const bo = elementsById[id];
          if (!bo || !bo.$instanceOf("bpmn:FlowNode")) throw new WerkzeugFehler(`Element "${id}" gibt es im Modell nicht (oder es ist kein Schritt, Ereignis oder Gateway). Nichts wurde gespeichert.`);
          if ("arbeitshilfe" in eintrag) {
            const text = textAus(eintrag.arbeitshilfe);
            bo.documentation = text ? [moddle.create("bpmn:Documentation", { text })] : [];
          }
          const felder = PPWissen.FELDER.filter((f) => f.key in eintrag);
          if (felder.length) {
            if (!bo.$instanceOf("bpmn:Activity")) throw new WerkzeugFehler(`"${bo.name || id}" ist keine Aufgabe und kein Teilprozess; weitere Angaben gibt es nur dort. Nichts wurde gespeichert.`);
            const wissen = PPWissen.lesen(bo);
            for (const f of felder) {
              const wert = eintrag[f.key];
              wissen[f.key] = Array.isArray(wert) ? liste(wert) : PPWissen.zeilen(wert);
            }
            bo.extensionElements = PPWissen.alsExtensionElements(moddle, bo, wissen);
          }
          geaendert.push({ element_id: id, name: bo.name || "" });
        }
        const { xml } = await moddle.toXML(rootElement, { format: true });
        const gespeichert = db.speichereVersion({
          prozessId: prozess.id,
          name: prozess.name,
          bpmnXml: xml,
          quelltext: stand.quelltext,
          kiModell: stand.ki_modell,
          kiJson: stand.ki_json,
          pruefungJson: stand.pruefung_json,
          notiz: textAus(args.notiz) || `Angaben über Claude Desktop: ${geaendert.map((g) => g.name || g.element_id).join(", ")}`.slice(0, 500)
        });
        return { prozess_id: gespeichert.id, version: gespeichert.version, geaendert };
      }
    },
    {
      name: "bpmn_xml_speichern",
      title: "BPMN-XML speichern",
      description: "Speichert ein BPMN-2.0-XML unverändert, etwa aus einem anderen Werkzeug oder von Hand bearbeitet: ohne prozess_id als neuen Prozess, sonst als neue Version. Meldet, was nicht zum Basis-Level gehört.",
      inputSchema: {
        type: "object",
        properties: {
          bpmn_xml: { type: "string", description: "Vollständiges BPMN-2.0-XML" },
          prozess_id: { type: "string", description: "Bestehender Prozess; ohne Angabe ein neuer" },
          name: { type: "string" },
          arbeitsbereich_id: BEREICH_NEU,
          ordner_id: { ...ORDNER_ID, description: `${ORDNER_ID.description} Ohne Angabe bleibt der bisherige Ordner.` },
          kurzbeschreibung: { ...KURZBESCHREIBUNG, description: `${KURZBESCHREIBUNG.description} Ohne Angabe bleibt die bisherige.` },
          notiz: NOTIZ
        },
        required: ["bpmn_xml"]
      },
      annotations: SCHREIBEN,
      run: async (args) => {
        const bpmnXml = String(args.bpmn_xml || "");
        const arbeitsbereichId = bereichAus(db, args.arbeitsbereich_id);
        let gelesen;
        try {
          gelesen = await leseModellAusXml(bpmnXml);
        } catch {
          throw new WerkzeugFehler("bpmn_xml ist kein gültiges BPMN-XML.");
        }
        if (!gelesen.modell) throw new WerkzeugFehler("Im XML ist kein Prozess enthalten.");
        const vorher = textAus(args.prozess_id) ? ladeStand(db, args.prozess_id) : null;
        const register = registerAngaben(db, args, vorher ? vorher.prozess.arbeitsbereich_id : arbeitsbereichId || STANDARD_BEREICH);
        const gespeichert = db.speichereVersion({
          prozessId: vorher?.prozess.id || null,
          name: textAus(args.name) || vorher?.prozess.name || gelesen.modell.prozessname || "Neuer Prozess",
          arbeitsbereichId,
          ...register,
          bpmnXml,
          quelltext: vorher?.stand.quelltext || "",
          notiz: textAus(args.notiz) || "XML über Claude Desktop gespeichert"
        });
        return { prozess_id: gespeichert.id, version: gespeichert.version, abweichungen: gelesen.abweichungen };
      }
    },
    {
      name: "version_wiederherstellen",
      title: "Ältere Version wiederherstellen",
      description: "Speichert den Stand einer älteren Version als neue, neueste Version. Nichts geht verloren.",
      inputSchema: { type: "object", properties: { prozess_id: PROZESS_ID, version: { ...VERSION, description: "Versionsnummer, die wiederhergestellt wird" } }, required: ["prozess_id", "version"] },
      annotations: SCHREIBEN,
      run: async (args) => {
        const version = versionsNummer(args.version);
        if (!version) throw new WerkzeugFehler("Bitte die Versionsnummer angeben.");
        const { prozess } = ladeStand(db, args.prozess_id, version);
        const gespeichert = stelleVersionWiederHer(db, prozess.id, version, { zusatz: " über Claude Desktop" });
        return { prozess_id: gespeichert.id, version: gespeichert.version, wiederhergestellt: version };
      }
    },
    {
      name: "prozess_loeschen",
      title: "Prozess endgültig löschen",
      description: "Löscht einen Prozess mit allen Versionen endgültig. Lässt sich nicht rückgängig machen. Nur auf ausdrücklichen Wunsch verwenden. Läufe im Leitstand bleiben erhalten; laeufe_des_prozesses zeigt vorher, ob es welche gibt.",
      inputSchema: { type: "object", properties: { prozess_id: PROZESS_ID }, required: ["prozess_id"] },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      run: async (args) => {
        const { prozess } = ladeStand(db, args.prozess_id);
        const laeufe = db.leitstand.anzahlLaeufe(prozess.id);
        db.loescheProzess(prozess.id);
        return {
          geloescht: true,
          prozess_id: prozess.id,
          name: prozess.name,
          versionen: prozess.versionen.length,
          ...(laeufe ? { hinweis: `${laeufe} Lauf/Läufe im Leitstand bleiben mit dem Prozessnamen erhalten; ihre Elemente lassen sich nicht mehr prüfen.` } : {})
        };
      }
    },
    {
      name: "handbuch_link",
      title: "Handbuch als PDF",
      description: "Erzeugt einen Link auf das Handbuch eines Prozesses als PDF (Deckblatt, Inhaltsverzeichnis, Kapitel je Schwimmbahn mit Arbeitshilfen und Angaben). Der Link gilt eine Stunde und braucht keine Anmeldung; gib ihn dem Menschen weiter.",
      inputSchema: { type: "object", properties: { prozess_id: PROZESS_ID, version: VERSION }, required: ["prozess_id"] },
      annotations: NUR_LESEN,
      run: async (args, { basisUrl }) => {
        const { prozess, stand } = ladeStand(db, args.prozess_id, versionsNummer(args.version));
        const bis = Date.now() + LINK_GUELTIG_MS;
        const link = `${basisUrl}/api/mcp/handbuch/${encodeURIComponent(prozess.id)}/${stand.version}?bis=${bis}&sig=${signatur(prozess.id, stand.version, bis)}`;
        return { link, name: prozess.name, version: stand.version, gueltig_bis: new Date(bis).toISOString() };
      }
    },
    {
      name: "ki_modelle_auflisten",
      title: "KI-Modelle der App",
      description: "KI-Modelle, mit denen prozess_erzeugen und prozess_aendern arbeiten können. Das erste ist der Standard.",
      inputSchema: { type: "object", properties: {} },
      annotations: NUR_LESEN,
      run: async () => ({ modelle: verfuegbareModelle().map(({ id, label }) => ({ id, label })) })
    },
    ...leitstandWerkzeuge(db)
  ];
}

// ---------- Leitstand (Phase 13) ----------

const LAUF_ID = { type: "string", description: "Lauf: id oder Nummer wie \"L-12\" (aus laeufe_suchen oder lauf_anlegen)" };
const WARTE_ART = { type: "string", enum: WARTE_ARTEN, description: "Nur Wartepunkte dieser Art; ein ereignisbasiertes Gateway passt auch zu den Arten der Ereignisse dahinter" };
const KANAL = { type: "string", enum: Object.keys(KANAELE), description: "Wo das Ereignis eintrifft, aus der Arbeitshilfe: mail, system (Knopf, Haken, Status in einer Anwendung) oder gespraech (Chat mit Patrick). Bei einem Zeitereignis weglassen" };
const WARTE_KANAL = { type: "string", enum: [...Object.keys(KANAELE), OHNE_KANAL], description: "Nur Wartepunkte dieses Kanals; ohne: Wartepunkte ohne Kanal" };
const WARTEPUNKT_ID = { type: "string", description: "wartepunkt_id aus lauf_lesen, wartepunkte_suchen oder fristen_faellig" };
const ELEMENT_ID = (wozu) => ({ type: "string", description: `${wozu}: id eines Elements aus prozess_lesen (neueste Version)` });
const BEZUEGE = {
  type: "array",
  description: "Bezüge des Laufs, frei und ungeprüft, z. B. [{\"art\": \"Vorgangsakte\", \"wert\": \"VA-0076\"}, {\"art\": \"Angebot\", \"wert\": \"2026-16\"}]",
  items: { type: "object", properties: { art: { type: "string" }, wert: { type: "string" } }, required: ["art", "wert"] }
};
const TAG = (wozu) => ({ type: "string", description: `${wozu} als Tag JJJJ-MM-TT (Berliner Zeit)` });
const MAX = { type: "integer", minimum: 1, maximum: 200, description: "Höchstzahl der Treffer, Standard 50" };

function leitstandWerkzeuge(db) {
  const ls = db.leitstand;
  return [
    {
      name: "lauf_anlegen",
      title: "Leitstand: Lauf anlegen",
      description: "Beginnt einen Lauf im Leitstand: Du arbeitest einen Prozess für einen Auftrag ab. Die Prozessversion setzt der Leitstand selbst (immer die neueste). Für den Aufruf eines anderen Prozesses aus einem Lauf heraus aufruf_starten nehmen. beginn nur zum Nachtragen eines Laufs, der schon früher begann.",
      inputSchema: {
        type: "object",
        properties: {
          prozess_id: PROZESS_ID,
          auftrag: { type: "string", description: "Der Auftrag in einem Satz, z. B. „Angebot für die Stadt Paderborn erstellen“" },
          bezuege: BEZUEGE,
          beginn: { type: "string", description: "Nur zum Nachtragen: Tag (JJJJ-MM-TT) oder Zeitpunkt (ISO), nicht in der Zukunft; ohne Angabe jetzt" },
          text: { type: "string", description: "Optionaler Text zum ersten Eintrag; ohne Angabe der Auftrag" }
        },
        required: ["prozess_id", "auftrag"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.laufAnlegen({ prozessId: textAus(a.prozess_id), auftrag: a.auftrag, bezuege: a.bezuege, beginn: a.beginn, text: a.text })
    },
    {
      name: "aufruf_starten",
      title: "Leitstand: Aufruf eines anderen Prozesses starten",
      description: "Ein Lauf ruft an einem Schritt einen anderen Prozess auf (z. B. „Angebot erstellen“ ruft „Mail beantworten“). Legt dafür einen eigenen Lauf an, der den aufrufenden Lauf und Schritt trägt, und vermerkt den Aufruf im aufrufenden Lauf. Endet der aufgerufene Lauf, steht „Aufruf beendet“ automatisch im aufrufenden.",
      inputSchema: {
        type: "object",
        properties: {
          lauf_id: { ...LAUF_ID, description: "Der aufrufende Lauf (id oder L-Nummer)" },
          element_id: ELEMENT_ID("Der aufrufende Schritt im Prozess des aufrufenden Laufs"),
          prozess_id: { type: "string", description: "id des aufgerufenen Prozesses aus prozesse_auflisten" },
          auftrag: { type: "string", description: "Auftrag des aufgerufenen Laufs in einem Satz" },
          bezuege: BEZUEGE,
          text: { type: "string", description: "Optionaler Text zum ersten Eintrag des aufgerufenen Laufs" }
        },
        required: ["lauf_id", "element_id", "prozess_id", "auftrag"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.aufrufStarten({ laufId: a.lauf_id, elementId: a.element_id, prozessId: textAus(a.prozess_id), auftrag: a.auftrag, bezuege: a.bezuege, text: a.text })
    },
    {
      name: "lauf_eintragen",
      title: "Leitstand: Verlaufseintrag schreiben",
      description: `Schreibt einen Eintrag in den Verlauf eines offenen Laufs. Arten: ${FREIE_ARTEN.join(", ")}. schritt_erledigt und entscheidung brauchen element_id (bei entscheidung das Gateway, im text der gewählte Weg). Warten, Treffer, Fortsetzen, Aufrufe und das Ende haben eigene Werkzeuge. Die Prozessversion setzt der Leitstand.`,
      inputSchema: {
        type: "object",
        properties: {
          lauf_id: LAUF_ID,
          art: { type: "string", enum: FREIE_ARTEN },
          element_id: ELEMENT_ID("Betroffenes Element"),
          text: { type: "string", description: "Freier Text: was getan, entschieden oder festgestellt wurde. Pflicht ohne element_id." },
          zeitpunkt: { type: "string", description: "Nur zum Nachtragen: Tag (JJJJ-MM-TT) oder Zeitpunkt (ISO), nicht in der Zukunft; ohne Angabe jetzt" }
        },
        required: ["lauf_id", "art"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.eintragen({ laufId: a.lauf_id, art: a.art, elementId: a.element_id, text: a.text, zeitpunkt: a.zeitpunkt })
    },
    {
      name: "lauf_bezug_setzen",
      title: "Leitstand: Bezug ergänzen oder entfernen",
      description: "Ergänzt einen Bezug (freie Kennung mit Art und Wert, z. B. Angebot 2026-16) an einem offenen Lauf oder entfernt ihn mit entfernen: true. Steht im Verlauf.",
      inputSchema: {
        type: "object",
        properties: { lauf_id: LAUF_ID, art: { type: "string" }, wert: { type: "string" }, entfernen: { type: "boolean", description: "true entfernt den Bezug" } },
        required: ["lauf_id", "art", "wert"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.setzeBezug({ laufId: a.lauf_id, art: a.art, wert: a.wert, entfernen: a.entfernen === true })
    },
    {
      name: "lauf_fortsetzen",
      title: "Leitstand: Lauf fortsetzen",
      description: "Vermerkt, dass du einen Lauf wieder aufnimmst, mit der neuesten Prozessversion. hinweise melden, wenn sich die Version seit dem letzten Eintrag geändert hat oder eine Wartestelle dort fehlt; dann vorher prozess_lesen. Einen erfüllten Wartepunkt schließt du mit wartepunkt_schliessen.",
      inputSchema: {
        type: "object",
        properties: { lauf_id: LAUF_ID, element_id: ELEMENT_ID("Optional: Stelle, an der es weitergeht"), text: { type: "string", description: "Optional: Anlass, z. B. „Antwort von Paderborn eingegangen“" } },
        required: ["lauf_id"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.fortsetzen({ laufId: a.lauf_id, elementId: a.element_id, text: a.text })
    },
    {
      name: "lauf_abschliessen",
      title: "Leitstand: Lauf abschließen",
      description: "Schließt einen Lauf mit dem erreichten Endereignis ab. ohne_korrektur: true, wenn der Lauf ohne Korrektur durch Patrick durchlief; notiz kurz dazu. Offene Wartepunkte entfallen mit, geschlossene_wartepunkte nennt sie; aufgerufene Läufe bleiben, wie sie sind (hinweise nennen offene).",
      inputSchema: {
        type: "object",
        properties: {
          lauf_id: LAUF_ID,
          endereignis_id: ELEMENT_ID("Erreichtes Endereignis (typ \"ende\")"),
          ohne_korrektur: { type: "boolean", description: "true: ohne Korrektur durch Patrick durchgelaufen; false: Patrick hat korrigiert" },
          notiz: { type: "string", description: "Kurze Notiz zum Abschluss, z. B. was korrigiert wurde" }
        },
        required: ["lauf_id", "endereignis_id", "ohne_korrektur", "notiz"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.abschliessen({ laufId: a.lauf_id, endereignisId: a.endereignis_id, ohneKorrektur: a.ohne_korrektur, notiz: a.notiz })
    },
    {
      name: "lauf_abbrechen",
      title: "Leitstand: Lauf abbrechen",
      description: "Bricht einen Lauf ab (es gibt kein Löschen). Die Auswertung zählt abgebrochene Läufe getrennt. Offene Wartepunkte entfallen mit, geschlossene_wartepunkte nennt sie.",
      inputSchema: { type: "object", properties: { lauf_id: LAUF_ID, grund: { type: "string", description: "Warum der Lauf abgebrochen wird" } }, required: ["lauf_id", "grund"] },
      annotations: SCHREIBEN,
      run: async (a) => ls.abbrechen({ laufId: a.lauf_id, grund: a.grund })
    },
    {
      name: "wartepunkt_setzen",
      title: "Leitstand: Wartepunkt setzen",
      description: "Der Lauf wartet an einem Element auf jemanden oder etwas. Frist ist Pflicht; bewusst ohne Frist geht es nur mit ohne_frist_grund, nie am Zeitereignis. Ein Lauf kann mehrere offene Wartepunkte haben (parallele Zweige). Solange einer offen ist, steht der Lauf auf „wartet“. Fällige Fristen zeigt fristen_faellig. Die Antwort nennt die art der Wartestelle aus dem Modell; hinweise melden, wenn das Element keine Wartestelle ist (empfangendes Zwischenereignis oder ereignisbasiertes Gateway mit einem Nachrichtenereignis dahinter) oder der Kanal fehlt.",
      inputSchema: {
        type: "object",
        properties: {
          lauf_id: LAUF_ID,
          element_id: ELEMENT_ID("Element, an dem gewartet wird: Zwischenereignis oder ereignisbasiertes Gateway"),
          worauf: { type: "string", description: "Auf wen oder was gewartet wird, z. B. „Antwort der Stadt Paderborn auf das Angebot“" },
          merkmal: { type: "string", description: "Hartes Merkmal zur Vorauswahl, z. B. Aktenzeichen, Angebotsnummer oder Organisation" },
          erkennung: { type: "string", description: "Ein Satz, woran man das Ereignis erkennt" },
          kanal: KANAL,
          frist: TAG("Frist; Pflicht, außer mit ohne_frist_grund"),
          ohne_frist_grund: { type: "string", description: "Statt frist: warum hier bewusst ohne Frist gewartet wird, z. B. „interne Übergabe an Patrick“. Der Wartepunkt wird dann nie fällig" },
          bei_fristablauf: { type: "string", description: "Was laut Modell bei Fristablauf folgt" },
          weiter_bei_element_id: ELEMENT_ID("Stelle, an der es nach dem Ereignis weitergeht"),
          seit: { type: "string", description: "Nur zum Nachtragen: seit wann gewartet wird, Tag (JJJJ-MM-TT) oder Zeitpunkt (ISO); ohne Angabe jetzt" }
        },
        required: ["lauf_id", "element_id", "worauf"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.wartepunktSetzen({ laufId: a.lauf_id, elementId: a.element_id, worauf: a.worauf, merkmal: a.merkmal, erkennung: a.erkennung, kanal: a.kanal, frist: a.frist, ohneFristGrund: a.ohne_frist_grund, beiFristablauf: a.bei_fristablauf, weiterBeiElementId: a.weiter_bei_element_id, seit: a.seit })
    },
    {
      name: "wartepunkt_aendern",
      title: "Leitstand: Wartepunkt ändern",
      description: "Ändert Angaben eines offenen Wartepunkts, vor allem die Frist. Nur übergebene Felder ändern sich. Im Verlauf steht die alte und die neue Frist. Nach einer Verlängerung gilt die Fälligkeit als neu (Wartepunkt-ID und Frist zusammen).",
      inputSchema: {
        type: "object",
        properties: {
          wartepunkt_id: WARTEPUNKT_ID,
          frist: TAG("Neue Frist"),
          ohne_frist_grund: { type: "string", description: "Statt frist: entfernt die Frist, mit Grund" },
          worauf: { type: "string" },
          merkmal: { type: "string" },
          erkennung: { type: "string" },
          kanal: { ...KANAL, enum: [...KANAL.enum, ""], description: `${KANAL.description}; "" entfernt ihn` },
          bei_fristablauf: { type: "string" },
          weiter_bei_element_id: ELEMENT_ID("Neue Stelle zum Weitermachen; \"\" entfernt sie"),
          grund: { type: "string", description: "Warum geändert wird, z. B. „Paderborn bittet um zwei Wochen mehr“" }
        },
        required: ["wartepunkt_id"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.wartepunktAendern({ wartepunktId: a.wartepunkt_id, frist: a.frist, ohneFristGrund: a.ohne_frist_grund, worauf: a.worauf, merkmal: a.merkmal, erkennung: a.erkennung, kanal: a.kanal, beiFristablauf: a.bei_fristablauf, weiterBeiElementId: a.weiter_bei_element_id, grund: a.grund })
    },
    {
      name: "wartepunkt_schliessen",
      title: "Leitstand: Wartepunkt schließen",
      description: `Schließt einen offenen Wartepunkt. ergebnis: ${WARTE_ERGEBNISSE.join(", ")}. Danach mit lauf_fortsetzen weitermachen. Ein Treffer schließt nie von selbst.`,
      inputSchema: {
        type: "object",
        properties: { wartepunkt_id: WARTEPUNKT_ID, ergebnis: { type: "string", enum: WARTE_ERGEBNISSE }, text: { type: "string", description: "Was eingetroffen ist oder warum das Warten endet" } },
        required: ["wartepunkt_id", "ergebnis", "text"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.wartepunktSchliessen({ wartepunktId: a.wartepunkt_id, ergebnis: a.ergebnis, text: a.text })
    },
    {
      name: "treffer_vermerken",
      title: "Leitstand: Treffer vermerken",
      description: "Vermerkt einen möglichen Treffer zu einem Wartepunkt, z. B. eine Mail, die passen könnte. Ein Treffer ist ein Hinweis: der Wartepunkt bleibt offen, bis du ihn prüfst und mit wartepunkt_schliessen schließt.",
      inputSchema: {
        type: "object",
        properties: {
          wartepunkt_id: WARTEPUNKT_ID,
          erkannt_von: { type: "string", description: "Wer den Treffer erkannt hat, z. B. „claude“ oder später ein anderer Kanal" },
          text: { type: "string", description: "Was gefunden wurde und wo" }
        },
        required: ["wartepunkt_id", "erkannt_von", "text"]
      },
      annotations: SCHREIBEN,
      run: async (a) => ls.trefferVermerken({ wartepunktId: a.wartepunkt_id, erkanntVon: a.erkannt_von, text: a.text })
    },
    {
      name: "lauf_lesen",
      title: "Leitstand: Lauf mit Verlauf lesen",
      description: "Ein Lauf mit Stand, Bezügen, Herkunft, aufgerufenen Läufen, allen Wartepunkten und dem Verlauf in zeitlicher Folge (je Eintrag zeit = wann es geschah, erfasst = wann eingetragen, nachgetragen, Art, Element, Prozessversion, Text).",
      inputSchema: { type: "object", properties: { lauf_id: LAUF_ID }, required: ["lauf_id"] },
      annotations: NUR_LESEN,
      run: async (a) => ls.lauf(a.lauf_id)
    },
    {
      name: "laeufe_suchen",
      title: "Leitstand: Läufe auflisten und suchen",
      description: `Läufe mit Stand, Bezügen, worauf sie warten, Herkunft und Datum des letzten Eintrags, zuletzt bewegte zuerst. stand: offen (Standard, läuft und wartet), alle oder einer von ${STAENDE.join(", ")}. bezug, merkmal und text suchen als Teilwort ohne Rücksicht auf Groß- und Kleinschreibung.`,
      inputSchema: {
        type: "object",
        properties: {
          stand: { type: "string", enum: ["offen", "alle", ...STAENDE] },
          prozess_id: { type: "string", description: "Nur Läufe dieses Prozesses" },
          bezug: { type: "string", description: "Wert oder „Art Wert“ eines Bezugs, z. B. VA-0076" },
          merkmal: { type: "string", description: "Merkmal eines Wartepunkts" },
          text: { type: "string", description: "Sucht in Auftrag, Prozessname, Bezügen, Wartepunkten und Verlauf" },
          max: MAX
        }
      },
      annotations: NUR_LESEN,
      run: async (a) => ({ laeufe: ls.suchen({ stand: a.stand, prozessId: textAus(a.prozess_id), bezug: textAus(a.bezug), merkmal: textAus(a.merkmal), text: textAus(a.text), max: a.max }) })
    },
    {
      name: "wartepunkte_suchen",
      title: "Leitstand: Wartepunkte auflisten und suchen",
      description: "Offene Wartepunkte (mit nur_offen: false auch geschlossene) mit Lauf, Bezügen, Frist und Zahl der Treffer, früheste Frist zuerst, ohne Frist am Ende (frist: null, ohne_frist_grund). Zum Abgleich, ob ein Ereignis zu einem wartenden Lauf passt: nach merkmal, bezug oder text suchen. art der Wartestelle kommt aus dem Modell: zeit, nachricht, bedingt, sonst die Elementart; am ereignisbasierten Gateway nennt ereignisse die Ereignisse dahinter. kanal sagt, wo das Ereignis eintrifft (leer: nicht angegeben). gesamt zählt alle Passenden, auch über max hinaus.",
      inputSchema: {
        type: "object",
        properties: {
          merkmal: { type: "string" },
          bezug: { type: "string" },
          text: { type: "string", description: "Sucht in worauf, Merkmal, Erkennung, Element und Auftrag" },
          art: WARTE_ART,
          kanal: WARTE_KANAL,
          ohne_frist: { type: "boolean", description: "true: nur Wartepunkte ohne Frist" },
          nur_offen: { type: "boolean", description: "Standard true" },
          max: MAX
        }
      },
      annotations: NUR_LESEN,
      run: async (a) => ls.wartepunkteSuchen({ merkmal: textAus(a.merkmal), bezug: textAus(a.bezug), text: textAus(a.text), art: textAus(a.art), kanal: textAus(a.kanal), ohneFrist: a.ohne_frist === true, nurOffen: a.nur_offen !== false, max: a.max })
    },
    {
      name: "fristen_faellig",
      title: "Leitstand: fällige Fristen",
      description: "Offene Wartepunkte offener Läufe, deren Frist bis zum Tag bis (Standard heute, Berliner Zeit) erreicht ist, mit allem, was für ein To-do nötig ist, auch art der Wartestelle und kanal. Mit alle: true alle offenen Wartepunkte ohne Blick auf die Frist, auch die ohne Frist.",
      inputSchema: { type: "object", properties: { bis: TAG("Bis einschließlich"), alle: { type: "boolean", description: "true: alle offenen Wartepunkte, nicht nur fällige; nicht zusammen mit bis" }, art: WARTE_ART, kanal: WARTE_KANAL } },
      annotations: NUR_LESEN,
      run: async (a) => ls.faelligeFristen({ bis: a.bis, alle: a.alle === true, art: textAus(a.art), kanal: textAus(a.kanal) })
    },
    {
      name: "laeufe_des_prozesses",
      title: "Leitstand: Läufe eines Prozesses",
      description: "Alle Läufe eines Prozesses, auch abgeschlossene und abgebrochene, neueste zuerst, mit Gesamtzahl. Geht auch für gelöschte Prozesse (prozess_id aus einem Lauf).",
      inputSchema: { type: "object", properties: { prozess_id: PROZESS_ID, max: MAX }, required: ["prozess_id"] },
      annotations: NUR_LESEN,
      run: async (a) => ls.laeufeDesProzesses(textAus(a.prozess_id), { max: a.max })
    },
    {
      name: "leitstand_auswertung",
      title: "Leitstand: Auswertung",
      description: "Wie oft welcher Prozess lief (offen, abgeschlossen, abgebrochen getrennt; abgeschlossene mit und ohne Korrektur, je erreichtem Endereignis) und wie oft er von welchem Prozess an welchem Schritt aufgerufen wurde.",
      inputSchema: { type: "object", properties: { seit: TAG("Nur Läufe, die ab diesem Tag begannen") } },
      annotations: NUR_LESEN,
      run: async (a) => ls.auswertung({ seit: a.seit })
    }
  ];
}

// ---------- Protokoll ----------

function antwort(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function fehler(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function rufeWerkzeug(werkzeug, args, kontext) {
  try {
    const ergebnis = await werkzeug.run(args || {}, kontext);
    const text = typeof ergebnis === "string" ? ergebnis : JSON.stringify(ergebnis, null, 2);
    return { content: [{ type: "text", text }], isError: false };
  } catch (error) {
    const bekannt = error instanceof WerkzeugFehler || error instanceof LlmError || error instanceof OrdnerFehler || error instanceof LeitstandFehler;
    if (!bekannt) console.error(`MCP-Werkzeug ${werkzeug.name} fehlgeschlagen:`, error);
    return { content: [{ type: "text", text: bekannt ? error.message : `Unerwarteter Fehler: ${error.message}` }], isError: true };
  }
}

async function bearbeite(nachricht, { liste, kontext }) {
  if (!nachricht || nachricht.jsonrpc !== "2.0" || typeof nachricht.method !== "string") {
    // Antworten des Clients auf Anfragen, die dieser Server nie stellt
    if (nachricht && nachricht.jsonrpc === "2.0" && ("result" in nachricht || "error" in nachricht)) return null;
    return fehler(nachricht?.id, -32600, "Ungültige Anfrage.");
  }
  if (!("id" in nachricht)) return null;
  const { id, method, params = {} } = nachricht;

  switch (method) {
    case "initialize":
      return antwort(id, {
        protocolVersion: PROTOKOLLE.includes(params.protocolVersion) ? params.protocolVersion : PROTOKOLLE[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "prozesspilot", title: "ProzessPilot", version: "0.1.0" },
        instructions: ANWEISUNGEN
      });
    case "ping":
      return antwort(id, {});
    case "tools/list":
      return antwort(id, { tools: liste.map(({ run, ...beschreibung }) => beschreibung) });
    case "tools/call": {
      const werkzeug = liste.find((w) => w.name === params.name);
      if (!werkzeug) return fehler(id, -32602, `Unbekanntes Werkzeug "${params.name}".`);
      return antwort(id, await rufeWerkzeug(werkzeug, params.arguments, kontext));
    }
    default:
      return fehler(id, -32601, `Unbekannte Methode "${method}".`);
  }
}

function tokenAus(req) {
  const kopf = req.get("x-api-token");
  if (kopf) return kopf.trim();
  const auth = req.get("authorization") || "";
  return /^bearer /i.test(auth) ? auth.slice(7).trim() : "";
}

async function mitZugang(req, res, next) {
  if (!config.mcpToken) return res.status(503).json(fehler(null, -32000, "Die MCP-Schnittstelle ist nicht eingerichtet (MCP_TOKEN fehlt)."));
  const token = tokenAus(req);
  if (!token || !gleich(token, config.mcpToken)) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return res.status(401).json(fehler(null, -32001, "Zugang verweigert: Token fehlt oder stimmt nicht."));
  }
  return next();
}

export function mcpRouter({ db, llm }) {
  const router = express.Router();
  const liste = werkzeuge({ db, llm });

  // Handbuch über einen signierten Link aus handbuch_link, ohne Anmeldung
  router.get("/handbuch/:id/:version", async (req, res) => {
    const { id } = req.params;
    const version = Number(req.params.version);
    const bis = Number(req.query.bis);
    const sig = String(req.query.sig || "");
    if (!config.mcpToken || !Number.isInteger(version) || !(bis > Date.now()) || !gleich(sig, signatur(id, version, bis))) {
      return res.status(403).type("text/plain; charset=utf-8").send("Der Link ist abgelaufen oder ungültig. Bitte in Claude einen neuen anfordern.");
    }
    const prozess = db.holeProzess(id);
    const stand = prozess && db.holeVersion(id, version);
    if (!stand) return res.status(404).type("text/plain; charset=utf-8").send("Prozess oder Version nicht gefunden.");
    try {
      const pdf = await erzeugeHandbuch(stand.bpmn_xml, { name: prozess.name, version });
      const datei = `${prozess.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "Handbuch"} V${version}.pdf`;
      res.setHeader("Content-Disposition", `inline; filename="handbuch.pdf"; filename*=UTF-8''${encodeURIComponent(datei)}`);
      return res.type("application/pdf").send(Buffer.from(pdf));
    } catch (error) {
      if (error instanceof HandbuchFehler) return res.status(400).type("text/plain; charset=utf-8").send(error.message);
      console.error("Handbuch über MCP fehlgeschlagen:", error);
      return res.status(500).type("text/plain; charset=utf-8").send("Unerwarteter Fehler beim Erstellen des Handbuchs.");
    }
  });

  router.post("/", mitZugang, async (req, res) => {
    const kontext = { basisUrl: `${req.protocol}://${req.get("host")}` };
    const stapel = Array.isArray(req.body);
    const nachrichten = stapel ? req.body : [req.body];
    if (nachrichten.length === 0) return res.status(400).json(fehler(null, -32600, "Leere Anfrage."));
    const antworten = [];
    for (const nachricht of nachrichten) {
      const ergebnis = await bearbeite(nachricht, { liste, kontext });
      if (ergebnis) antworten.push(ergebnis);
    }
    if (antworten.length === 0) return res.status(202).end();
    return res.json(stapel ? antworten : antworten[0]);
  });

  // Kein Ereignisstrom und keine Sitzungen
  router.all("/", (req, res) => res.status(405).set("Allow", "POST").json(fehler(null, -32000, "Nur POST.")));

  router.use((error, req, res, next) => {
    if (error?.type === "entity.parse.failed") return res.status(400).json(fehler(null, -32700, "Die Anfrage ist kein gültiges JSON."));
    return next(error);
  });

  return router;
}
