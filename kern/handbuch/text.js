// Handbuch: Texte am Schritt für die Ausgabe zerlegen (Absätze, Aufzählungen, Adressen).
// Gemeinsam für PDF (pdf.js) und ODT (odt.js), damit beide Formate denselben Inhalt zeigen.
import "../modellierung/wissen.js";

const PPWissen = globalThis.PPWissen;

const URL_MUSTER = /(https?:\/\/[^\s]+)/g;
const LISTENPUNKT = /^(\s*)[-–•*]\s+(.*)$/;

// Zeile in Stücke mit und ohne Adresse: [{ text, link }]
export function textteile(zeile) {
  return String(zeile).split(URL_MUSTER).filter(Boolean).map((teil) => ({ text: teil, link: /^https?:\/\//.test(teil) ? teil : "" }));
}

// Text in Absätze und Aufzählungen ("- Punkt", eingerückt "  - Unterpunkt"); leere Listenpunkte entfallen.
// Ergebnis: { art: "absatz", text } (Zeilen mit \n) oder { art: "liste", punkte: [{ ebene, text }] }, ebene ab 0.
export function textbloecke(text) {
  const bloecke = [];
  for (const block of String(text || "").split(/\n\s*\n/)) {
    let zeilen = [];
    let punkte = [];
    const fertigText = () => { if (zeilen.length) bloecke.push({ art: "absatz", text: zeilen.join("\n") }); zeilen = []; };
    const fertigListe = () => {
      const stufen = [...new Set(punkte.map((p) => p.einzug))].sort((a, b) => a - b);
      if (punkte.length) bloecke.push({ art: "liste", punkte: punkte.map((p) => ({ ebene: stufen.indexOf(p.einzug), text: p.text })) });
      punkte = [];
    };
    for (const zeile of block.split("\n")) {
      const treffer = zeile.match(LISTENPUNKT);
      if (treffer) {
        fertigText();
        if (treffer[2].trim()) punkte.push({ einzug: treffer[1].replace(/\t/g, "  ").length, text: treffer[2].trim() });
      } else if (zeile.trim() === "-") {
        continue;
      } else if (zeile.trim()) {
        fertigListe();
        zeilen.push(zeile.trim());
      }
    }
    fertigText();
    fertigListe();
  }
  return bloecke;
}

// Hinweis unter einem Schritt: auf ein fehlendes Unterdiagramm oder auf eine Lücke; sonst leer
export function hinweisZu(e) {
  if (e.hinweis) return e.hinweis;
  if (e.arbeitshilfe || !PPWissen.istLeer(e.wissen) || e.eintraege.length || e.art === "bahn") return "";
  return e.art === "teilprozess" ? "Keine Beschreibung hinterlegt." : "Noch keine Arbeitshilfe hinterlegt.";
}

export function datumHeute() {
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());
}
