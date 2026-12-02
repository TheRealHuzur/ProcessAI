// ProzessPilot · Baustein Modellierung: Arbeitsfläche (Editor mit Seitenfeld), ohne KI, Datenbank und Anmeldung.
// Braucht vorher: vendor/bpmn-js/bpmn-modeler.production.min.js, wissen.js, editor.js (alle in kern/modellierung/).
// Speichern und Laden macht die App drumherum; die Arbeitsfläche liefert XML und SVG und meldet Änderungen.
//
//   const af = PPArbeitsflaeche.erstelle({
//     flaeche,            Element für den Editor
//     seitenfeld,         Element für das Seitenfeld (wird hier gefüllt)
//     prozessInhalt,      optional: Element mit den Angaben zum Prozess (Name, Beschreibung, Ordner der App);
//                         erscheint im Seitenfeld, solange kein Element gewählt ist
//     modusLeiste,        optional: Element für die Knöpfe Easy, Basis, Vollständig; steht es mit der Fläche
//                         in einem .pp-af-rahmen, erscheint es links oben über der Palette
//     entwurfSchluessel,  optional: Schlüssel im Browser-Speicher für die laufende Sicherung
//     entwurfKontext,     optional: () => Objekt, das mit der Sicherung abgelegt wird (z. B. { prozessId })
//     beiAenderung,       optional: (dirty) => …
//     meldung             optional: (text, art) => …   art "fehler" oder "ok"
//   });
//   await af.neu(); await af.laden(xml); await af.xml(); await af.svg();
//   af.gespeichert(); af.istGeaendert(); af.entwurfLesen(); af.entwurfVerwerfen();
//   af.exportBpmn(name); af.exportSvg(name); af.modus(); await af.wechsleModus(modus);
(function (global) {
  "use strict";

  const LEER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_1" targetNamespace="https://prozesspilot.wissen-und-werkzeug.de/schema">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1"><dc:Bounds x="180" y="180" width="36" height="36" /></bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

  const TYP_NAMEN = {
    "bpmn:StartEvent": "Startereignis",
    "bpmn:IntermediateCatchEvent": "Zwischenereignis",
    "bpmn:IntermediateThrowEvent": "Zwischenereignis (sendend)",
    "bpmn:EndEvent": "Endereignis",
    "bpmn:Task": "Aufgabe",
    "bpmn:UserTask": "Aufgabe (Benutzer)",
    "bpmn:ManualTask": "Aufgabe (manuell)",
    "bpmn:ServiceTask": "Aufgabe (Service)",
    "bpmn:SubProcess": "Teilprozess",
    "bpmn:CallActivity": "Aufruf-Teilprozess",
    "bpmn:ExclusiveGateway": "Exklusives Gateway (XOR)",
    "bpmn:ParallelGateway": "Paralleles Gateway (AND)",
    "bpmn:InclusiveGateway": "Inklusives Gateway (OR)",
    "bpmn:EventBasedGateway": "Ereignisbasiertes Gateway",
    "bpmn:DataObjectReference": "Datenobjekt",
    "bpmn:DataStoreReference": "Datenspeicher",
    "bpmn:Participant": "Pool",
    "bpmn:Lane": "Schwimmbahn",
    "bpmn:SequenceFlow": "Sequenzfluss",
    "bpmn:MessageFlow": "Nachrichtenfluss",
    "bpmn:TextAnnotation": "Anmerkung",
    "bpmn:Group": "Gruppe"
  };

  const BUCH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"></path><path d="M5 17a3 3 0 0 1 3-3h9"></path></svg>';

  function debounce(fn, ms) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function knoten(tag, attribute = {}, ...kinder) {
    const k = document.createElement(tag);
    for (const [name, wert] of Object.entries(attribute)) {
      if (wert === undefined || wert === null || wert === false) continue;
      if (name === "text") k.textContent = wert;
      else if (name.startsWith("on")) k.addEventListener(name.slice(2), wert);
      else k.setAttribute(name, wert === true ? "" : wert);
    }
    for (const kind of kinder.flat()) if (kind !== null && kind !== undefined) k.append(kind);
    return k;
  }

  // Dateiname aus dem Prozessnamen, ohne Umlaute und Sonderzeichen
  function dateiname(name, endung) {
    const basis = String(name || "").trim().toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return `${basis || "prozess"}.${endung}`;
  }

  function herunterladen(inhalt, typ, name) {
    const url = URL.createObjectURL(inhalt instanceof Blob ? inhalt : new Blob([inhalt], { type: typ }));
    const a = knoten("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function speicher() {
    try {
      return global.localStorage;
    } catch {
      return null;
    }
  }

  function erstelle(optionen) {
    const {
      flaeche, seitenfeld, prozessInhalt = null, modusLeiste = null,
      entwurfSchluessel = null, entwurfKontext = () => ({}),
      beiAenderung = () => {}, meldung = () => {}
    } = optionen;
    const { PPEditor, PPWissen } = global;
    if (!PPEditor || !PPWissen) throw new Error("editor.js und wissen.js fehlen.");

    const zustand = { modeler: null, modus: "basis", dirty: false, ausgewaehlt: null, wechselt: false };

    // ---------- Seitenfeld ----------
    const typ = knoten("span", { class: "pp-af-typ" });
    const schliessen = knoten("button", { type: "button", class: "pp-af-schliessen", "aria-label": "Auswahl aufheben", onclick: () => auswahlAufheben() });
    schliessen.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>';
    const name = knoten("input", { class: "pp-field", id: "pp-af-name", type: "text", autocomplete: "off" });
    const arbeitshilfe = knoten("textarea", {
      class: "pp-field pp-af-textarea", id: "pp-af-arbeitshilfe", rows: "6",
      placeholder: "Was ist in diesem Schritt zu tun? Steht im BPMN-Beschreibungsfeld und reist beim Export mit."
    });
    const wissenBereich = knoten("div", { class: "pp-af-wissen" });
    const wissenFelder = {};
    for (const f of PPWissen.FELDER) {
      const feld = knoten("textarea", {
        class: "pp-field pp-af-textarea", id: `pp-af-wissen-${f.key}`, rows: "2",
        placeholder: f.key === "ansprechpersonen" ? "Eine Rolle je Zeile, kein Name" : "Eine Angabe je Zeile"
      });
      wissenFelder[f.key] = feld;
      wissenBereich.append(knoten("label", { class: "pp-label", for: feld.id, text: f.titel }), feld);
    }
    const elementBereich = knoten("section", { class: "pp-af-element", "aria-label": "Ausgewähltes Element", hidden: true },
      knoten("div", { class: "pp-af-kopf" }, typ, schliessen),
      knoten("label", { class: "pp-label", for: name.id, text: "Name" }), name,
      knoten("label", { class: "pp-label", for: arbeitshilfe.id, text: "Arbeitshilfe" }), arbeitshilfe,
      wissenBereich);
    const prozessBereich = knoten("section", { class: "pp-af-prozess", "aria-label": "Prozess" });
    if (prozessInhalt) prozessBereich.append(prozessInhalt);
    prozessBereich.append(knoten("p", { class: "pp-af-hinweis", text: "Klicken Sie auf einen Schritt, um Name, Arbeitshilfe und weitere Angaben zu pflegen." }));
    seitenfeld.classList.add("pp-af-seitenfeld");
    seitenfeld.replaceChildren(prozessBereich, elementBereich);

    function istBearbeitbar(element) {
      if (!element || element.labelTarget) return false;
      const t = element.businessObject && element.businessObject.$type;
      return Boolean(t) && t !== "bpmn:Process" && t !== "bpmn:Collaboration";
    }

    // Weitere Angaben (Dokumente, Ansprechpersonen, Rechtsgrundlagen) nur an Aktivitäten
    function istAktivitaet(element) {
      const bo = element && element.businessObject;
      return Boolean(bo && bo.$instanceOf && bo.$instanceOf("bpmn:Activity"));
    }

    function zeigeElement(element) {
      if (!istBearbeitbar(element)) {
        zustand.ausgewaehlt = null;
        elementBereich.hidden = true;
        prozessBereich.hidden = false;
        return;
      }
      zustand.ausgewaehlt = element;
      fuelle(element, false);
      prozessBereich.hidden = true;
      elementBereich.hidden = false;
    }

    function fuelle(element, nurUnfokussierte) {
      const bo = element.businessObject;
      const frei = (feld) => !(nurUnfokussierte && document.activeElement === feld);
      typ.textContent = TYP_NAMEN[bo.$type] || bo.$type.replace("bpmn:", "");
      if (frei(name)) name.value = bo.name || "";
      if (frei(arbeitshilfe)) arbeitshilfe.value = (bo.documentation || []).map((d) => d.text || "").join("\n\n");
      wissenBereich.hidden = !istAktivitaet(element);
      if (!wissenBereich.hidden) {
        const wissen = PPWissen.lesen(bo);
        for (const f of PPWissen.FELDER) if (frei(wissenFelder[f.key])) wissenFelder[f.key].value = wissen[f.key].join("\n");
      }
    }

    function auswahlAufheben() {
      if (zustand.modeler) zustand.modeler.get("selection").select(null);
      zeigeElement(null);
    }

    name.addEventListener("input", debounce(() => {
      const element = zustand.ausgewaehlt;
      if (!element || (element.businessObject.name || "") === name.value) return;
      zustand.modeler.get("modeling").updateLabel(element, name.value);
    }, 350));

    arbeitshilfe.addEventListener("input", debounce(() => {
      const element = zustand.ausgewaehlt;
      if (!element) return;
      const text = arbeitshilfe.value;
      const alt = (element.businessObject.documentation || []).map((d) => d.text || "").join("\n\n");
      if (alt === text) return;
      const documentation = text.trim() ? [zustand.modeler.get("moddle").create("bpmn:Documentation", { text })] : [];
      zustand.modeler.get("modeling").updateProperties(element, { documentation });
    }, 450));

    const uebernehmeWissen = debounce(() => {
      const element = zustand.ausgewaehlt;
      if (!element || !istAktivitaet(element)) return;
      const bo = element.businessObject;
      const neu = Object.fromEntries(PPWissen.FELDER.map((f) => [f.key, PPWissen.zeilen(wissenFelder[f.key].value)]));
      if (JSON.stringify(neu) === JSON.stringify(PPWissen.lesen(bo))) return;
      const extensionElements = PPWissen.alsExtensionElements(zustand.modeler.get("moddle"), bo, neu);
      zustand.modeler.get("modeling").updateProperties(element, { extensionElements });
    }, 450);
    for (const feld of Object.values(wissenFelder)) feld.addEventListener("input", uebernehmeWissen);

    // ---------- Buch-Symbol an Aktivitäten mit Arbeitshilfe oder weiteren Angaben ----------
    function hatWissen(bo) {
      const text = (bo.documentation || []).some((d) => (d.text || "").trim());
      return text || !PPWissen.istLeer(PPWissen.lesen(bo));
    }

    const aktualisiereBuecher = debounce(() => {
      if (!zustand.modeler) return;
      const overlays = zustand.modeler.get("overlays");
      overlays.remove({ type: "pp-wissen" });
      for (const element of zustand.modeler.get("elementRegistry").getAll()) {
        // Ohne parent: Ebene eines aufgeklappten Teilprozesses, dort kein Symbol
        if (!element.parent || element.labelTarget || !istAktivitaet(element) || !hatWissen(element.businessObject)) continue;
        const marker = knoten("button", { type: "button", class: "pp-wissen-marker", title: "Arbeitshilfe ansehen", "aria-label": "Arbeitshilfe ansehen" });
        marker.innerHTML = BUCH_SVG;
        marker.addEventListener("click", (event) => {
          event.stopPropagation();
          zustand.modeler.get("selection").select(element);
          arbeitshilfe.focus();
        });
        overlays.add(element, "pp-wissen", { position: { bottom: 20, right: 22 }, html: marker });
      }
    }, 150);

    // ---------- Änderungen und Sicherung im Browser ----------
    let sicherung = null;

    function setzeDirty(wert) {
      zustand.dirty = wert;
      if (wert) entwurfPlanen();
      else entwurfVerwerfen();
      beiAenderung(wert);
    }

    function entwurfPlanen() {
      if (!entwurfSchluessel) return;
      clearTimeout(sicherung);
      sicherung = setTimeout(async () => {
        if (!zustand.dirty) return;
        try {
          speicher()?.setItem(entwurfSchluessel, JSON.stringify({ ...entwurfKontext(), xml: await xml(), zeit: new Date().toISOString() }));
        } catch {
          /* nächster Versuch bei der nächsten Änderung */
        }
      }, 1500);
    }

    function entwurfVerwerfen() {
      clearTimeout(sicherung);
      if (entwurfSchluessel) {
        try {
          speicher()?.removeItem(entwurfSchluessel);
        } catch {
          /* Browser-Speicher nicht verfügbar */
        }
      }
    }

    function entwurfLesen() {
      if (!entwurfSchluessel) return null;
      try {
        const e = JSON.parse(speicher()?.getItem(entwurfSchluessel) || "null");
        return e && e.xml ? e : null;
      } catch {
        return null;
      }
    }

    // ---------- Editor ----------
    async function baueModeler(modus, inhalt) {
      if (zustand.modeler) zustand.modeler.destroy();
      flaeche.replaceChildren();
      zustand.modeler = PPEditor.createModeler(flaeche, modus);
      zustand.modus = modus;
      const bus = zustand.modeler.get("eventBus");
      bus.on("commandStack.changed", () => {
        setzeDirty(true);
        aktualisiereBuecher();
      });
      bus.on("import.done", aktualisiereBuecher);
      bus.on("selection.changed", ({ newSelection }) => zeigeElement(newSelection.length === 1 ? newSelection[0] : null));
      bus.on("element.changed", ({ element }) => {
        if (zustand.ausgewaehlt && element.id === zustand.ausgewaehlt.id) fuelle(element, true);
      });
      aktualisiereModusKnoepfe();
      await importiere(inhalt);
    }

    async function importiere(inhalt) {
      zeigeElement(null);
      const ergebnis = await zustand.modeler.importXML(inhalt);
      const canvas = zustand.modeler.get("canvas");
      canvas.zoom("fit-viewport", "auto");
      // Platz für die Palette links lassen, oben zusätzlich für den Umschalter der Modi
      const vb = canvas.viewbox();
      const rand = 150 / vb.scale;
      const oben = (modusLeiste ? 60 : 20) / vb.scale;
      canvas.viewbox({ x: vb.x - rand, y: vb.y - oben, width: vb.width + rand, height: vb.height + oben + 20 / vb.scale });
      if (ergebnis.warnings && ergebnis.warnings.length) console.warn("Import-Warnungen", ergebnis.warnings);
      return ergebnis;
    }

    async function xml() {
      const { xml: text } = await zustand.modeler.saveXML({ format: true });
      return text;
    }

    async function svg() {
      const { svg: text } = await zustand.modeler.saveSVG();
      return text;
    }

    // ---------- Modi ----------
    const modusKnoepfe = [];
    if (modusLeiste) {
      modusLeiste.classList.add("pp-af-modi");
      modusLeiste.setAttribute("role", "group");
      modusLeiste.setAttribute("aria-label", "Umfang der Palette");
      for (const modus of PPEditor.MODES) {
        const b = knoten("button", { type: "button", class: "pp-af-modus", "data-modus": modus, text: PPEditor.MODE_LABELS[modus], onclick: () => wechsleModus(modus) });
        modusKnoepfe.push(b);
        modusLeiste.append(b);
      }
    }

    function aktualisiereModusKnoepfe() {
      for (const b of modusKnoepfe) {
        b.setAttribute("aria-pressed", String(b.dataset.modus === zustand.modus));
        b.disabled = zustand.wechselt;
      }
    }

    async function wechsleModus(modus) {
      if (modus === zustand.modus || zustand.wechselt || !zustand.modeler) return;
      zustand.wechselt = true;
      aktualisiereModusKnoepfe();
      try {
        const inhalt = await xml();
        const warDirty = zustand.dirty;
        await baueModeler(modus, inhalt);
        zustand.dirty = warDirty;
        beiAenderung(warDirty);
      } catch (error) {
        console.error(error);
        meldung("Der Umfang der Palette konnte nicht gewechselt werden.", "fehler");
      } finally {
        zustand.wechselt = false;
        aktualisiereModusKnoepfe();
      }
    }

    // ---------- Öffentliche Schnittstelle ----------
    async function laden(inhalt) {
      if (zustand.modeler) await importiere(inhalt);
      else await baueModeler(zustand.modus, inhalt);
      zustand.dirty = false;
      clearTimeout(sicherung);
      beiAenderung(false);
    }

    return {
      neu: () => laden(LEER_XML),
      laden,
      xml,
      svg,
      gespeichert: () => setzeDirty(false),
      istGeaendert: () => zustand.dirty,
      // Änderungen außerhalb des Diagramms (z. B. Name oder Beschreibung des Prozesses) als ungespeichert melden
      markiereGeaendert: () => setzeDirty(true),
      entwurfLesen,
      entwurfVerwerfen,
      modus: () => zustand.modus,
      wechsleModus,
      auswahlAufheben,
      async exportBpmn(prozessName) {
        herunterladen(await xml(), "application/xml;charset=utf-8", dateiname(prozessName, "bpmn"));
      },
      async exportSvg(prozessName) {
        herunterladen(await svg(), "image/svg+xml;charset=utf-8", dateiname(prozessName, "svg"));
      },
      herunterladen,
      dateiname
    };
  }

  global.PPArbeitsflaeche = { erstelle, LEER_XML, TYP_NAMEN, dateiname };
})(typeof window !== "undefined" ? window : globalThis);
