// Versionen eines Prozesses: Herkunft ableiten und ältere Stände wiederherstellen (Oberfläche und MCP).

export const QUELLEN = { oberflaeche: "Oberfläche", ki: "KI-Modell", mcp: "Claude über MCP" };

// Die Herkunft steht in keiner eigenen Spalte, sie folgt aus der Notiz: Die Oberfläche schreibt nur diese festen
// Formen (oder keine Notiz), jede andere Notiz kommt über MCP. Neue Notizen der Oberfläche hier ergänzen.
const NOTIZ_ANWEISUNG = /^Geändert per Anweisung: /;
const NOTIZ_OBERFLAECHE = [/^Vorschlag von .* übernommen \(/s, /^Version \d+ wiederhergestellt$/];

export function quelleDerVersion({ notiz = "", ki_modell: kiModell = "" }) {
  if (NOTIZ_OBERFLAECHE.some((form) => form.test(notiz))) return QUELLEN.oberflaeche;
  if (notiz && !NOTIZ_ANWEISUNG.test(notiz)) return QUELLEN.mcp;
  return kiModell ? QUELLEN.ki : QUELLEN.oberflaeche;
}

// Für die Versionsliste, neueste zuerst
export function versionsListe(prozess) {
  return prozess.versionen.map((v) => ({ version: v.version, erstellt: v.erstellt, notiz: v.notiz, quelle: quelleDerVersion(v) }));
}

// Speichert den Stand einer älteren Version als neue, neueste Version; null, wenn es Prozess oder Version nicht gibt
export function stelleVersionWiederHer(db, prozessId, version, { zusatz = "" } = {}) {
  const prozess = db.holeProzess(prozessId);
  const stand = prozess && db.holeVersion(prozess.id, version);
  if (!stand) return null;
  return db.speichereVersion({
    prozessId: prozess.id,
    name: prozess.name,
    bpmnXml: stand.bpmn_xml,
    quelltext: stand.quelltext,
    kiModell: stand.ki_modell,
    kiJson: stand.ki_json,
    pruefungJson: stand.pruefung_json,
    notiz: `Version ${version} wiederhergestellt${zusatz}`
  });
}
