// Prozessmodell im Lauf (Phase 13): was als erledigt, gegangen und aktuell gilt (public/lauf-stand.js). Alle Modelle und Läufe sind erfunden.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neuesModdle } from "../server/modell-lesen.js";
import "../public/lauf-stand.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// Kurzschrift: "A > B > C" je Zeile; Art aus dem Anfang der ID (S Start, E Ende, X exklusiv, P parallel, G ereignisbasiert, W Zwischenereignis, sonst Aufgabe).
// Der Fluss von A nach B heißt A_B. innen: { Teilprozess: Kurzschrift }, offen: aufgeklappte Teilprozesse
const TYPEN = { S: "startEvent", E: "endEvent", X: "exclusiveGateway", P: "parallelGateway", G: "eventBasedGateway", W: "intermediateCatchEvent" };

function inhalt(kurz, innen) {
  const ids = new Set();
  const fluesse = [];
  for (const zeile of kurz.trim().split("\n")) {
    const kette = zeile.split(">").map((x) => x.trim());
    kette.forEach((id, i) => {
      ids.add(id);
      if (i) fluesse.push([kette[i - 1], id]);
    });
  }
  const knoten = [...ids].map((id) => (innen[id]
    ? `<bpmn:subProcess id="${id}">${inhalt(innen[id], {})}</bpmn:subProcess>`
    : `<bpmn:${TYPEN[id[0]] || "task"} id="${id}" />`));
  return knoten.join("") + fluesse.map(([a, b]) => `<bpmn:sequenceFlow id="${a}_${b}" sourceRef="${a}" targetRef="${b}" />`).join("");
}

async function modell(kurz, { innen = {}, offen = [], angeheftet = {} } = {}) {
  const shapes = Object.keys(innen).map((id) => `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}" isExpanded="${offen.includes(id)}"><dc:Bounds x="0" y="0" width="100" height="80" /></bpmndi:BPMNShape>`).join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Modell" targetNamespace="test">
<bpmn:process id="Prozess">${Object.entries(angeheftet).reduce((x, [id, an]) => x.replace(`<bpmn:intermediateCatchEvent id="${id}" />`, `<bpmn:boundaryEvent id="${id}" attachedToRef="${an}" />`), inhalt(kurz, innen))}</bpmn:process>
<bpmndi:BPMNDiagram id="Dia"><bpmndi:BPMNPlane id="Ebene" bpmnElement="Prozess">${shapes}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
  return (await neuesModdle().fromXML(xml)).rootElement;
}

// Verlauf: ["art", "Element", daten?]; offene Wartepunkte: { Element: Frist oder null }
function lauf(verlauf, { stand, warten = {}, wartepunkte } = {}) {
  const offen = Object.entries(warten).map(([element_id, frist]) => ({ element_id, frist, status: "offen" }));
  return {
    stand: stand || (offen.length ? "wartet" : "laeuft"),
    wartepunkte: wartepunkte || offen,
    beendet: stand ? "2026-01-10T10:00:00.000Z" : undefined,
    verlauf: [{ nr: 1, art: "begonnen" }, ...verlauf.map(([art, element_id, daten], i) => ({ nr: i + 2, art, element_id, element: element_id && `Name ${element_id}`, daten }))]
  };
}

const bestimme = (m, l) => globalThis.PPLaufStand.bestimme(m, l);

function pruefe(ergebnis, { erledigt, pfeile, aktuell }) {
  const wie = (text) => text.split(" ").filter(Boolean).sort();
  assert.deepEqual([...ergebnis.erledigt].sort(), wie(erledigt), "erledigt");
  if (pfeile !== undefined) assert.deepEqual([...ergebnis.pfeile].sort(), wie(pfeile), "Pfeile");
  assert.deepEqual(ergebnis.aktuell, aktuell.split(" ").filter(Boolean), "aktuell");
}

const GERADE = "S > A > B > C > D > E";
const EXKLUSIV = "S > X1 > A > X2 > C > E\nX1 > B > X2";
const PARALLEL = "S > P1 > A > P2 > D > E\nP1 > B > P2\nP1 > X1 > C > X2 > P2\nX1 > X2";

test("Lücken: Was zwingend vor einer erledigten oder aktuellen Stelle liegt, ist erledigt, auch ohne Eintrag", async () => {
  const m = await modell(GERADE);
  pruefe(bestimme(m, lauf([["schritt_erledigt", "B"], ["wartet", "D"]], { warten: { D: "2026-02-01" } })), { erledigt: "S A B C", pfeile: "S_A A_B B_C C_D", aktuell: "D" });
  // Mittendrin übernommen, nichts Erledigtes im Verlauf
  pruefe(bestimme(m, lauf([["wartet", "C"]], { warten: { C: null } })), { erledigt: "S A B", pfeile: "S_A A_B B_C", aktuell: "C" });
});

test("Einträge: Zwischenstand, Notiz und Treffer erledigen nichts, Fortgesetzt nur am Gateway, entfallenes Warten nicht", async () => {
  const m = await modell("S > P1 > A > E1\nP1 > B > E2\nP1 > C > E3\nP1 > D > E4\nP1 > F > E5\nP1 > X1 > E6\nP1 > W1 > E7\nP1 > W2 > E8\nP1 > K > E9");
  const l = lauf([["zwischenstand", "A"], ["notiz", "B"], ["treffer", "C"], ["fortgesetzt", "D"], ["warten_beendet", "F", { ergebnis: "entfallen" }],
    ["fortgesetzt", "X1"], ["warten_beendet", "W1", { ergebnis: "eingetroffen" }], ["warten_beendet", "W2", { ergebnis: "fristablauf" }], ["wartet", "K"]], { warten: { K: "2026-02-01" } });
  pruefe(bestimme(m, l), { erledigt: "S P1 X1 W1 W2", aktuell: "K" });
});

test("Exklusive Zusammenführung: nur was auf allen Wegen liegt, eine unbekannte Alternative bleibt ungefärbt", async () => {
  const m = await modell(EXKLUSIV);
  pruefe(bestimme(m, lauf([["schritt_erledigt", "C"], ["wartet", "E"]], { warten: { E: null } })), { erledigt: "S X1 X2 C", pfeile: "S_X1 X2_C C_E", aktuell: "E" });
  // Weg bekannt: genau dieser wird gefärbt
  pruefe(bestimme(m, lauf([["entscheidung", "X1"], ["schritt_erledigt", "A"], ["wartet", "C"]], { warten: { C: null } })), { erledigt: "S X1 A X2", pfeile: "S_X1 X1_A A_X2 X2_C", aktuell: "C" });
  // Auch zwischen dem belegten Schritt und der Zusammenführung, solange keine Schleife zurückführt
  const lang = "S > X1 > A > B > X3 > C > X2 > D\nX3 > X2\nX1 > F > X2";
  pruefe(bestimme(await modell(lang), lauf([["schritt_erledigt", "A"], ["wartet", "D"]], { warten: { D: null } })), { erledigt: "S X1 A B X3 X2", pfeile: "S_X1 X1_A A_B B_X3 X2_D", aktuell: "D" });
  // Zwei belegte Alternativen (unsauber geführt): kein Fehler, es bleibt beim Belegten
  pruefe(bestimme(m, lauf([["schritt_erledigt", "A"], ["schritt_erledigt", "B"], ["wartet", "C"]], { warten: { C: null } })), { erledigt: "S X1 A B X2", aktuell: "C" });
  // Dasselbe mit Schritten dahinter: Welcher Weg genommen wurde, steht nicht fest, unabhängig von der Reihenfolge im Verlauf
  const beide = await modell("S > X1 > A > A2 > X2 > C\nX1 > B > B2 > X2");
  for (const [erst, dann] of [["A", "B"], ["B", "A"]]) {
    pruefe(bestimme(beide, lauf([["schritt_erledigt", erst], ["schritt_erledigt", dann], ["wartet", "C"]], { warten: { C: null } })), { erledigt: "S X1 A B X2", pfeile: "S_X1 X1_A X1_B X2_C", aktuell: "C" });
  }
  // Direkter Weg an einem Schritt vorbei: weder Schritt noch Pfeile stehen fest
  const vorbei = await modell("S > X1 > A > X2 > C\nX1 > X2");
  pruefe(bestimme(vorbei, lauf([["wartet", "C"]], { warten: { C: null } })), { erledigt: "S X1 X2", pfeile: "S_X1 X2_C", aktuell: "C" });
});

test("Parallele Zusammenführung: alle Zweige liegen davor, darin nur das Sichere", async () => {
  const m = await modell(PARALLEL);
  pruefe(bestimme(m, lauf([["wartet", "D"]], { warten: { D: null } })), { erledigt: "S P1 A B X1 X2 P2", pfeile: "S_P1 P1_A P1_B P1_X1 A_P2 B_P2 X2_P2 P2_D", aktuell: "D" });
  pruefe(bestimme(m, lauf([["fortgesetzt", "P2"], ["wartet", "D"]], { warten: { D: null } })), { erledigt: "S P1 A B X1 X2 P2", aktuell: "D" });
});

test("Parallele Zweige, die exklusiv zusammenlaufen (unsauber): Wo der Lauf noch steht, wird dahinter nichts blau", async () => {
  const m = await modell("S > P1 > A > T > U > X2 > C\nP1 > B > X2");
  pruefe(bestimme(m, lauf([["schritt_erledigt", "A"], ["wartet", "T"], ["wartet", "C"]], { warten: { T: "2026-02-01", C: "2026-03-01" } })), { erledigt: "S P1 A X2", pfeile: "S_P1 P1_A A_T X2_C", aktuell: "T C" });
});

test("Angeheftetes Ereignis: Der normale Ausgang der Aufgabe bleibt ungefärbt, beim Warten läuft sie noch", async () => {
  const m = await modell("S > A > X2 > C\nW1 > H > X2", { angeheftet: { W1: "A" } });
  pruefe(bestimme(m, lauf([["warten_beendet", "W1", { ergebnis: "eingetroffen" }], ["wartet", "C"]], { warten: { C: null } })), { erledigt: "S A W1 H X2", pfeile: "S_A W1_H H_X2 X2_C", aktuell: "C" });
  pruefe(bestimme(m, lauf([["wartet", "W1"]], { warten: { W1: null } })), { erledigt: "S", pfeile: "S_A", aktuell: "W1" });
});

test("Zwischenstand am parallelen Gateway: Es ist nicht erledigt, wartende Zweige bleiben offen", async () => {
  const m = await modell(PARALLEL);
  const l = lauf([["schritt_erledigt", "A"], ["zwischenstand", "P2"]], { warten: { B: "2026-02-01", C: "2026-03-01" } });
  pruefe(bestimme(m, l), { erledigt: "S P1 A X1", pfeile: "S_P1 P1_A P1_B P1_X1 X1_C", aktuell: "B C" });
  // Ohne offenen Wartepunkt ist das Gateway die erreichte Stelle; welche Zweige fertig sind, sagt nur der Verlauf
  pruefe(bestimme(m, lauf([["schritt_erledigt", "A"], ["zwischenstand", "P2"]])), { erledigt: "S P1 A", pfeile: "S_P1 P1_A A_P2", aktuell: "P2" });
});

test("Schleifen: stören das Zwingende nicht, der Rückweg ist nur blau, wenn er belegt ist", async () => {
  const m = await modell("S > X1 > A > B > X2 > C > E\nX2 > R > X1");
  pruefe(bestimme(m, lauf([["wartet", "C"]], { warten: { C: null } })), { erledigt: "S X1 A B X2", pfeile: "S_X1 X1_A A_B B_X2 X2_C", aktuell: "C" });
  // In der Schleife belegt ein Schritt nicht, wie die Zusammenführung davor erreicht wurde
  const kreis = await modell("S > X1 > A > W1 > X2 > X3 > D\nX1 > B > X2\nX3 > X1");
  pruefe(bestimme(kreis, lauf([["schritt_erledigt", "A"], ["wartet", "D"]], { warten: { D: null } })), { erledigt: "S X1 A X2 X3", pfeile: "S_X1 X1_A X2_X3 X3_D", aktuell: "D" });
  // Zweite Runde: A ist wieder dran, aktuell geht vor erledigt
  const l = lauf([["schritt_erledigt", "A"], ["schritt_erledigt", "B"], ["entscheidung", "X2"], ["schritt_erledigt", "R"], ["wartet", "A"]], { warten: { A: null } });
  pruefe(bestimme(m, l), { erledigt: "S X1 B X2 R", pfeile: "S_X1 X1_A A_B B_X2 X2_R R_X1", aktuell: "A" });
  // Rückweg in ein paralleles Gateway (unsauber modelliert): Was dahinter liegt, wird nicht zu "davor"
  const und = await modell("S > P1 > A > X2 > C > E\nP1 > B > E2\nX2 > R > P1");
  pruefe(bestimme(und, lauf([["wartet", "A"]], { warten: { A: null } })), { erledigt: "S P1", pfeile: "S_P1 P1_A", aktuell: "A" });
  // Schleife um eine parallele Verzweigung
  const aussen = await modell("S > X1 > P1 > A > P2 > X2 > C\nP1 > B > P2\nX2 > X1");
  pruefe(bestimme(aussen, lauf([["wartet", "C"]], { warten: { C: null } })), { erledigt: "S X1 P1 A B P2 X2", pfeile: "S_X1 X1_P1 P1_A P1_B A_P2 B_P2 P2_X2 X2_C", aktuell: "C" });
});

test("Mehrere Wartepunkte: alle offenen, nächste Frist zuerst, ohne Frist hinten; auch wenn dort schon etwas erledigt ist", async () => {
  const m = await modell(PARALLEL);
  const l = lauf([["schritt_erledigt", "B"], ["wartet", "B"], ["schritt_erledigt", "X1"]], { warten: { A: null, C: "2026-03-01", B: "2026-02-01" } });
  pruefe(bestimme(m, l), { erledigt: "S P1 X1", aktuell: "B C A" });
});

test("Läuft: aktuell ist die zuletzt erreichte Stelle, eine Notiz verschiebt sie nicht", async () => {
  const m = await modell(GERADE);
  pruefe(bestimme(m, lauf([["schritt_erledigt", "A"], ["fortgesetzt", "B"], ["notiz", "D"]])), { erledigt: "S A", pfeile: "S_A A_B", aktuell: "B" });
  pruefe(bestimme(m, lauf([["schritt_erledigt", "A"]])), { erledigt: "S", aktuell: "A" });
  // Ein Aufruf, der erst später endet, holt den Lauf nicht zurück
  pruefe(bestimme(m, lauf([["aufruf_gestartet", "A"], ["schritt_erledigt", "A"], ["schritt_erledigt", "B"], ["aufruf_beendet", "A"]])), { erledigt: "S A", aktuell: "B" });
  pruefe(bestimme(m, lauf([])), { erledigt: "", pfeile: "", aktuell: "" });
});

test("Abgeschlossen: keine aktuelle Stelle, das Endereignis ist erledigt", async () => {
  const m = await modell(EXKLUSIV);
  const r = bestimme(m, lauf([["schritt_erledigt", "B"], ["abgeschlossen", "E"]], { stand: "abgeschlossen" }));
  pruefe(r, { erledigt: "S X1 B X2 C E", pfeile: "S_X1 X1_B B_X2 X2_C C_E", aktuell: "" });
  assert.equal(r.zuletzt, "E");
});

test("Abgebrochen: die Stelle des Abbruchs, mit offenen Wartepunkten deren Stellen", async () => {
  const m = await modell(PARALLEL);
  pruefe(bestimme(m, lauf([["schritt_erledigt", "A"], ["abgebrochen", null]], { stand: "abgebrochen" })), { erledigt: "S P1", aktuell: "A" });
  const ende = "2026-01-10T10:00:00.000Z";
  const l = lauf([["warten_beendet", "A", { ergebnis: "entfallen" }], ["warten_beendet", "B", { ergebnis: "entfallen" }], ["warten_beendet", "C", { ergebnis: "entfallen" }], ["abgebrochen", null]], {
    stand: "abgebrochen",
    wartepunkte: [
      { element_id: "A", frist: null, status: "geschlossen", ergebnis: "entfallen", geschlossen: "2026-01-05T10:00:00.000Z" },
      { element_id: "B", frist: "2026-03-01", status: "geschlossen", ergebnis: "entfallen", geschlossen: ende },
      { element_id: "C", frist: "2026-02-01", status: "geschlossen", ergebnis: "entfallen", geschlossen: ende }
    ]
  });
  pruefe(bestimme(m, l), { erledigt: "S P1 X1", aktuell: "C B" });
});

test("Fehlendes Element: kein Fehler, der Rest gilt, der Name wird genannt", async () => {
  const m = await modell(GERADE);
  const r = bestimme(m, lauf([["schritt_erledigt", "Alt"], ["schritt_erledigt", "B"], ["wartet", "Weg"]], { warten: { Weg: "2026-02-01", D: "2026-03-01" } }));
  pruefe(r, { erledigt: "S A B C", aktuell: "D" });
  assert.deepEqual(r.fehlt, [{ name: "Name Alt", aktuell: false }, { name: "Name Weg", aktuell: true }]);
});

test("Teilprozess: zugeklappt steht er für seinen Inhalt, aufgeklappt zählt der Inhalt selbst", async () => {
  const kurz = "S > A > T > B";
  const innen = { T: "S2 > I > J" };
  const l = lauf([["schritt_erledigt", "I"], ["wartet", "J"]], { warten: { J: null } });
  pruefe(bestimme(await modell(kurz, { innen }), l), { erledigt: "S A", pfeile: "S_A A_T", aktuell: "T" });
  pruefe(bestimme(await modell(kurz, { innen, offen: ["T"] }), l), { erledigt: "S A S2 I", pfeile: "S_A A_T S2_I I_J", aktuell: "J" });
});

test("Große Modelle in ungünstiger Reihenfolge bleiben schnell", async () => {
  const zeilen = [];
  for (let i = 0; i < 100; i += 1) zeilen.unshift(`X${i} > A${i} > B${i} > X${i + 1}`, ...(i % 5 ? [] : [`B${i} > X${i}`]));
  const m = await modell(zeilen.join("\n"));
  const beginn = performance.now();
  assert.ok(bestimme(m, lauf([["wartet", "A99"]], { warten: { A99: null } })).erledigt.includes("A0"));
  assert.ok(performance.now() - beginn < 2000);
});

test("Oberfläche: Der Betrachter steht vor dem Editor, gleiche Version, und bleibt aus dem Kundenportal heraus", () => {
  const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
  const reihe = ["vendor/bpmn-js/bpmn-viewer.production.min.js", "lauf-modell.js", "/kern/modellierung/vendor/bpmn-js/bpmn-modeler.production.min.js", "/kern/modellierung/editor.js"].map((d) => html.indexOf(`<script src="${d}">`));
  assert.ok(reihe.every((p) => p > 0), "alle eingebunden");
  assert.deepEqual([...reihe].sort((a, b) => a - b), reihe);
  const version = (datei) => /v(\d+\.\d+\.\d+)/.exec(fs.readFileSync(path.join(ROOT, datei), "utf8").slice(0, 200))[1];
  assert.equal(version("public/vendor/bpmn-js/bpmn-viewer.production.min.js"), version("kern/modellierung/vendor/bpmn-js/bpmn-modeler.production.min.js"));
  assert.ok(!fs.existsSync(path.join(ROOT, "kern", "modellierung", "vendor", "bpmn-js", "bpmn-viewer.production.min.js")));
});
