// Handbuch, Stufe 2 als bearbeitbare Datei: Gliederung als ODT (OpenDocument Text), öffnet in LibreOffice und Word.
// Gleicher Inhalt wie das PDF, aber mit echten Formatvorlagen: Die Kapitelnummern zählt das Textprogramm, so
// verschieben sie sich beim Ergänzen mit. Das Inhaltsverzeichnis ist ein echtes Verzeichnis mit anklickbaren Einträgen;
// Seitenzahlen kennt erst das Textprogramm, sie kommen beim Aktualisieren des Verzeichnisses dazu.
// Eine ODT-Datei ist ein ZIP mit XML-Dateien, dafür reicht node:zlib. Ohne Datenbank, Anmeldung oder KI.
import zlib from "node:zlib";
import "../modellierung/wissen.js";
import { einzeilig } from "./lesen.js";
import { datumHeute, hinweisZu, textbloecke, textteile } from "./text.js";

const PPWissen = globalThis.PPWissen;

export const ODT_TYP = "application/vnd.oasis.opendocument.text";

const FARBE = { akzent: "#0a7d94", text: "#0f1c2e", grau: "#4e6680" };
const EBENEN = 10;
const VERZEICHNIS_EBENEN = 3;

const NAMENSRAEUME = [
  ["office", "urn:oasis:names:tc:opendocument:xmlns:office:1.0"],
  ["style", "urn:oasis:names:tc:opendocument:xmlns:style:1.0"],
  ["text", "urn:oasis:names:tc:opendocument:xmlns:text:1.0"],
  ["fo", "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"],
  ["svg", "urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"],
  ["meta", "urn:oasis:names:tc:opendocument:xmlns:meta:1.0"],
  ["xlink", "http://www.w3.org/1999/xlink"],
  ["dc", "http://purl.org/dc/elements/1.1/"]
].map(([praefix, uri]) => `xmlns:${praefix}="${uri}"`).join(" ");
const KOPF = '<?xml version="1.0" encoding="UTF-8"?>\n';

/* ---------- XML ---------- */

// Zeichen, die in XML 1.0 nicht vorkommen dürfen (Steuerzeichen, halbe Ersatzpaare), entfallen
function xml(text) {
  return String(text ?? "")
    .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Link mit Zeichenvorlage, auch für besuchte Links (sonst färben Textprogramme ihn blau)
const verweis = (vorlage, ziel, inhalt) => `<text:a xlink:type="simple" xlink:href="${xml(ziel)}" text:style-name="${vorlage}" text:visited-style-name="${vorlage}">${inhalt}</text:a>`;

// Fließtext: Adressen anklickbar, Zeilenwechsel bleiben erhalten
function fliesstext(text) {
  return textteile(text).map((t) => {
    const inhalt = xml(t.text).replace(/\r?\n/g, "<text:line-break/>");
    return t.link ? verweis("Internet_20_link", t.link, inhalt) : inhalt;
  }).join("");
}

const absatz = (vorlage, inhalt) => `<text:p text:style-name="${vorlage}">${inhalt}</text:p>`;

function liste(punkte) {
  const oeffnen = (ebene) => (ebene === 0 ? '<text:list text:style-name="Aufzaehlung">' : "<text:list>");
  let aus = "";
  let tiefe = -1; // Ebene der offenen Liste; auf jeder offenen Ebene ist ein Listenpunkt offen
  for (const p of punkte) {
    const ebene = Math.min(p.ebene, EBENEN - 1);
    if (ebene > tiefe) {
      while (tiefe < ebene) aus += `${oeffnen(++tiefe)}<text:list-item>`;
    } else {
      while (tiefe > ebene) { aus += "</text:list-item></text:list>"; tiefe -= 1; }
      aus += "</text:list-item><text:list-item>";
    }
    aus += absatz("Listenpunkt", fliesstext(p.text));
  }
  while (tiefe >= 0) { aus += "</text:list-item></text:list>"; tiefe -= 1; }
  return aus;
}

const bloecke = (text) => textbloecke(text).map((b) => (b.art === "liste" ? liste(b.punkte) : absatz("Text_20_body", fliesstext(b.text)))).join("");

/* ---------- Inhalt ---------- */

function inhaltXml(handbuch, { titel, org }) {
  const verzeichnis = [];
  const ueberschrift = (nummer, text, ebene) => {
    const stufe = Math.min(ebene, EBENEN);
    const marke = `kapitel-${nummer.replace(/\./g, "-")}`;
    if (ebene <= VERZEICHNIS_EBENEN) verzeichnis.push({ nummer, text, ebene, marke });
    return `<text:h text:style-name="Heading_20_${stufe}" text:outline-level="${stufe}"><text:bookmark text:name="${marke}"/>${xml(text)}</text:h>`;
  };

  const eintrag = (e, nummer, ebene) => {
    let aus = ueberschrift(nummer, e.name || "Ohne Namen", ebene);
    if (e.art === "teilprozess") aus += absatz("Kennzeichen", "Teilprozess");
    if (e.art === "bahn") aus += absatz("Kennzeichen", "Schwimmbahn");
    if (e.arbeitshilfe) aus += bloecke(e.arbeitshilfe);
    for (const f of PPWissen.FELDER) {
      const werte = e.wissen[f.key] || [];
      if (werte.length) aus += absatz("Angabe", xml(f.titel)) + liste(werte.map((text) => ({ ebene: 0, text })));
    }
    const hinweis = hinweisZu(e);
    if (hinweis) aus += absatz("Hinweis", xml(hinweis));
    return aus + e.eintraege.map((kind, i) => eintrag(kind, `${nummer}.${i + 1}`, ebene + 1)).join("");
  };

  const kapitel = handbuch.kapitel.map((k, i) =>
    ueberschrift(String(i + 1), k.titel, 1) + k.eintraege.map((e, j) => eintrag(e, `${i + 1}.${j + 1}`, 2)).join("")).join("");

  const deckblatt = absatz("Deckblatt_20_Art", "Handbuch")
    + (org ? absatz("Deckblatt_20_Organisation", xml(org)) : "")
    + absatz("Deckblatt_20_Titel", xml(titel))
    + absatz("Deckblatt_20_Linie", "")
    + (handbuch.einfuehrung ? bloecke(handbuch.einfuehrung) : "");

  const vorlagen = Array.from({ length: VERZEICHNIS_EBENEN }, (_, i) => i + 1).map((n) =>
    `<text:table-of-content-entry-template text:outline-level="${n}" text:style-name="Contents_20_${n}">`
    + '<text:index-entry-link-start text:style-name="Index_20_Link"/><text:index-entry-chapter/><text:index-entry-span>  </text:index-entry-span><text:index-entry-text/>'
    + '<text:index-entry-tab-stop style:type="right" style:leader-char="."/><text:index-entry-page-number/><text:index-entry-link-end/>'
    + "</text:table-of-content-entry-template>").join("");
  const inhalt = '<text:table-of-content text:style-name="Verzeichnisbereich" text:name="Inhaltsverzeichnis">'
    + `<text:table-of-content-source text:outline-level="${VERZEICHNIS_EBENEN}">`
    + `<text:index-title-template text:style-name="Contents_20_Heading">Inhalt</text:index-title-template>${vorlagen}</text:table-of-content-source>`
    + `<text:index-body><text:index-title text:style-name="Verzeichnisbereich" text:name="Inhaltsverzeichnis_Titel">${absatz("Contents_20_Heading", "Inhalt")}</text:index-title>`
    + verzeichnis.map((v) => absatz(`Contents_20_${v.ebene}`, verweis("Index_20_Link", `#${v.marke}`, `${xml(v.nummer)}<text:s text:c="2"/>${xml(v.text)}`))).join("")
    + "</text:index-body></text:table-of-content>";

  return `${KOPF}<office:document-content ${NAMENSRAEUME} office:version="1.2"><office:automatic-styles>`
    + '<style:style style:name="Verzeichnisbereich" style:family="section"><style:section-properties style:editable="true"/></style:style>'
    + `</office:automatic-styles><office:body><office:text>${deckblatt}${inhalt}${kapitel}</office:text></office:body></office:document-content>`;
}

/* ---------- Formatvorlagen, Seiten, Fußzeilen ---------- */

function vorlage(name, { anzeige = "", basis = "Standard", folge = "", ebene = 0, seite = "", klasse = "", absatzAttr = "", tabs = "", textAttr = "" }) {
  const absatzTeil = absatzAttr || tabs ? `<style:paragraph-properties ${absatzAttr}>${tabs}</style:paragraph-properties>` : "";
  return `<style:style style:name="${name}" style:display-name="${anzeige || name.replace(/_20_/g, " ")}" style:family="paragraph"`
    + `${basis ? ` style:parent-style-name="${basis}"` : ""}${folge ? ` style:next-style-name="${folge}"` : ""}${klasse ? ` style:class="${klasse}"` : ""}`
    + `${ebene ? ` style:default-outline-level="${ebene}"` : ""}${seite ? ` style:master-page-name="${seite}"` : ""}>`
    + `${absatzTeil}${textAttr ? `<style:text-properties ${textAttr}/>` : ""}</style:style>`;
}

const fett = 'fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"';
const groesse = (pt) => `fo:font-size="${pt}pt" style:font-size-asian="${pt}pt" style:font-size-complex="${pt}pt"`;
const farbe = (wert) => `fo:color="${wert}"`;
const abstand = (oben, unten) => `fo:margin-top="${oben}pt" fo:margin-bottom="${unten}pt"`;

function ueberschriftVorlagen() {
  return Array.from({ length: EBENEN }, (_, i) => i + 1).map((n) => vorlage(`Heading_20_${n}`, {
    folge: "Text_20_body", ebene: n, klasse: "text",
    absatzAttr: `fo:keep-with-next="always" ${n === 1 ? `${abstand(0, 14)} fo:break-before="page"` : n === 2 ? abstand(16, 4) : abstand(12, 3)}`,
    textAttr: `${fett} ${n === 1 ? `${groesse(18)} ${farbe(FARBE.akzent)}` : groesse(n === 2 ? 13 : 11.5)}`
  })).join("");
}

// Nummer der Überschriften: 1, 1.1, 1.1.1 ...
function gliederungsNummern() {
  return `<text:outline-style style:name="Outline">${Array.from({ length: EBENEN }, (_, i) => i + 1).map((n) =>
    `<text:outline-level-style text:level="${n}" style:num-format="1"${n > 1 ? ` text:display-levels="${n}"` : ""}>`
    + '<style:list-level-properties text:list-level-position-and-space-mode="label-alignment">'
    + '<style:list-level-label-alignment text:label-followed-by="space"/></style:list-level-properties></text:outline-level-style>').join("")}</text:outline-style>`;
}

function aufzaehlung() {
  return `<text:list-style style:name="Aufzaehlung" style:display-name="Aufzählung">${Array.from({ length: EBENEN }, (_, i) => i + 1).map((n) =>
    `<text:list-level-style-bullet text:level="${n}" text:bullet-char="${n % 2 ? "•" : "–"}">`
    + '<style:list-level-properties text:list-level-position-and-space-mode="label-alignment">'
    + `<style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${n * 14}pt" fo:text-indent="-14pt" fo:margin-left="${n * 14}pt"/>`
    + "</style:list-level-properties></text:list-level-style-bullet>").join("")}</text:list-style>`;
}

function stilXml({ titel, stand, version, erstelltMit, fusshinweis }) {
  const rechts = '<style:tab-stops><style:tab-stop style:position="467pt" style:type="right" style:leader-style="dotted" style:leader-text="."/></style:tab-stops>';
  const rechtsOhnePunkte = '<style:tab-stops><style:tab-stop style:position="467pt" style:type="right"/></style:tab-stops>';
  const seite = (name) => `<style:page-layout style:name="${name}"><style:page-layout-properties fo:page-width="595.3pt" fo:page-height="841.9pt" style:print-orientation="portrait"`
    + ' fo:margin-top="60pt" fo:margin-bottom="28pt" fo:margin-left="64pt" fo:margin-right="64pt"/>'
    + '<style:footer-style><style:header-footer-properties fo:min-height="36pt" fo:margin-top="12pt"/></style:footer-style></style:page-layout>';
  const deckFuss = [`Stand: ${stand}`, ...(version ? [`Version ${version}`] : []), ...(erstelltMit ? [erstelltMit] : [])];

  return `${KOPF}<office:document-styles ${NAMENSRAEUME} office:version="1.2">`
    + '<office:font-face-decls><style:font-face style:name="Arial" svg:font-family="Arial, &apos;Liberation Sans&apos;, Helvetica" style:font-family-generic="swiss"/></office:font-face-decls>'
    + "<office:styles>"
    + '<style:default-style style:family="paragraph"><style:paragraph-properties style:tab-stop-distance="35pt"/>'
    + `<style:text-properties style:font-name="Arial" style:font-name-asian="Arial" style:font-name-complex="Arial" ${groesse(10.5)} ${farbe(FARBE.text)} fo:language="de" fo:country="DE"/></style:default-style>`
    + vorlage("Standard", { basis: "", klasse: "text", absatzAttr: 'fo:line-height="125%"' })
    + vorlage("Text_20_body", { klasse: "text", absatzAttr: abstand(3, 4) })
    + ueberschriftVorlagen()
    + vorlage("Listenpunkt", { absatzAttr: abstand(0, 2) })
    + vorlage("Kennzeichen", { folge: "Text_20_body", absatzAttr: `${abstand(0, 4)} fo:keep-with-next="always"`, textAttr: `${groesse(8.5)} ${fett} ${farbe(FARBE.akzent)}` })
    + vorlage("Angabe", { folge: "Listenpunkt", absatzAttr: `${abstand(6, 2)} fo:keep-with-next="always"`, textAttr: `${groesse(9)} ${fett} ${farbe(FARBE.grau)}` })
    + vorlage("Hinweis", { folge: "Text_20_body", absatzAttr: abstand(0, 6), textAttr: `fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic" ${farbe(FARBE.grau)}` })
    + vorlage("Deckblatt_20_Art", { seite: "Deckblatt", absatzAttr: abstand(150, 8), textAttr: `${groesse(13)} ${fett} ${farbe(FARBE.akzent)} fo:letter-spacing="1pt"` })
    + vorlage("Deckblatt_20_Organisation", { absatzAttr: abstand(0, 6), textAttr: `${groesse(12)} ${farbe(FARBE.grau)}` })
    + vorlage("Deckblatt_20_Titel", { absatzAttr: `${abstand(0, 0)} fo:line-height="110%"`, textAttr: `${groesse(28)} ${fett}` })
    + vorlage("Deckblatt_20_Linie", { folge: "Text_20_body", absatzAttr: `${abstand(0, 18)} fo:margin-right="347pt" fo:border-bottom="3pt solid ${FARBE.akzent}"` })
    + vorlage("Contents_20_Heading", { folge: "Text_20_body", klasse: "index", seite: "Standard", absatzAttr: abstand(0, 14), textAttr: `${groesse(18)} ${fett} ${farbe(FARBE.akzent)}` })
    + vorlage("Contents_20_1", { klasse: "index", absatzAttr: abstand(6, 0), tabs: rechts, textAttr: fett })
    + vorlage("Contents_20_2", { klasse: "index", absatzAttr: `${abstand(1, 0)} fo:margin-left="14pt"`, tabs: rechts, textAttr: groesse(10) })
    + vorlage("Contents_20_3", { klasse: "index", absatzAttr: `${abstand(1, 0)} fo:margin-left="28pt"`, tabs: rechts, textAttr: groesse(10) })
    + vorlage("Footer", { klasse: "extra", tabs: rechtsOhnePunkte, textAttr: `${groesse(8)} ${farbe(FARBE.grau)}` })
    + vorlage("Deckblatt_20_Fusszeile", { anzeige: "Deckblatt Fußzeile", basis: "Footer", textAttr: groesse(10) })
    + `<style:style style:name="Internet_20_link" style:display-name="Internet link" style:family="text"><style:text-properties ${farbe(FARBE.akzent)}/></style:style>`
    + `<style:style style:name="Index_20_Link" style:display-name="Index Link" style:family="text"><style:text-properties ${farbe(FARBE.text)} style:text-underline-style="none"/></style:style>`
    + gliederungsNummern()
    + aufzaehlung()
    + "</office:styles>"
    + `<office:automatic-styles>${seite("SeiteDeckblatt")}${seite("SeiteStandard")}</office:automatic-styles>`
    + "<office:master-styles>"
    + '<style:master-page style:name="Standard" style:page-layout-name="SeiteStandard"><style:footer>'
    + absatz("Footer", xml(titel))
    + absatz("Footer", `${xml(fusshinweis)}<text:tab/>Seite <text:page-number text:select-page="current">2</text:page-number> von <text:page-count>2</text:page-count>`)
    + "</style:footer></style:master-page>"
    + `<style:master-page style:name="Deckblatt" style:page-layout-name="SeiteDeckblatt" style:next-style-name="Standard"><style:footer>${deckFuss.map((z) => absatz("Deckblatt_20_Fusszeile", xml(z))).join("")}</style:footer></style:master-page>`
    + "</office:master-styles></office:document-styles>";
}

function metaXml(titel) {
  const jetzt = new Date().toISOString().slice(0, 19);
  return `${KOPF}<office:document-meta ${NAMENSRAEUME} office:version="1.2"><office:meta><meta:generator>ProzessPilot</meta:generator>`
    + `<dc:title>${xml(`Handbuch ${titel}`)}</dc:title><meta:creation-date>${jetzt}</meta:creation-date><dc:date>${jetzt}</dc:date><dc:language>de-DE</dc:language>`
    + "</office:meta></office:document-meta>";
}

const MANIFEST = `${KOPF}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">`
  + `<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="${ODT_TYP}"/>`
  + ["content.xml", "styles.xml", "meta.xml"].map((d) => `<manifest:file-entry manifest:full-path="${d}" manifest:media-type="text/xml"/>`).join("")
  + "</manifest:manifest>";

/* ---------- ZIP ---------- */

// Kleiner ZIP-Schreiber: { name, inhalt, roh }; roh = unkomprimiert (ODT verlangt das für mimetype an erster Stelle)
function zip(dateien) {
  const lokal = [];
  const verzeichnis = [];
  let position = 0;
  // Echte Zeit statt 1.1.1980 0:00: diesen Wert behandelt Java als Sonderfall
  const jetzt = new Date();
  const zeit = (jetzt.getHours() << 11) | (jetzt.getMinutes() << 5) | (jetzt.getSeconds() >> 1);
  const datum = ((jetzt.getFullYear() - 1980) << 9) | ((jetzt.getMonth() + 1) << 5) | jetzt.getDate();
  for (const { name, inhalt, roh } of dateien) {
    const daten = Buffer.from(inhalt, "utf8");
    const gepackt = roh ? daten : zlib.deflateRawSync(daten);
    const dateiname = Buffer.from(name, "utf8");
    // Gemeinsamer Teil beider Köpfe: Version, Schalter, Verfahren, Zeit, Datum, Prüfsumme, Größen, Namenslänge, Zusatzlänge
    const kopf = Buffer.alloc(26);
    kopf.writeUInt16LE(20, 0);
    kopf.writeUInt16LE(roh ? 0 : 8, 4);
    kopf.writeUInt16LE(zeit, 6);
    kopf.writeUInt16LE(datum, 8);
    kopf.writeUInt32LE(zlib.crc32(daten), 10);
    kopf.writeUInt32LE(gepackt.length, 14);
    kopf.writeUInt32LE(daten.length, 18);
    kopf.writeUInt16LE(dateiname.length, 22);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(position, 10);
    verzeichnis.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), kopf, rest, dateiname);
    const teile = [Buffer.from([0x50, 0x4b, 3, 4]), kopf, dateiname, gepackt];
    lokal.push(...teile);
    position += teile.reduce((s, t) => s + t.length, 0);
  }
  const zentral = Buffer.concat(verzeichnis);
  const ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0);
  ende.writeUInt16LE(dateien.length, 8);
  ende.writeUInt16LE(dateien.length, 10);
  ende.writeUInt32LE(zentral.length, 12);
  ende.writeUInt32LE(position, 16);
  return Buffer.concat([...lokal, zentral, ende]);
}

// ODT aus einer gelesenen Gliederung (leseHandbuch); gleiche Optionen wie handbuchDokument in pdf.js
export function odtAusGliederung(handbuch, {
  name = "",
  version = null,
  stand = datumHeute(),
  organisation = "",
  erstelltMit = "Erstellt mit ProzessPilot",
  fusshinweis = ""
} = {}) {
  const angaben = { titel: einzeilig(name) || handbuch.titel || "Prozess", org: einzeilig(organisation), version, stand, erstelltMit, fusshinweis };
  return zip([
    { name: "mimetype", inhalt: ODT_TYP, roh: true },
    { name: "content.xml", inhalt: inhaltXml(handbuch, angaben) },
    { name: "styles.xml", inhalt: stilXml(angaben) },
    { name: "meta.xml", inhalt: metaXml(angaben.titel) },
    { name: "META-INF/manifest.xml", inhalt: MANIFEST }
  ]);
}
