// ProzessPilot: Oberfläche
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const el = {
    canvas: $("canvas"),
    leerHinweis: $("leer-hinweis"),
    prozessname: $("prozessname"),
    quelltext: $("quelltext"),
    zaehler: $("quelltext-zaehler"),
    modell: $("modell"),
    erzeugen: $("btn-erzeugen"),
    fortschritt: $("fortschritt"),
    mikro: $("btn-mikro"),
    mikroText: $("mikro-text"),
    mikroStatus: $("mikro-status"),
    ergebnis: $("ergebnis"),
    zusammenfassung: $("ergebnis-zusammenfassung"),
    listeFehler: $("liste-fehler"),
    listeHinweise: $("liste-hinweise"),
    blockUnklar: $("block-unklarheiten"),
    listeUnklar: $("liste-unklarheiten"),
    blockNicht: $("block-nicht-modelliert"),
    listeNicht: $("liste-nicht-modelliert"),
    modeToggle: $("mode-toggle"),
    editorStatus: $("editor-status"),
    panelElement: $("panel-element"),
    elementTyp: $("element-typ"),
    elementName: $("element-name"),
    elementBeschreibung: $("element-beschreibung"),
    elementWissen: $("element-wissen"),
    elementId: $("element-id"),
    appMain: $("app-main"),
    registerSeite: $("register-seite"),
    registerWurzel: $("register"),
    leitstandSeite: $("leitstand-seite"),
    leitstandWurzel: $("leitstand"),
    registerBereichName: $("register-bereich-name"),
    btnRegister: $("btn-register"),
    prozessKurz: $("prozess-kurz"),
    kurzZaehler: $("kurz-zaehler"),
    prozessOrdner: $("prozess-ordner"),
    blockProzessBereich: $("block-prozess-bereich"),
    prozessBereich: $("prozess-bereich"),
    prozessLoeschen: $("btn-prozess-loeschen"),
    dialogLogin: $("dialog-login"),
    formLogin: $("form-login"),
    loginPasswort: $("login-passwort"),
    loginFehler: $("login-fehler"),
    fileInput: $("file-input"),
    toasts: $("toast-container"),
    befehl: $("befehl"),
    befehlAusfuehren: $("btn-befehl"),
    befehlMikro: $("btn-befehl-mikro"),
    befehlFortschritt: $("befehl-fortschritt"),
    befehlBezug: $("befehl-bezug"),
    befehlBezugText: $("befehl-bezug-text"),
    bezugWeg: $("btn-bezug-weg"),
    panelErfassen: $("panel-erfassen"),
    panelAendern: $("panel-aendern"),
    panelZu: $("btn-panel-zu"),
    panelAuf: $("btn-panel-auf"),
    panelAufKopf: $("panel-auf"),
    panelAufName: $("panel-auf-name"),
    rueckgaengig: $("btn-rueckgaengig"),
    blockAenderungen: $("block-aenderungen"),
    listeAenderungen: $("liste-aenderungen"),
    elementKommentare: $("element-kommentare"),
    kommentarListe: $("kommentar-liste"),
    kommentarHinweis: $("kommentar-hinweis"),
    kommentarForm: $("kommentar-form"),
    kommentarText: $("kommentar-text"),
    dialogVorschlaege: $("dialog-vorschlaege"),
    vorschlagListe: $("vorschlag-liste"),
    vorschlaegeZahl: $("vorschlaege-zahl"),
    arbeitsbereich: $("arbeitsbereich"),
    btnVersion: $("btn-version"),
    versionHinweis: $("version-hinweis"),
    versionHinweisText: $("version-hinweis-text"),
    versionWiederherstellen: $("btn-version-wiederherstellen"),
    dialogVersionen: $("dialog-versionen"),
    versionenListe: $("versionen-liste"),
    dialogFrage: $("dialog-frage")
  };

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
    "bpmn:SubProcess": "Teilprozess",
    "bpmn:ExclusiveGateway": "Exklusives Gateway (XOR)",
    "bpmn:ParallelGateway": "Paralleles Gateway (AND)",
    "bpmn:EventBasedGateway": "Ereignisbasiertes Gateway",
    "bpmn:DataObjectReference": "Datenobjekt",
    "bpmn:DataStoreReference": "Datenspeicher",
    "bpmn:Participant": "Pool",
    "bpmn:Lane": "Schwimmbahn",
    "bpmn:SequenceFlow": "Sequenzfluss",
    "bpmn:MessageFlow": "Nachrichtenfluss"
  };

  const state = {
    modeler: null,
    mode: "basis",
    prozessId: null,
    // Gespeicherte Version, auf der der Stand im Editor beruht (null: neuer Prozess oder unbekannt)
    version: null,
    // Neueste Version auf dem Server: { version, erstellt, notiz, quelle }
    neueste: null,
    speichert: false,
    letzteErzeugung: null,
    dirty: false,
    markierungen: [],
    ausgewaehlt: null,
    wechselt: false,
    kiLaeuft: false,
    // Offene Fragen der KI zum aktuellen Modell; gehen bei jeder Änderung wieder an die KI
    fragen: { unklarheiten: [], nichtModelliert: [] },
    letztesErgebnis: null,
    // Stände vor KI-Änderungen für "Rückgängig"
    verlauf: [],
    // Anweisungen seit dem letzten Speichern, landen in der Notiz der Version
    befehle: [],
    bezugFrage: null,
    sprachZiel: "quelltext",
    befehlNachStopp: false,
    erzeugenNachStopp: false,
    // Gewählte Spracherkennung (Server oder Browser), gesetzt in richteSpracheEin
    sprache: null,
    // Kommentare und Vorschläge des gespeicherten Prozesses (kommentareFuer: dessen id)
    kommentare: [],
    kommentareFuer: null,
    // Arbeitsbereiche; bereich ist der aktive, er begrenzt Prozessregister und Vorschläge
    bereiche: [],
    bereich: null,
    // Arbeitsbereich des offenen gespeicherten Prozesses (kann vom aktiven abweichen); null bei neuem Prozess
    prozessBereich: null,
    // Prozessregister (Baustein kern/modellierung/register.js) und für welchen Bereich es gebaut ist
    register: null,
    // Leitstand (public/leitstand.js), wird beim ersten Aufruf gebaut
    leitstand: null,
    registerFuer: null,
    ansicht: "editor",
    // Felder aus der Sicherung im Browser, bis der Prozess dazu geladen ist
    entwurfFelder: null,
    // Die Ordnerauswahl passt zum offenen Prozess (false, solange sie lädt); nur dann kommt sie in die Sicherung
    ordnerGueltig: false
  };

  // Aufruf aus dem Chat (?prozess=…&element=…) oder Rückweg nach der Anmeldung (?weiter=chat)
  const adresse = new URLSearchParams(window.location.search);

  const MAX_VERLAUF = 10;

  // ---------- Hilfen ----------

  function toast(text, type = "info") {
    const t = document.createElement("div");
    t.className = "toast";
    t.dataset.type = type;
    t.textContent = text;
    el.toasts.appendChild(t);
    setTimeout(() => {
      t.classList.add("is-leaving");
      setTimeout(() => t.remove(), 220);
    }, type === "error" ? 8000 : 4500);
  }

  async function api(pfad, { method = "GET", body } = {}) {
    const res = await fetch(pfad, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin"
    });
    let daten = null;
    try {
      daten = await res.json();
    } catch {
      daten = null;
    }
    if (res.status === 401 && pfad !== "/api/anmelden") {
      zeigeLogin();
    }
    if (!res.ok) {
      const fehler = new Error((daten && daten.fehler) || `Fehler ${res.status}`);
      fehler.status = res.status;
      fehler.daten = daten;
      throw fehler;
    }
    return daten;
  }

  function speicherLesen(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function speicherSchreiben(key, wert) {
    try {
      window.localStorage.setItem(key, wert);
    } catch {
      /* Browser-Speicher nicht verfügbar */
    }
  }

  function speicherLoeschen(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* Browser-Speicher nicht verfügbar */
    }
  }

  // Rückfrage mit eigenen Knöpfen; der erste ist die Vorauswahl. Esc liefert beiAbbruch.
  function frage({ titel, text, knoepfe, beiAbbruch }) {
    return new Promise((resolve) => {
      const dialog = el.dialogFrage;
      $("frage-titel").textContent = titel;
      $("frage-text").textContent = text;
      $("frage-knoepfe").replaceChildren(...knoepfe.map(({ wert, text: beschriftung }, i) =>
        knopf(beschriftung, `btn ${i === 0 ? "btn-primary" : "btn-secondary"}`, () => dialog.close(wert))));
      dialog.returnValue = "";
      dialog.addEventListener("close", () => resolve(dialog.returnValue || beiAbbruch), { once: true });
      dialog.showModal();
      $("frage-knoepfe").firstChild.focus();
    });
  }

  function download(inhalt, typ, dateiname) {
    const blob = new Blob([inhalt], { type: typ });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = dateiname;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function dateiname(endung) {
    const basis = (el.prozessname.value.trim() || "prozess").toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return `${basis || "prozess"}.${endung}`;
  }

  function debounce(fn, ms) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function setDirty(wert) {
    state.dirty = wert;
    el.editorStatus.textContent = wert ? "Ungespeicherte Änderungen" : (state.prozessId ? "Gespeichert" : "");
    zeigePanelName();
    zeigeVersion();
    if (wert) modellEntwurfPlanen();
    else modellEntwurfVerwerfen();
  }

  // Ungespeichertes Modell laufend im Browser sichern, damit nach Absturz oder Neuladen nichts verloren geht.
  // Jeder Entwurf gehört zu einem Prozess ("neu" ohne gespeicherten Prozess) und merkt sich seine Basisversion.
  let modellSicherung = null;

  function modellEntwurfKey(prozessId) {
    return `pp.modellEntwurf.${prozessId || "neu"}`;
  }

  // Angaben links zum Prozess; der Ordner nur, wenn die Auswahl zum offenen Prozess passt
  function angabenFelder() {
    return {
      name: el.prozessname.value,
      text: el.quelltext.value,
      kurz: el.prozessKurz.value,
      ...(state.ordnerGueltig ? { ordnerId: el.prozessOrdner.value || null } : {})
    };
  }

  function modellEntwurfPlanen() {
    clearTimeout(modellSicherung);
    modellSicherung = setTimeout(async () => {
      if (!state.dirty || !el.leerHinweis.hidden || !state.modeler) return;
      const prozessId = state.prozessId;
      try {
        const xml = await aktuellesXml();
        // Inzwischen gespeichert oder ein anderer Prozess offen
        if (!state.dirty || prozessId !== state.prozessId) return;
        speicherSchreiben(modellEntwurfKey(prozessId), JSON.stringify({ xml, basisVersion: state.version, felder: angabenFelder(), zeit: new Date().toISOString() }));
      } catch {
        /* nächster Versuch bei der nächsten Änderung */
      }
    }, 1500);
  }

  function modellEntwurfVerwerfen(prozessId = state.prozessId) {
    clearTimeout(modellSicherung);
    speicherLoeschen(modellEntwurfKey(prozessId));
  }

  function modellEntwurfLesen(prozessId) {
    try {
      const entwurf = JSON.parse(speicherLesen(modellEntwurfKey(prozessId)) || "null");
      return entwurf && entwurf.xml ? entwurf : null;
    } catch {
      return null;
    }
  }

  // Früher gab es nur einen Entwurf für alles, ohne Basisversion. Er zieht einmalig zu seinem Prozess um;
  // weil die Basis unbekannt ist, fragt das Öffnen dann nach.
  function uebernimmAltenEntwurf() {
    const alt = speicherLesen("pp.modellEntwurf");
    if (!alt) return;
    try {
      const { xml, prozessId, zeit } = JSON.parse(alt);
      if (xml && !modellEntwurfLesen(prozessId)) {
        const felder = JSON.parse(speicherLesen("pp.entwurf") || "null") || {};
        speicherSchreiben(modellEntwurfKey(prozessId), JSON.stringify({ xml, basisVersion: null, felder, zeit }));
        if (!modellEntwurfLesen(prozessId)) return;
      }
    } catch {
      /* nicht lesbar */
    }
    speicherLoeschen("pp.modellEntwurf");
  }

  // Zeitbasierte Fortschrittsanzeige für KI-Aufrufe; gibt eine Funktion zum Beenden zurück
  function starteFortschritt(feld, meldungen) {
    const beginn = Date.now();
    feld.hidden = false;
    feld.textContent = meldungen[0];
    const timer = setInterval(() => {
      const s = Math.round((Date.now() - beginn) / 1000);
      feld.textContent = `${meldungen[Math.min(Math.floor(s / 12), meldungen.length - 1)]} (${s} s)`;
    }, 500);
    return () => {
      clearInterval(timer);
      feld.hidden = true;
    };
  }

  function kiSperren(an) {
    state.kiLaeuft = an;
    el.erzeugen.disabled = an;
    el.befehlAusfuehren.disabled = an;
  }

  // ---------- Editor ----------

  function bindeModelerEvents(modeler) {
    const eventBus = modeler.get("eventBus");
    eventBus.on("commandStack.changed", () => {
      setDirty(true);
      verbergeLeerHinweis();
      aktualisiereWissenMarker();
    });
    eventBus.on("import.done", () => {
      aktualisiereWissenMarker();
      aktualisiereKommentarMarker();
    });
    eventBus.on("selection.changed", ({ newSelection }) => {
      zeigeElementPanel(newSelection.length === 1 ? newSelection[0] : null);
    });
    eventBus.on("element.changed", ({ element }) => {
      if (state.ausgewaehlt && element.id === state.ausgewaehlt.id) {
        fuellePanel(element, { nurWennNichtFokussiert: true });
      }
    });
  }

  async function erstelleModeler(mode, xml) {
    if (state.modeler) state.modeler.destroy();
    el.canvas.innerHTML = "";
    state.modeler = window.PPEditor.createModeler(el.canvas, mode);
    state.mode = mode;
    bindeModelerEvents(state.modeler);
    aktualisiereModeButtons();
    await importiere(xml);
  }

  async function importiere(xml) {
    zeigeElementPanel(null);
    const result = await state.modeler.importXML(xml);
    state.markierungen = [];
    const canvas = state.modeler.get("canvas");
    canvas.zoom("fit-viewport", "auto");
    // Platz für die Palette links lassen
    const vb = canvas.viewbox();
    const rand = 170 / vb.scale;
    canvas.viewbox({ x: vb.x - rand, y: vb.y - 20 / vb.scale, width: vb.width + rand, height: vb.height + 40 / vb.scale });
    if (result.warnings && result.warnings.length) {
      console.warn("Import-Warnungen", result.warnings);
    }
    return result;
  }

  async function aktuellesXml() {
    const { xml } = await state.modeler.saveXML({ format: true });
    return xml;
  }

  function aktualisiereModeButtons() {
    el.modeToggle.querySelectorAll("button").forEach((b) => {
      const aktiv = b.dataset.mode === state.mode;
      b.classList.toggle("is-active", aktiv);
      b.classList.toggle("btn-secondary", !aktiv);
      b.setAttribute("aria-pressed", String(aktiv));
      b.disabled = state.wechselt;
    });
  }

  function baueModeButtons() {
    for (const mode of window.PPEditor.MODES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-secondary";
      b.dataset.mode = mode;
      b.textContent = window.PPEditor.MODE_LABELS[mode];
      b.addEventListener("click", () => wechsleModus(mode));
      el.modeToggle.appendChild(b);
    }
  }

  async function wechsleModus(mode) {
    if (mode === state.mode || state.wechselt) return;
    state.wechselt = true;
    aktualisiereModeButtons();
    try {
      const xml = await aktuellesXml();
      const warDirty = state.dirty;
      await erstelleModeler(mode, xml);
      setDirty(warDirty);
    } catch (error) {
      console.error(error);
      toast("Modus konnte nicht gewechselt werden.", "error");
    } finally {
      state.wechselt = false;
      aktualisiereModeButtons();
    }
  }

  function verbergeLeerHinweis() {
    el.leerHinweis.hidden = true;
  }

  function setzeMarkierungen(fehler, hinweise, aenderung) {
    const canvas = state.modeler.get("canvas");
    const registry = state.modeler.get("elementRegistry");
    for (const { id, klasse } of state.markierungen) {
      if (registry.get(id)) canvas.removeMarker(id, klasse);
    }
    state.markierungen = [];
    const setze = (liste, klasse) => {
      for (const befund of liste) {
        if (befund.element && registry.get(befund.element)) {
          canvas.addMarker(befund.element, klasse);
          state.markierungen.push({ id: befund.element, klasse });
        }
      }
    };
    if (aenderung) {
      setze(aenderung.neu.map((id) => ({ element: id })), "pp-neu");
      setze(aenderung.geaendert.map((id) => ({ element: id })), "pp-geaendert");
    }
    setze(hinweise, "pp-hinweis");
    setze(fehler, "pp-fehler");
  }

  function springeZu(elementId) {
    const registry = state.modeler.get("elementRegistry");
    const element = registry.get(elementId);
    if (!element) return;
    state.modeler.get("selection").select(element);
    try {
      state.modeler.get("canvas").scrollToElement(element);
    } catch {
      /* ältere Version ohne scrollToElement */
    }
  }

  // ---------- Element-Panel (Name und Beschreibung) ----------

  function istBearbeitbar(element) {
    if (!element || element.labelTarget) return false;
    const typ = element.businessObject && element.businessObject.$type;
    return Boolean(typ) && typ !== "bpmn:Process" && typ !== "bpmn:Collaboration";
  }

  function zeigeElementPanel(element) {
    if (!istBearbeitbar(element)) {
      state.ausgewaehlt = null;
      el.panelElement.hidden = true;
      aktualisiereBezug();
      return;
    }
    state.ausgewaehlt = element;
    fuellePanel(element, {});
    zeigeKommentare(element);
    el.panelElement.hidden = false;
    aktualisiereBezug();
  }

  // Weitere Angaben (Dokumente, Ansprechpersonen, Rechtsgrundlagen) nur an Aktivitäten
  function istAktivitaet(element) {
    const bo = element && element.businessObject;
    return Boolean(bo && bo.$instanceOf && bo.$instanceOf("bpmn:Activity"));
  }

  function baueWissenFelder() {
    el.wissenFelder = {};
    for (const f of window.PPWissen.FELDER) {
      const label = document.createElement("label");
      label.className = "field-label";
      label.htmlFor = `element-wissen-${f.key}`;
      label.textContent = f.titel;
      const feld = document.createElement("textarea");
      feld.className = "input textarea textarea-wissen";
      feld.id = `element-wissen-${f.key}`;
      feld.rows = 2;
      feld.placeholder = f.key === "ansprechpersonen" ? "Eine Rolle je Zeile, kein Name" : "Eine Angabe je Zeile";
      feld.addEventListener("input", uebernehmeWissen);
      el.elementWissen.append(label, feld);
      el.wissenFelder[f.key] = feld;
    }
  }

  function fuellePanel(element, { nurWennNichtFokussiert }) {
    const bo = element.businessObject;
    el.elementTyp.textContent = TYP_NAMEN[bo.$type] || bo.$type.replace("bpmn:", "");
    el.elementId.textContent = `ID: ${bo.id}`;
    if (!(nurWennNichtFokussiert && document.activeElement === el.elementName)) {
      el.elementName.value = bo.name || "";
    }
    if (!(nurWennNichtFokussiert && document.activeElement === el.elementBeschreibung)) {
      el.elementBeschreibung.value = (bo.documentation || []).map((d) => d.text || "").join("\n\n");
    }
    el.elementWissen.hidden = !istAktivitaet(element);
    if (!el.elementWissen.hidden) {
      const wissen = window.PPWissen.lesen(bo);
      for (const f of window.PPWissen.FELDER) {
        const feld = el.wissenFelder[f.key];
        if (nurWennNichtFokussiert && document.activeElement === feld) continue;
        feld.value = wissen[f.key].join("\n");
      }
    }
  }

  const uebernehmeName = debounce(() => {
    const element = state.ausgewaehlt;
    if (!element) return;
    const neu = el.elementName.value;
    if ((element.businessObject.name || "") === neu) return;
    state.modeler.get("modeling").updateLabel(element, neu);
  }, 350);

  const uebernehmeBeschreibung = debounce(() => {
    const element = state.ausgewaehlt;
    if (!element) return;
    const text = el.elementBeschreibung.value;
    const alt = (element.businessObject.documentation || []).map((d) => d.text || "").join("\n\n");
    if (alt === text) return;
    const moddle = state.modeler.get("moddle");
    const documentation = text.trim() ? [moddle.create("bpmn:Documentation", { text })] : [];
    state.modeler.get("modeling").updateProperties(element, { documentation });
  }, 450);

  const uebernehmeWissen = debounce(() => {
    const element = state.ausgewaehlt;
    if (!element || !istAktivitaet(element)) return;
    const { PPWissen } = window;
    const bo = element.businessObject;
    const neu = Object.fromEntries(PPWissen.FELDER.map((f) => [f.key, PPWissen.zeilen(el.wissenFelder[f.key].value)]));
    if (JSON.stringify(neu) === JSON.stringify(PPWissen.lesen(bo))) return;
    const extensionElements = PPWissen.alsExtensionElements(state.modeler.get("moddle"), bo, neu);
    state.modeler.get("modeling").updateProperties(element, { extensionElements });
  }, 450);

  // Kleines Buch-Symbol an jeder Aktivität mit Arbeitshilfe oder weiteren Angaben; Klick öffnet sie
  function hatWissen(bo) {
    const arbeitshilfe = (bo.documentation || []).some((d) => (d.text || "").trim());
    return arbeitshilfe || !window.PPWissen.istLeer(window.PPWissen.lesen(bo));
  }

  const aktualisiereWissenMarker = debounce(() => {
    if (!state.modeler) return;
    const overlays = state.modeler.get("overlays");
    overlays.remove({ type: "pp-wissen" });
    for (const element of state.modeler.get("elementRegistry").getAll()) {
      // Ohne parent: Ebene eines aufgeklappten Teilprozesses, kein Symbol im Diagramm
      if (!element.parent || element.labelTarget || !istAktivitaet(element) || !hatWissen(element.businessObject)) continue;
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "pp-wissen-marker";
      marker.title = "Arbeitshilfe ansehen";
      marker.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"></path><path d="M5 17a3 3 0 0 1 3-3h9"></path></svg>';
      marker.addEventListener("click", (event) => {
        event.stopPropagation();
        state.modeler.get("selection").select(element);
        el.elementBeschreibung.focus();
      });
      overlays.add(element, "pp-wissen", { position: { bottom: 20, right: 22 }, html: marker });
    }
  }, 150);

  // ---------- Kommentare und Vorschläge am Schritt ----------

  const ART_NAMEN = { kommentar: "Kommentar", vorschlag: "Ergänzung zur Arbeitshilfe" };
  const STATUS_NAMEN = { uebernommen: "übernommen", erledigt: "erledigt", abgelehnt: "abgelehnt" };

  // Kommentieren lassen sich Schritte, Ereignisse und Gateways
  function istSchritt(element) {
    const bo = element && element.businessObject;
    return Boolean(bo && bo.$instanceOf && bo.$instanceOf("bpmn:FlowNode"));
  }

  function datum(iso) {
    return new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
  }

  function aktuelleKommentare() {
    return state.kommentareFuer && state.kommentareFuer === state.prozessId ? state.kommentare : [];
  }

  async function ladeKommentare() {
    if (!state.prozessId) {
      state.kommentare = [];
      state.kommentareFuer = null;
    } else {
      try {
        state.kommentare = await api(`/api/prozesse/${encodeURIComponent(state.prozessId)}/kommentare`);
        state.kommentareFuer = state.prozessId;
      } catch (error) {
        if (error.status !== 401) toast(`Kommentare nicht geladen: ${error.message}`, "error");
        return;
      }
    }
    aktualisiereKommentarMarker();
    if (state.ausgewaehlt) zeigeKommentare(state.ausgewaehlt);
  }

  function zeigeKommentare(element) {
    el.elementKommentare.hidden = !istSchritt(element);
    if (el.elementKommentare.hidden) return;
    const gespeichert = Boolean(state.prozessId);
    el.kommentarHinweis.hidden = gespeichert;
    el.kommentarForm.hidden = !gespeichert;
    const id = element.businessObject.id;
    el.kommentarListe.replaceChildren(...aktuelleKommentare().filter((k) => k.element_id === id).map((k) => kommentarEintrag(k)));
  }

  function knopf(text, klasse, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = klasse;
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  }

  // Ein Eintrag für das Seitenfeld oder, mit imDialog, für die Liste aller offenen Einträge
  function kommentarEintrag(k, { imDialog = false } = {}) {
    const li = document.createElement("li");
    li.className = "kommentar";
    li.dataset.status = k.status;
    li.dataset.art = k.art;
    const kopf = document.createElement("div");
    kopf.className = "kommentar-kopf";
    const art = document.createElement("span");
    art.className = "kommentar-art-name";
    art.textContent = ART_NAMEN[k.art] || k.art;
    kopf.append(art);
    if (imDialog) {
      const wo = document.createElement("span");
      wo.className = "kommentar-wo";
      wo.textContent = `${k.prozess_name} › ${k.element_name || k.element_id}`;
      kopf.append(wo);
    }
    if (STATUS_NAMEN[k.status]) {
      const status = document.createElement("span");
      status.className = "kommentar-status";
      status.textContent = STATUS_NAMEN[k.status];
      kopf.append(status);
    }
    li.append(kopf);

    let textFeld = null;
    if (imDialog && k.status === "offen" && k.art === "vorschlag") {
      textFeld = document.createElement("textarea");
      textFeld.className = "input textarea textarea-wissen";
      textFeld.rows = 3;
      textFeld.maxLength = 4000;
      textFeld.value = k.text;
      textFeld.setAttribute("aria-label", "Text, der in die Arbeitshilfe übernommen wird");
      li.append(textFeld);
    } else {
      const text = document.createElement("p");
      text.className = "kommentar-text";
      text.textContent = k.text;
      li.append(text);
    }

    const meta = document.createElement("p");
    meta.className = "kommentar-meta";
    meta.textContent = `${k.verfasst_von || "unbekannt"}, ${datum(k.erstellt)}`
      + (k.entschieden ? `. ${STATUS_NAMEN[k.status] || k.status} von ${k.entschieden_von || "unbekannt"}, ${datum(k.entschieden)}` : "")
      + (k.version_uebernommen ? ` (Version ${k.version_uebernommen})` : "");
    li.append(meta);

    if (k.status === "offen") {
      const knoepfe = document.createElement("div");
      knoepfe.className = "kommentar-knoepfe";
      const [aktion, titel] = k.art === "vorschlag" ? ["uebernehmen", "Übernehmen"] : ["erledigt", "Erledigt"];
      knoepfe.append(
        knopf(titel, "btn btn-primary btn-klein", () => entscheideKommentar(k, aktion, textFeld ? textFeld.value.trim() : "")),
        knopf("Ablehnen", "btn btn-secondary btn-klein", () => entscheideKommentar(k, "ablehnen", ""))
      );
      if (imDialog) knoepfe.append(knopf("Zum Schritt", "btn btn-ghost btn-klein", () => zumSchritt(k)));
      li.append(knoepfe);
    }
    return li;
  }

  async function kommentarAbschicken() {
    const element = state.ausgewaehlt;
    if (!istSchritt(element) || !state.prozessId) return;
    const text = el.kommentarText.value.trim();
    if (!text) {
      toast("Bitte zuerst etwas schreiben.", "error");
      return;
    }
    const art = document.querySelector('input[name="kommentar-art"]:checked').value;
    try {
      await api(`/api/prozesse/${encodeURIComponent(state.prozessId)}/kommentare`, {
        method: "POST",
        body: { elementId: element.businessObject.id, art, text }
      });
      el.kommentarText.value = "";
      toast(art === "vorschlag" ? "Vorschlag gespeichert. Er steht unter „Vorschläge“, bis jemand entscheidet." : "Kommentar gespeichert.", "ok");
      await ladeKommentare();
      aktualisiereVorschlagZahl();
    } catch (error) {
      if (error.status !== 401) toast(error.message, "error");
    }
  }

  async function entscheideKommentar(k, aktion, text) {
    const imEditor = k.prozess_id === state.prozessId;
    // Die Übernahme speichert eine neue Version; ungespeicherte Änderungen im Editor würden sie sonst überschreiben
    if (aktion === "uebernehmen" && imEditor && state.dirty) {
      toast("Bitte zuerst speichern. Danach lässt sich die Ergänzung übernehmen, ohne dass etwas verloren geht.", "error");
      return;
    }
    if (aktion === "ablehnen" && !window.confirm(`${ART_NAMEN[k.art]} ablehnen?`)) return;
    try {
      const ergebnis = await api(`/api/kommentare/${encodeURIComponent(k.id)}/entscheiden`, { method: "POST", body: { aktion, text } });
      if (ergebnis.version) {
        toast(`In die Arbeitshilfe übernommen, Version ${ergebnis.version}.`, "ok");
        if (imEditor) {
          await ladeProzess(k.prozess_id, { still: true });
          springeZu(k.element_id);
        }
      } else {
        toast(aktion === "ablehnen" ? "Abgelehnt." : "Als erledigt markiert.", "ok");
        if (imEditor) await ladeKommentare();
      }
    } catch (error) {
      if (error.status !== 401) toast(error.message, "error");
    }
    aktualisiereVorschlagZahl();
    if (el.dialogVorschlaege.open) zeigeVorschlaege();
  }

  // Sprechblase mit der Zahl offener Einträge an jedem Schritt
  const aktualisiereKommentarMarker = debounce(() => {
    if (!state.modeler) return;
    const overlays = state.modeler.get("overlays");
    overlays.remove({ type: "pp-kommentar" });
    const offen = new Map();
    for (const k of aktuelleKommentare()) {
      if (k.status === "offen") offen.set(k.element_id, (offen.get(k.element_id) || 0) + 1);
    }
    if (!offen.size) return;
    for (const element of state.modeler.get("elementRegistry").getAll()) {
      if (!element.parent || element.labelTarget || !istSchritt(element)) continue;
      const anzahl = offen.get(element.businessObject.id);
      if (!anzahl) continue;
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "pp-kommentar-marker";
      marker.title = `${anzahl} offene Kommentare oder Vorschläge`;
      marker.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H9l-4 4z"></path></svg>';
      marker.append(String(anzahl));
      marker.addEventListener("click", (event) => {
        event.stopPropagation();
        state.modeler.get("selection").select(element);
      });
      overlays.add(element, "pp-kommentar", { position: { top: -12, right: 14 }, html: marker });
    }
  }, 150);

  // ---------- Liste offener Einträge aller Prozesse ----------

  function setzeVorschlagZahl(anzahl) {
    el.vorschlaegeZahl.textContent = String(anzahl);
    el.vorschlaegeZahl.hidden = anzahl === 0;
  }

  async function aktualisiereVorschlagZahl() {
    try {
      setzeVorschlagZahl((await api(offenePfad())).length);
    } catch {
      /* Zahl bleibt stehen */
    }
  }

  async function zeigeVorschlaege() {
    if (!el.dialogVorschlaege.open) {
      el.vorschlagListe.innerHTML = `<li class="prozess-leer">Wird geladen …</li>`;
      el.dialogVorschlaege.showModal();
    }
    try {
      const liste = await api(offenePfad());
      setzeVorschlagZahl(liste.length);
      if (liste.length === 0) {
        el.vorschlagListe.innerHTML = `<li class="prozess-leer">Im Arbeitsbereich „${bereichsName()}“ ist nichts offen.</li>`;
        return;
      }
      el.vorschlagListe.replaceChildren(...liste.map((k) => kommentarEintrag(k, { imDialog: true })));
    } catch (error) {
      el.vorschlagListe.innerHTML = "";
      if (error.status !== 401) toast(error.message, "error");
    }
  }

  function offenePfad() {
    return state.bereich ? `/api/kommentare/offen?arbeitsbereich=${encodeURIComponent(state.bereich)}` : "/api/kommentare/offen";
  }

  async function zumSchritt(k) {
    if (k.prozess_id !== state.prozessId) {
      if (state.dirty && !window.confirm("Ungespeicherte Änderungen gehen verloren. Trotzdem öffnen?")) return;
      await ladeProzess(k.prozess_id);
    }
    el.dialogVorschlaege.close();
    springeZu(k.element_id);
  }

  // ---------- Ergebnis anzeigen ----------

  function befundElement(text, art, { regel, element } = {}) {
    const li = document.createElement("li");
    li.className = "befund";
    li.dataset.art = art;
    if (regel) {
      const r = document.createElement("span");
      r.className = "regel";
      r.textContent = regel;
      li.appendChild(r);
    }
    li.appendChild(document.createTextNode(text));
    if (element) {
      li.dataset.element = element;
      li.title = "Im Modell zeigen";
      li.addEventListener("click", () => springeZu(element));
    }
    return li;
  }

  function zeigeAenderungen(aenderung) {
    if (!aenderung) {
      el.blockAenderungen.hidden = true;
      return;
    }
    const eintraege = aenderung.texte.map((t) => befundElement(t, "aenderung"));
    if (eintraege.length === 0) {
      eintraege.push(befundElement(`${aenderung.neu.length} neu, ${aenderung.geaendert.length} geändert (im Modell markiert).`, "aenderung"));
    }
    for (const e of aenderung.entfernt) {
      if (!e.name && (e.art === "Sequenzfluss" || e.art === "Nachrichtenfluss")) continue;
      eintraege.push(befundElement(`Entfernt: ${e.art} „${e.name || e.id}“`, "entfernt"));
    }
    eintraege.push(befundElement("Grün ist neu, lila ist geändert.", "frage"));
    el.listeAenderungen.replaceChildren(...eintraege);
    el.blockAenderungen.hidden = false;
  }

  function zeigeErgebnis(ergebnis) {
    const { pruefung, unklarheiten, nichtModelliert, korrigiert, modell, dauerMs } = ergebnis;
    state.letztesErgebnis = ergebnis;
    zeigeAenderungen(ergebnis.aenderung);
    el.listeFehler.replaceChildren(...pruefung.fehler.map((f) => befundElement(f.text, "fehler", f)));
    el.listeHinweise.replaceChildren(...pruefung.hinweise.map((h) => befundElement(h.text, "hinweis", h)));
    el.listeUnklar.replaceChildren(...unklarheiten.map((u) => {
      const li = befundElement(u, "frage");
      li.dataset.antworten = "";
      li.title = "Antworten: per Sprache oder Text im Feld „Was soll sich ändern?“";
      li.addEventListener("click", () => setzeBezugFrage(u));
      return li;
    }));
    el.listeNicht.replaceChildren(...nichtModelliert.map((n) => befundElement(n, "frage")));
    el.blockUnklar.hidden = unklarheiten.length === 0;
    el.blockNicht.hidden = nichtModelliert.length === 0;

    const teile = [];
    if (pruefung.fehler.length === 0) {
      teile.push(`<span class="ok-badge">Keine Regelverstöße.</span>`);
    } else {
      teile.push(`${pruefung.fehler.length} Regelverstoß${pruefung.fehler.length === 1 ? "" : "e"} offen.`);
    }
    if (pruefung.hinweise.length) teile.push(`${pruefung.hinweise.length} Hinweis${pruefung.hinweise.length === 1 ? "" : "e"} zur Benennung.`);
    if (korrigiert) teile.push("Die KI hat ihren ersten Entwurf nach dem Regelcheck einmal korrigiert.");
    const sekunden = Math.round((dauerMs || 0) / 1000);
    const modellLabel = el.modell.querySelector(`option[value="${CSS.escape(modell || "")}"]`);
    teile.push(`<span class="muted">${modellLabel ? modellLabel.textContent : modell}, ${sekunden} s</span>`);
    el.zusammenfassung.innerHTML = teile.join(" ");
    el.ergebnis.hidden = false;
    // Änderungsfeld und Ergebnis darunter in den Blick holen; nur das linke Feld scrollt, nicht die Seite
    el.panelErfassen.scrollTop = el.panelAendern.offsetTop - el.panelErfassen.offsetTop;
  }

  // ---------- Aktionen ----------

  async function modellErzeugen() {
    const sprache = state.sprache;
    if (sprache && sprache.beschaeftigt && !state.kiLaeuft) {
      // Server-Erkennung: erst die letzten Abschnitte abwarten, danach geht es von selbst weiter
      state.erzeugenNachStopp = true;
      if (sprache.aktiv) sprache.stop();
      return;
    }
    const text = el.quelltext.value.trim();
    if (text.length < 20) {
      toast("Bitte zuerst den Prozess einsprechen oder beschreiben.", "error");
      el.quelltext.focus();
      return;
    }
    if (state.kiLaeuft) return;
    if (sprache && sprache.aktiv) sprache.stop();
    if (state.dirty && el.leerHinweis.hidden && !window.confirm("Das aktuelle Modell wird durch den neuen Entwurf ersetzt. Weiter?")) {
      return;
    }

    kiSperren(true);
    const fortschrittEnde = starteFortschritt(el.fortschritt, ["Die KI liest die Beschreibung …", "Die KI entwirft das Modell …", "Regelcheck läuft …", "Fast fertig …"]);

    try {
      const ergebnis = await api("/api/erzeugen", {
        method: "POST",
        body: { text, prozessname: el.prozessname.value.trim(), modell: el.modell.value }
      });
      await merkeStand();
      await importiere(ergebnis.xml);
      verbergeLeerHinweis();
      if (!el.prozessname.value.trim() && ergebnis.prozessname) {
        el.prozessname.value = ergebnis.prozessname;
        entwurfSichern();
      }
      setzeMarkierungen(ergebnis.pruefung.fehler, ergebnis.pruefung.hinweise);
      zeigeErgebnis(ergebnis);
      state.fragen = { unklarheiten: ergebnis.unklarheiten, nichtModelliert: ergebnis.nichtModelliert };
      state.letzteErzeugung = { kiModell: ergebnis.modell, kiJson: ergebnis.modellJson, pruefung: ergebnis.pruefung };
      state.befehle = [];
      setDirty(true);
      toast("Modell erzeugt. Bitte prüfen.", "ok");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      fortschrittEnde();
      kiSperren(false);
    }
  }

  // ---------- Linkes Feld ein- und ausklappen ----------

  // Eingeklappt steht der Prozessname über dem Modell
  function zeigePanelName() {
    const name = el.prozessname.value.trim() || "Neuer Prozess";
    el.panelAufName.textContent = name;
    el.panelAufName.title = name;
  }

  function setzePanelZu(zu) {
    if (el.appMain.classList.contains("panel-zu") === zu) return;
    // Ausgeblendet vergisst der Browser die Scrollposition
    if (zu) state.panelScroll = el.panelErfassen.scrollTop;
    el.appMain.classList.toggle("panel-zu", zu);
    if (!zu) el.panelErfassen.scrollTop = state.panelScroll || 0;
    el.panelAufKopf.hidden = !zu;
    zeigePanelName();
    el.panelZu.setAttribute("aria-expanded", String(!zu));
    el.panelAuf.setAttribute("aria-expanded", String(!zu));
    if (state.modeler) state.modeler.get("canvas").resized();
  }

  // Nur der Klick wird gemerkt; klappt die App das Feld selbst auf, bleibt die Wahl erhalten
  function panelUmschalten(zu) {
    if (zu && state.sprache && (state.sprache.aktiv || state.sprache.beschaeftigt)) {
      toast("Bitte zuerst die Aufnahme beenden.", "error");
      return;
    }
    setzePanelZu(zu);
    speicherSchreiben("pp.panelZu", zu ? "1" : "");
    (zu ? el.panelAuf : el.panelZu).focus();
  }

  // ---------- Ändern per Sprachbefehl oder Text ----------

  function aktualisiereBezug() {
    // Die Zeile steht immer da: Käme und ginge sie beim Auswählen, würde die Oberfläche springen
    let text = "Bezieht sich auf: ganzes Modell";
    if (state.bezugFrage) {
      text = `Antwort auf: ${state.bezugFrage}`;
    } else if (state.ausgewaehlt) {
      const bo = state.ausgewaehlt.businessObject;
      text = `Bezieht sich auf: ${bo.name || TYP_NAMEN[bo.$type] || bo.id}`;
    }
    el.befehlBezugText.textContent = text;
    el.befehlBezug.title = text;
    el.bezugWeg.hidden = !state.bezugFrage && !state.ausgewaehlt;
  }

  function setzeBezugFrage(frage) {
    state.bezugFrage = frage;
    aktualisiereBezug();
    el.befehl.focus();
  }

  function bezugEntfernen() {
    if (state.bezugFrage) {
      state.bezugFrage = null;
      aktualisiereBezug();
    } else {
      state.modeler.get("selection").select([]);
    }
  }

  function bezugFuerKi() {
    if (state.bezugFrage) return { frage: state.bezugFrage };
    if (state.ausgewaehlt) {
      const bo = state.ausgewaehlt.businessObject;
      return { elementId: bo.id, elementName: bo.name || TYP_NAMEN[bo.$type] || "" };
    }
    return {};
  }

  async function merkeStand() {
    if (!el.leerHinweis.hidden) return;
    state.verlauf.push({
      xml: await aktuellesXml(),
      ergebnis: state.letztesErgebnis,
      fragen: state.fragen,
      letzteErzeugung: state.letzteErzeugung,
      befehle: [...state.befehle]
    });
    if (state.verlauf.length > MAX_VERLAUF) state.verlauf.shift();
    el.rueckgaengig.hidden = false;
  }

  function verlaufLeeren() {
    state.verlauf = [];
    state.befehle = [];
    state.bezugFrage = null;
    state.fragen = { unklarheiten: [], nichtModelliert: [] };
    state.letztesErgebnis = null;
    el.rueckgaengig.hidden = true;
    aktualisiereBezug();
  }

  async function rueckgaengig() {
    const stand = state.verlauf.pop();
    if (!stand || state.kiLaeuft) return;
    try {
      await importiere(stand.xml);
      verbergeLeerHinweis();
      state.fragen = stand.fragen;
      state.letzteErzeugung = stand.letzteErzeugung;
      state.befehle = stand.befehle;
      if (stand.ergebnis) {
        zeigeErgebnis(stand.ergebnis);
        setzeMarkierungen(stand.ergebnis.pruefung.fehler, stand.ergebnis.pruefung.hinweise);
      } else {
        state.letztesErgebnis = null;
        el.ergebnis.hidden = true;
      }
      setDirty(true);
      toast("Stand vor der letzten KI-Änderung wiederhergestellt.");
    } catch (error) {
      console.error(error);
      toast("Rückgängig hat nicht geklappt.", "error");
    } finally {
      el.rueckgaengig.hidden = state.verlauf.length === 0;
    }
  }

  async function befehlAusfuehren() {
    if (state.kiLaeuft) return;
    const sprache = state.sprache;
    if (sprache && (sprache.aktiv || sprache.beschaeftigt) && state.sprachZiel === "befehl") {
      // Erst die Aufnahme sauber beenden, danach geht es von selbst weiter
      state.befehlNachStopp = true;
      if (sprache.aktiv) sprache.stop();
      return;
    }
    const anweisung = el.befehl.value.trim();
    if (anweisung.length < 3) {
      toast("Bitte sag oder schreib, was sich ändern soll.", "error");
      el.befehl.focus();
      return;
    }
    if (!el.leerHinweis.hidden) {
      toast("Es gibt noch kein Modell. Erst den Prozess einsprechen und das Modell erzeugen.", "error");
      return;
    }
    const { modell, abweichungen } = window.PPModellLesen.lesen(state.modeler.getDefinitions());
    if (!modell || modell.elemente.length === 0) {
      toast("Es gibt noch kein Modell, das geändert werden kann.", "error");
      return;
    }
    if (abweichungen.length && !window.confirm(`Beim Ändern durch die KI gilt:\n\n- ${abweichungen.join("\n- ")}\n\nTrotzdem ändern?`)) {
      return;
    }
    modell.unklarheiten = state.fragen.unklarheiten;
    modell.nicht_modelliert = state.fragen.nichtModelliert;

    kiSperren(true);
    const fortschrittEnde = starteFortschritt(el.befehlFortschritt, ["Die KI liest die Änderung …", "Die KI ändert das Modell …", "Regelcheck läuft …", "Fast fertig …"]);
    let rueckfrage = "";
    try {
      const ergebnis = await api("/api/aendern", {
        method: "POST",
        body: { prozess: modell, anweisung, bezug: bezugFuerKi(), modell: el.modell.value }
      });
      if (ergebnis.aenderung.unveraendert) {
        rueckfrage = ergebnis.aenderung.rueckfrage
          ? `Rückfrage der KI: ${ergebnis.aenderung.rueckfrage}`
          : "Die KI hat nichts geändert. Bitte die Anweisung genauer fassen.";
        return;
      }
      await merkeStand();
      await importiere(ergebnis.xml);
      verbergeLeerHinweis();
      state.fragen = { unklarheiten: ergebnis.unklarheiten, nichtModelliert: ergebnis.nichtModelliert };
      state.letzteErzeugung = { kiModell: ergebnis.modell, kiJson: ergebnis.modellJson, pruefung: ergebnis.pruefung };
      state.befehle.push(anweisung);
      state.bezugFrage = null;
      aktualisiereBezug();
      setzeMarkierungen(ergebnis.pruefung.fehler, ergebnis.pruefung.hinweise, ergebnis.aenderung);
      zeigeErgebnis(ergebnis);
      el.befehl.value = "";
      setDirty(true);
      toast(ergebnis.aenderung.rueckfrage ? `Geändert. Rückfrage der KI: ${ergebnis.aenderung.rueckfrage}` : "Modell geändert. Grün ist neu, lila ist geändert.", "ok");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      fortschrittEnde();
      kiSperren(false);
      if (rueckfrage) {
        setzePanelZu(false);
        el.befehlFortschritt.textContent = rueckfrage;
        el.befehlFortschritt.hidden = false;
        el.befehlFortschritt.scrollIntoView({ block: "nearest" });
      }
    }
  }

  async function speichern() {
    if (state.speichert) return;
    state.speichert = true;
    try {
      const bpmnXml = await aktuellesXml();
      const body = {
        prozessId: state.prozessId,
        // Liegt auf dem Server eine neuere Version, speichert er nicht, sondern meldet sie (409)
        basisVersion: state.version,
        name: el.prozessname.value.trim() || "Neuer Prozess",
        beschreibung: el.prozessKurz.value,
        // Konnte die Ordnerauswahl nicht laden, bleibt der Ordner auf dem Server, wie er ist
        ...(state.ordnerGueltig ? { ordnerId: el.prozessOrdner.value || null } : {}),
        bpmnXml,
        quelltext: el.quelltext.value,
        arbeitsbereichId: state.bereich,
        notiz: state.befehle.length ? `Geändert per Anweisung: ${state.befehle.join(" | ")}` : "",
        ...(state.letzteErzeugung || {})
      };
      const ergebnis = await sendeVersion(body);
      if (!ergebnis) return;
      // Ein neuer Prozess landet im aktiven Arbeitsbereich
      if (!state.prozessId || state.prozessId !== ergebnis.id) state.prozessBereich = state.bereich;
      modellEntwurfVerwerfen();
      state.prozessId = ergebnis.id;
      state.version = ergebnis.version;
      state.neueste = { version: ergebnis.version };
      state.letzteErzeugung = null;
      state.befehle = [];
      speicherSchreiben("pp.prozessId", ergebnis.id);
      setDirty(false);
      toast(`Gespeichert als Version ${ergebnis.version}.`, "ok");
      zeigeProzessAngaben();
      await ladeKommentare();
    } catch (error) {
      if (error.status !== 401) toast(`Speichern fehlgeschlagen: ${error.message}`, "error");
    } finally {
      state.speichert = false;
    }
  }

  // Speichert; liegt auf dem Server eine neuere Version, erst nach Rückfrage. null: nicht gespeichert
  async function sendeVersion(body) {
    for (;;) {
      try {
        return await api("/api/prozesse", { method: "POST", body });
      } catch (error) {
        const neueste = error.status === 409 && error.daten && error.daten.neueste;
        if (!neueste) throw error;
        state.neueste = neueste;
        zeigeVersion();
        const antwort = await frage({
          titel: "Auf dem Server liegt eine neuere Version",
          text: `${versionsSatz(neueste)}\n\n${basisSatz("Dein Stand", state.version)} Wenn du trotzdem speicherst, wird er zur neuesten Version. Version ${neueste.version} bleibt in der Versionsliste.`,
          knoepfe: [{ wert: "abbrechen", text: "Nicht speichern" }, { wert: "speichern", text: "Trotzdem speichern" }],
          beiAbbruch: "abbrechen"
        });
        if (antwort !== "speichern") return null;
        // Kommt bis dahin noch eine Version dazu, fragt der nächste Durchlauf wieder
        body = { ...body, basisVersion: neueste.version };
      }
    }
  }

  // Öffnet einen Prozess immer mit der neuesten Version vom Server. Ein Entwurf im Browser kommt nur ohne Rückfrage
  // zurück, wenn er auf ihr beruht. version: eine ältere Version ansehen; ohneEntwurf: Entwurf verwerfen.
  async function ladeProzess(id, { still = false, version = null, ohneEntwurf = false } = {}) {
    let entwurf = version || ohneEntwurf ? null : modellEntwurfLesen(id);
    try {
      const prozess = await api(`/api/prozesse/${encodeURIComponent(id)}`);
      if (!prozess.aktuell) throw new Error("Keine Version vorhanden.");
      const [neueste] = prozess.versionen;
      const stand = version && version !== neueste.version
        ? await api(`/api/prozesse/${encodeURIComponent(id)}/versionen/${version}`)
        : prozess.aktuell;
      // bpmn-js braucht eine sichtbare Fläche, sonst scheitert das Einpassen beim Import
      zeigeEditor();
      if (entwurf && entwurf.basisVersion !== neueste.version && !(await entwurfBehalten(neueste, entwurf))) entwurf = null;
      const vorher = state.prozessId;
      clearTimeout(modellSicherung);
      if (entwurf) {
        try {
          await importiere(entwurf.xml);
        } catch (error) {
          console.error(error);
          toast("Der Entwurf im Browser ist beschädigt. Geladen ist die neueste Version.", "error");
          entwurf = null;
        }
      }
      if (!entwurf) await importiere(stand.bpmn_xml);
      verbergeLeerHinweis();
      verlaufLeeren();
      // Der Entwurf des bisherigen Prozesses ist nach der Rückfrage beim Öffnen aufgegeben
      if (state.dirty && vorher !== prozess.id) modellEntwurfVerwerfen(vorher);
      const felder = entwurf ? entwurf.felder || {} : {};
      const veraltet = entwurf && entwurf.basisVersion !== neueste.version;
      state.fragen = fragenAusKiJson(veraltet ? null : stand.ki_json);
      state.prozessId = prozess.id;
      state.version = entwurf ? entwurf.basisVersion || null : stand.version;
      state.neueste = neueste;
      state.letzteErzeugung = null;
      state.entwurfFelder = null;
      el.prozessname.value = "name" in felder ? felder.name : prozess.name;
      el.quelltext.value = "text" in felder ? felder.text : stand.quelltext || "";
      el.prozessKurz.value = "kurz" in felder ? felder.kurz : prozess.beschreibung || "";
      aktualisiereZaehler();
      speicherSchreiben("pp.prozessId", prozess.id);
      state.prozessBereich = prozess.arbeitsbereich_id || null;
      // Ein Prozess aus einem anderen Bereich (Chat-Link, letzte Sitzung) macht seinen Bereich zum aktiven
      if (prozess.arbeitsbereich_id && prozess.arbeitsbereich_id !== state.bereich) waehleBereich(prozess.arbeitsbereich_id);
      await zeigeProzessAngaben("ordnerId" in felder ? felder.ordnerId : prozess.ordner_id);
      entwurfSichern();
      el.ergebnis.hidden = true;
      setDirty(Boolean(entwurf));
      await ladeKommentare();
      if (entwurf) toast(`Dein ungespeicherter Entwurf zu „${prozess.name}“ ist wieder da.`, "ok");
      else if (!still) toast(`"${prozess.name}" geladen (Version ${stand.version}).`);
    } catch (error) {
      if (error.status === 404 && !version) return prozessFehlt(id, entwurf);
      if (error.status !== 401) toast(`Laden fehlgeschlagen: ${error.message}`, "error");
    }
  }

  // Der Prozess ist auf dem Server gelöscht: ein Entwurf dazu wird zum neuen Prozess, statt verloren zu gehen
  async function prozessFehlt(id, entwurf) {
    if (speicherLesen("pp.prozessId") === id) speicherSchreiben("pp.prozessId", "");
    if (!entwurf || state.dirty || !(await neu())) {
      toast("Laden fehlgeschlagen: Prozess nicht gefunden.", "error");
      return;
    }
    await importiere(entwurf.xml);
    verbergeLeerHinweis();
    uebernimmFelder(entwurf.felder || {});
    speicherSchreiben(modellEntwurfKey(null), JSON.stringify({ ...entwurf, basisVersion: null }));
    speicherLoeschen(modellEntwurfKey(id));
    setDirty(true);
    toast("Den Prozess gibt es auf dem Server nicht mehr. Dein Entwurf ist noch da; beim Speichern entsteht ein neuer Prozess.");
  }

  // Öffnen aus Register, Chat oder Link; auch für den schon offenen Prozess gilt die neueste Version
  async function oeffneProzess(id) {
    if (id === state.prozessId && state.dirty) {
      zeigeEditor();
      await pruefeNeueste();
      if (id !== state.prozessId || state.version === state.neueste.version) return;
      if (!(await entwurfBehalten(state.neueste, { basisVersion: state.version }))) await ladeProzess(id, { ohneEntwurf: true });
      return;
    }
    if (state.dirty && !window.confirm("Ungespeicherte Änderungen gehen verloren. Trotzdem öffnen?")) return;
    await ladeProzess(id);
  }

  // ---------- Versionen ----------

  function versionsSatz(v) {
    return `Version ${v.version}`
      + (v.erstellt ? ` vom ${datum(v.erstellt)}` : "")
      + (v.quelle ? `, Quelle: ${v.quelle}` : "")
      + (v.notiz ? `\n„${v.notiz}“` : "");
  }

  function basisSatz(was, version) {
    return version ? `${was} beruht auf Version ${version}.` : `Bei ${was === "Dein Stand" ? "deinem Stand" : "deinem Entwurf"} ist nicht bekannt, auf welcher Version er beruht.`;
  }

  // Rückfrage, wenn der Server eine neuere Version hat als der Entwurf; Esc behält ihn, damit nichts verloren geht
  async function entwurfBehalten(neueste, { basisVersion, zeit }) {
    const antwort = await frage({
      titel: "Es gibt eine neuere Version",
      text: `Auf dem Server liegt ${versionsSatz(neueste)}\n\nIm Browser liegt noch dein ungespeicherter Entwurf${zeit ? ` vom ${datum(zeit)}` : ""}. ${basisSatz("Er", basisVersion)} Lädst du die neueste Version, wird der Entwurf verworfen.`,
      knoepfe: [{ wert: "neueste", text: "Neueste Version laden" }, { wert: "entwurf", text: "Meinen Entwurf behalten" }],
      beiAbbruch: "entwurf"
    });
    return antwort === "entwurf";
  }

  // Versionsnummer über dem Modell und Hinweis, wenn der Stand nicht der neueste ist
  function zeigeVersion() {
    const offen = Boolean(state.prozessId && state.neueste);
    const neueste = offen ? state.neueste.version : null;
    const aktuell = state.version === neueste;
    el.btnVersion.hidden = !offen;
    el.versionHinweis.hidden = !offen || aktuell;
    if (!offen) return;
    el.btnVersion.toggleAttribute("data-veraltet", !aktuell);
    el.btnVersion.textContent = aktuell
      ? `Version ${neueste} (neueste)`
      : `${state.version ? `Version ${state.version}` : "Version unbekannt"} (neueste: ${neueste})`;
    if (aktuell) return;
    el.versionHinweisText.textContent = state.dirty
      ? `${basisSatz("Dein Entwurf", state.version)} Auf dem Server liegt Version ${neueste}.`
      : `Du siehst Version ${state.version}. Die neueste ist Version ${neueste}.`;
    el.versionWiederherstellen.hidden = state.dirty || !state.version;
  }

  // Fragt den Server nach der Versionsliste, damit die Anzeige stimmt, wenn inzwischen jemand anderes gespeichert hat
  async function pruefeNeueste() {
    const id = state.prozessId;
    if (!id) return [];
    try {
      const liste = await api(`/api/prozesse/${encodeURIComponent(id)}/versionen`);
      if (id === state.prozessId && liste.length && liste[0].version >= state.neueste.version) {
        state.neueste = liste[0];
        zeigeVersion();
      }
      return liste;
    } catch (error) {
      if (error.status !== 401) console.warn("Versionen nicht geladen", error);
      return null;
    }
  }

  async function zeigeVersionen() {
    if (!state.prozessId) return;
    const liste = await pruefeNeueste();
    if (!liste) {
      toast("Die Versionen konnten nicht geladen werden.", "error");
      return;
    }
    el.versionenListe.replaceChildren(...liste.map(versionsEintrag));
    if (!el.dialogVersionen.open) el.dialogVersionen.showModal();
  }

  function versionsEintrag(v) {
    const neueste = v.version === state.neueste.version;
    const offen = v.version === state.version;
    const li = document.createElement("li");
    li.className = "version-eintrag";
    if (offen) li.setAttribute("aria-current", "true");
    const angaben = document.createElement("div");
    angaben.className = "version-angaben";
    const titel = document.createElement("strong");
    titel.textContent = `Version ${v.version}${neueste ? " (neueste)" : ""}`;
    const meta = document.createElement("p");
    meta.className = "muted klein";
    meta.textContent = `${datum(v.erstellt)}, ${v.quelle}${offen ? (state.dirty ? ", Grundlage deines Entwurfs" : ", gerade geöffnet") : ""}`;
    angaben.append(titel, meta);
    if (v.notiz) {
      const notiz = document.createElement("p");
      notiz.textContent = v.notiz;
      angaben.append(notiz);
    }
    const knoepfe = document.createElement("div");
    knoepfe.className = "version-knoepfe";
    if (!offen || state.dirty) knoepfe.append(knopf("Ansehen", "btn btn-secondary btn-klein", () => versionAnsehen(v.version)));
    if (!neueste) knoepfe.append(knopf("Wiederherstellen", "btn btn-secondary btn-klein", () => versionWiederherstellen(v.version)));
    li.append(angaben, knoepfe);
    return li;
  }

  function entwurfAufgeben() {
    return !state.dirty || window.confirm("Deine ungespeicherten Änderungen gehen verloren. Weiter?");
  }

  async function versionAnsehen(version) {
    if (!entwurfAufgeben()) return;
    el.dialogVersionen.close();
    await ladeProzess(state.prozessId, { version, ohneEntwurf: true });
  }

  async function versionWiederherstellen(version) {
    if (!entwurfAufgeben()) return;
    const id = state.prozessId;
    try {
      const neu = await api(`/api/prozesse/${encodeURIComponent(id)}/versionen/${version}/wiederherstellen`, { method: "POST" });
      el.dialogVersionen.close();
      await ladeProzess(id, { still: true, ohneEntwurf: true });
      toast(`Version ${version} ist wiederhergestellt und jetzt Version ${neu.version}.`, "ok");
    } catch (error) {
      if (error.status !== 401) toast(`Wiederherstellen fehlgeschlagen: ${error.message}`, "error");
    }
  }

  async function neuesteLaden() {
    if (entwurfAufgeben()) await ladeProzess(state.prozessId, { ohneEntwurf: true });
  }

  // Offene Fragen der KI aus der gespeicherten Version, damit sie bei Änderungen erhalten bleiben
  function fragenAusKiJson(kiJson) {
    try {
      const roh = JSON.parse(kiJson || "null");
      const liste = (x) => (Array.isArray(x) ? x.map(String).filter(Boolean) : []);
      return { unklarheiten: liste(roh && roh.unklarheiten), nichtModelliert: liste(roh && (roh.nicht_modelliert || roh.nichtModelliert)) };
    } catch {
      return { unklarheiten: [], nichtModelliert: [] };
    }
  }

  // ---------- Arbeitsbereiche ----------

  function bereichsName(id = state.bereich) {
    const b = state.bereiche.find((x) => x.id === id);
    return b ? b.name : "";
  }

  function zeigeBereiche() {
    el.arbeitsbereich.replaceChildren(...state.bereiche.map((b) => {
      const o = document.createElement("option");
      o.value = b.id;
      o.textContent = b.name;
      return o;
    }));
    if (state.bereich) el.arbeitsbereich.value = state.bereich;
    el.registerBereichName.textContent = bereichsName();
  }

  async function ladeBereiche() {
    state.bereiche = await api("/api/arbeitsbereiche");
    const gemerkt = state.bereich || speicherLesen("pp.arbeitsbereich");
    state.bereich = state.bereiche.some((b) => b.id === gemerkt) ? gemerkt : (state.bereiche[0] && state.bereiche[0].id) || null;
    zeigeBereiche();
  }

  function waehleBereich(id) {
    if (!state.bereiche.some((b) => b.id === id)) return;
    state.bereich = id;
    speicherSchreiben("pp.arbeitsbereich", id);
    zeigeBereiche();
    aktualisiereVorschlagZahl();
    // Ein neuer, noch nicht gespeicherter Prozess landet im aktiven Bereich: Ordnerauswahl mitziehen
    if (!state.prozessId) zeigeProzessAngaben(null);
    if (state.ansicht === "register") zeigeRegister();
  }

  async function bereichAnlegen() {
    const name = window.prompt("Name des neuen Arbeitsbereichs:");
    if (!name || !name.trim()) return;
    try {
      const bereich = await api("/api/arbeitsbereiche", { method: "POST", body: { name } });
      await ladeBereiche();
      waehleBereich(bereich.id);
      toast(`Arbeitsbereich „${bereich.name}“ angelegt. Neue Prozesse landen jetzt dort.`, "ok");
    } catch (error) {
      if (error.status !== 401) toast(error.message, "error");
    }
  }

  async function bereichUmbenennen() {
    const alt = bereichsName();
    const name = window.prompt(`Neuer Name für „${alt}“:`, alt);
    if (!name || !name.trim() || name.trim() === alt) return;
    try {
      await api(`/api/arbeitsbereiche/${encodeURIComponent(state.bereich)}`, { method: "PATCH", body: { name } });
      await ladeBereiche();
      if (state.prozessId) zeigeProzessAngaben();
    } catch (error) {
      if (error.status !== 401) toast(error.message, "error");
    }
  }

  // ---------- Prozessregister ----------

  // Arbeitsbereich, in dem der offene Prozess liegt oder als neuer Prozess landen wird
  function bereichDesProzesses() {
    return (state.prozessId && state.prozessBereich) || state.bereich;
  }

  // Ordnerauswahl, Bereichsauswahl und Löschen für den offenen Prozess.
  // ordnerId: zu wählender Ordner (null = oberste Ebene); ohne Angabe bleibt die aktuelle Auswahl.
  let angabenLauf = 0;
  async function zeigeProzessAngaben(ordnerId) {
    const lauf = ++angabenLauf;
    const gewuenscht = ordnerId === undefined ? el.prozessOrdner.value || null : ordnerId;
    state.ordnerGueltig = false;
    const bereich = bereichDesProzesses();
    const gespeichert = Boolean(state.prozessId && state.prozessBereich);
    el.prozessLoeschen.hidden = !gespeichert;
    el.blockProzessBereich.hidden = !gespeichert || state.bereiche.length < 2;
    if (gespeichert) {
      el.prozessBereich.replaceChildren(...state.bereiche.map((b) => new Option(b.name, b.id)));
      el.prozessBereich.value = state.prozessBereich;
    }
    let ordner = [];
    let geladen = false;
    if (bereich) {
      try {
        ordner = (await api(`/api/arbeitsbereiche/${encodeURIComponent(bereich)}/register`)).ordner || [];
        geladen = true;
      } catch (error) {
        if (error.status !== 401) toast(`Ordner konnten nicht geladen werden: ${error.message}`, "error");
      }
    }
    // Inzwischen kam ein neuerer Aufruf (z. B. anderer Prozess geöffnet): dessen Ergebnis gilt
    if (lauf !== angabenLauf) return;
    const optionen = [new Option("Prozessregister (oberste Ebene)", "")];
    for (const o of window.PPRegister.ordnerMitTiefe(ordner)) {
      optionen.push(new Option(`${"   ".repeat(o.tiefe - 1)}${o.name}`, o.id));
    }
    el.prozessOrdner.replaceChildren(...optionen);
    el.prozessOrdner.value = gewuenscht && ordner.some((o) => o.id === gewuenscht) ? gewuenscht : "";
    state.ordnerGueltig = geladen;
  }

  // Nach der Anmeldung: den zuletzt offenen Prozess laden, außer im Editor ist schon etwas offen
  async function oeffneZuletzt() {
    const letzte = speicherLesen("pp.prozessId");
    if (letzte && !state.prozessId && !el.leerHinweis.hidden) return ladeProzess(letzte);
    // Ohne Modell geht es links los, auch wenn das Feld zuletzt eingeklappt war
    if (!el.leerHinweis.hidden) setzePanelZu(false);
    const felder = state.entwurfFelder;
    state.entwurfFelder = null;
    return zeigeProzessAngaben(felder ? felder.ordnerId || null : undefined);
  }

  // Verschiebt den offenen Prozess sofort in einen anderen Arbeitsbereich, ohne neue Version; dort oberste Ebene
  async function verschiebeInBereich() {
    const ziel = el.prozessBereich.value;
    if (!state.prozessId || !ziel || ziel === state.prozessBereich) return;
    const name = el.prozessname.value.trim() || "Der Prozess";
    try {
      await api(`/api/prozesse/${encodeURIComponent(state.prozessId)}`, { method: "PATCH", body: { arbeitsbereichId: ziel } });
      state.prozessBereich = ziel;
      await ladeBereiche();
      waehleBereich(ziel);
      await zeigeProzessAngaben(null);
      entwurfSichern();
      toast(`„${name}“ liegt jetzt in „${bereichsName(ziel)}“, dort auf der obersten Ebene des Prozessregisters.`, "ok");
    } catch (error) {
      el.prozessBereich.value = state.prozessBereich;
      if (error.status !== 401) toast(error.message, "error");
    }
  }

  async function loescheProzess() {
    if (!state.prozessId) return;
    const name = el.prozessname.value.trim() || "ohne Namen";
    if (!window.confirm(`Prozess „${name}“ mit allen Versionen löschen?`)) return;
    try {
      await api(`/api/prozesse/${encodeURIComponent(state.prozessId)}`, { method: "DELETE" });
      await neu({ ohneRueckfrage: true });
      toast(`„${name}“ wurde gelöscht.`, "ok");
      await zeigeRegister();
    } catch (error) {
      if (error.status !== 401) toast(`Löschen fehlgeschlagen: ${error.message}`, "error");
    }
  }

  // Ganze Seite statt Editor; der Editor bleibt im Hintergrund mit allem, was offen ist
  async function zeigeRegister() {
    verlasseLeitstand();
    state.ansicht = "register";
    el.appMain.hidden = true;
    el.registerSeite.hidden = false;
    document.body.classList.add("im-register");
    el.btnRegister.setAttribute("aria-pressed", "true");
    if (!state.bereich) return;
    // Jeder Arbeitsbereich hat sein eigenes Register
    if (!state.register || state.registerFuer !== state.bereich) {
      state.registerFuer = state.bereich;
      state.register = window.PPRegister.erstelle({
        wurzel: el.registerWurzel,
        api: `/api/arbeitsbereiche/${encodeURIComponent(state.bereich)}`,
        prozessLink: (id) => `#p=${encodeURIComponent(id)}`,
        beiNeu: (ordnerId) => neu({ ordnerId }),
        beiAbgemeldet: zeigeLogin,
        karteZusatz: laeufeAnKarte
      });
    }
    try {
      await state.register.laden();
    } catch (error) {
      if (error.status !== 401) toast(`Das Prozessregister konnte nicht geladen werden: ${error.message}`, "error");
    }
  }

  // Läufe des Prozesses im Leitstand, unter der Karte im Prozessregister (nur wenn es welche gibt)
  function laeufeAnKarte(p) {
    const z = p.laeufe;
    if (!z || !z.gesamt) return null;
    const a = document.createElement("a");
    a.className = "karte-laeufe";
    a.href = `#laeufe=${encodeURIComponent(p.id)}`;
    a.textContent = `${z.gesamt} ${z.gesamt === 1 ? "Lauf" : "Läufe"}${z.offen ? `, ${z.offen} offen` : ""}`;
    a.title = `Läufe von „${p.name}“ im Leitstand`;
    return a;
  }

  // ---------- Leitstand (nur lesend, public/leitstand.js) ----------

  const LEITSTAND_HASH = /^#(leitstand|lauf=(.+)|laeufe=(.+))$/;

  async function zeigeLeitstand(treffer) {
    state.ansicht = "leitstand";
    el.appMain.hidden = true;
    el.registerSeite.hidden = true;
    el.leitstandSeite.hidden = false;
    document.body.classList.add("im-register");
    el.btnRegister.setAttribute("aria-pressed", "false");
    if (!state.leitstand) {
      state.leitstand = window.PPLeitstand.erstelle({ wurzel: el.leitstandWurzel, titel: null, api });
    }
    if (treffer[2]) await state.leitstand.lauf(decodeURIComponent(treffer[2]));
    else if (treffer[3]) await state.leitstand.prozess(decodeURIComponent(treffer[3]));
    else await state.leitstand.offene();
  }

  // Beim Wechsel in Register oder Editor: Leitstand ausblenden und seine Adresse entfernen, damit derselbe Link wieder wirkt
  function verlasseLeitstand() {
    el.leitstandSeite.hidden = true;
    if (LEITSTAND_HASH.test(window.location.hash)) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }

  function zeigeEditor() {
    if (state.ansicht === "editor") return;
    verlasseLeitstand();
    state.ansicht = "editor";
    el.registerSeite.hidden = true;
    el.appMain.hidden = false;
    document.body.classList.remove("im-register");
    el.btnRegister.setAttribute("aria-pressed", "false");
    if (state.modeler) state.modeler.get("canvas").resized();
    // Ordner können im Register umbenannt oder gelöscht worden sein
    zeigeProzessAngaben();
  }

  // Karte im Prozessregister (#p=<id>): Prozess im Editor öffnen; true, wenn die Adresse einen Prozess nannte
  async function oeffneAusHash() {
    const leitstand = LEITSTAND_HASH.exec(window.location.hash);
    if (leitstand) {
      await zeigeLeitstand(leitstand);
      return true;
    }
    const treffer = /^#p=(.+)$/.exec(window.location.hash);
    if (!treffer) return false;
    const id = decodeURIComponent(treffer[1]);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    await oeffneProzess(id);
    return true;
  }

  // Leerer neuer Prozess im aktiven Arbeitsbereich, optional gleich in einem Ordner; false, wenn abgebrochen
  async function neu({ ordnerId = null, ohneRueckfrage = false } = {}) {
    if (!ohneRueckfrage && state.dirty && !window.confirm("Ungespeicherte Änderungen gehen verloren. Neu beginnen?")) return false;
    zeigeEditor();
    await importiere(LEER_XML);
    verlaufLeeren();
    if (state.dirty || ohneRueckfrage) modellEntwurfVerwerfen();
    state.prozessId = null;
    state.version = null;
    state.neueste = null;
    state.prozessBereich = null;
    state.letzteErzeugung = null;
    ladeKommentare();
    el.prozessname.value = "";
    el.prozessKurz.value = "";
    el.quelltext.value = "";
    aktualisiereZaehler();
    await zeigeProzessAngaben(ordnerId);
    entwurfSichern();
    speicherSchreiben("pp.prozessId", "");
    el.ergebnis.hidden = true;
    el.leerHinweis.hidden = false;
    setzePanelZu(false);
    setDirty(false);
    return true;
  }

  function oeffneDatei() {
    el.fileInput.value = "";
    el.fileInput.click();
  }

  el.fileInput.addEventListener("change", () => {
    const [datei] = el.fileInput.files || [];
    if (!datei) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        zeigeEditor();
        await importiere(String(reader.result || ""));
        verbergeLeerHinweis();
        verlaufLeeren();
        if (state.dirty) modellEntwurfVerwerfen();
        state.prozessId = null;
        state.version = null;
        state.neueste = null;
        state.prozessBereich = null;
        state.letzteErzeugung = null;
        ladeKommentare();
        el.prozessKurz.value = "";
        aktualisiereZaehler();
        await zeigeProzessAngaben(null);
        const definitions = state.modeler.getDefinitions();
        const prozess = (definitions.rootElements || []).find((r) => r.$type === "bpmn:Process");
        el.prozessname.value = (prozess && prozess.name) || datei.name.replace(/\.(bpmn|xml)$/i, "");
        el.ergebnis.hidden = true;
        setDirty(true);
        toast("Datei geladen. Beim Speichern entsteht ein neuer Prozess.");
      } catch (error) {
        console.error(error);
        toast("Datei konnte nicht geladen werden. Ist es eine gültige BPMN-2.0-Datei?", "error");
      }
    };
    reader.onerror = () => toast("Datei konnte nicht gelesen werden.", "error");
    reader.readAsText(datei);
  });

  async function exportBpmn() {
    try {
      download(await aktuellesXml(), "application/xml;charset=utf-8", dateiname("bpmn"));
    } catch (error) {
      toast("Export fehlgeschlagen.", "error");
    }
  }

  async function exportHandbuch() {
    try {
      const res = await fetch("/api/handbuch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          bpmnXml: await aktuellesXml(),
          name: el.prozessname.value.trim(),
          version: state.prozessId && !state.dirty ? state.version : null
        })
      });
      if (res.status === 401) return zeigeLogin();
      if (!res.ok) {
        const daten = await res.json().catch(() => null);
        throw new Error((daten && daten.fehler) || `Fehler ${res.status}`);
      }
      download(await res.blob(), "application/pdf", dateiname("pdf").replace(/\.pdf$/, "-handbuch.pdf"));
    } catch (error) {
      toast(`Handbuch konnte nicht erstellt werden: ${error.message}`, "error");
    }
  }

  async function exportSvg() {
    try {
      const { svg } = await state.modeler.saveSVG();
      download(svg, "image/svg+xml;charset=utf-8", dateiname("svg"));
    } catch (error) {
      toast("SVG-Export fehlgeschlagen.", "error");
    }
  }

  // ---------- Entwurf laufend sichern ----------

  function aktualisiereZaehler() {
    const n = el.quelltext.value.length;
    el.zaehler.textContent = n ? `(${n.toLocaleString("de-DE")} Zeichen)` : "";
    const k = el.prozessKurz.value.length;
    el.kurzZaehler.textContent = k ? `(${k} von 300)` : "";
  }

  // Angaben ohne Modell (neuer Prozess); für einen gespeicherten Prozess stehen sie in seinem Entwurf
  const entwurfSichern = debounce(() => speicherSchreiben("pp.entwurf", JSON.stringify(angabenFelder())), 400);

  // Name oder Beschreibung geändert: bei einem gespeicherten Prozess ist das eine ungespeicherte Änderung
  function angabenGeaendert() {
    aktualisiereZaehler();
    entwurfSichern();
    if (state.prozessId) setDirty(true);
  }

  function uebernimmFelder(felder) {
    el.prozessname.value = felder.name || "";
    el.quelltext.value = felder.text || "";
    el.prozessKurz.value = felder.kurz || "";
    state.entwurfFelder = felder;
    aktualisiereZaehler();
  }

  function entwurfLaden() {
    try {
      const felder = JSON.parse(speicherLesen("pp.entwurf") || "null");
      if (felder) uebernimmFelder(felder);
    } catch {
      /* ignorieren */
    }
  }

  // ---------- Spracherkennung ----------

  // Eine Spracherkennung, zwei Ziele: die Prozessbeschreibung links oder das Änderungsfeld darunter.
  // Mit Whisper auf dem Server (spracheServer) die Server-Erkennung, sonst die des Browsers.
  function richteSpracheEin(server) {
    const aufServer = server ? window.PPSprache.server() : null;
    const sprache = aufServer && aufServer.istVerfuegbar ? aufServer : window.PPSprache.browser();
    state.sprache = sprache;
    if (!sprache.istVerfuegbar) {
      el.mikro.disabled = true;
      el.befehlMikro.disabled = true;
      el.befehlMikro.title = "Spracherkennung wird von diesem Browser nicht unterstützt.";
      el.mikroStatus.textContent = "Spracherkennung wird von diesem Browser nicht unterstützt. Bitte Chrome verwenden oder den Text eintippen.";
      return;
    }

    const MIKRO_HINWEIS = "Erzähl den Prozess einfach so, wie du ihn jemandem erklären würdest.";
    const zielFeld = () => (state.sprachZiel === "befehl" ? el.befehl : el.quelltext);

    const anzeigen = (aktiv) => {
      const befehl = state.sprachZiel === "befehl";
      el.mikro.classList.toggle("is-aktiv", aktiv && !befehl);
      el.mikro.setAttribute("aria-pressed", String(aktiv && !befehl));
      el.mikroText.textContent = aktiv && !befehl ? "Aufnahme beenden" : "Einsprechen";
      el.befehlMikro.classList.toggle("is-aktiv", aktiv && befehl);
      el.befehlMikro.setAttribute("aria-pressed", String(aktiv && befehl));
      el.mikro.disabled = aktiv && befehl;
      el.befehlMikro.disabled = aktiv && !befehl;
      if (!aktiv) {
        el.mikroStatus.classList.remove("zwischen");
        el.mikroStatus.textContent = MIKRO_HINWEIS;
      }
    };

    // Merkt sich, wo der zuletzt eingesprochene Satz im Zielfeld steht,
    // damit eine verbesserte Fassung ihn ersetzen kann statt ihn zu wiederholen.
    let letzterSatz = null;

    sprache.onFinal = (satz, { ersetzt, abschnitt } = {}) => {
      if (!satz) return;
      const feld = zielFeld();
      if (abschnitt) {
        // Server-Erkennung: Abschnitte enden oft mitten im Satz, deshalb kein Großbuchstabe und kein Punkt von der App
        feld.value = window.PPSprache.haengeAbschnittAn(feld.value, satz);
        letzterSatz = null;
      } else {
        satzEinfuegen(feld, satz, ersetzt);
      }
      if (feld === el.quelltext) {
        angabenGeaendert();
      }
      feld.scrollTop = feld.scrollHeight;
    };

    // Browser-Erkennung: ganze Sätze, eine verbesserte Fassung ersetzt den letzten Satz
    function satzEinfuegen(feld, satz, ersetzt) {
      const text = satz.charAt(0).toUpperCase() + satz.slice(1);
      const mitPunkt = `${text}${/[.!?]$/.test(text) ? "" : "."}`;
      const aktuell = feld.value;
      const unveraendert = letzterSatz && aktuell.length === letzterSatz.ende;
      if (ersetzt && unveraendert) {
        feld.value = aktuell.slice(0, letzterSatz.start) + mitPunkt;
        letzterSatz = { start: letzterSatz.start, ende: feld.value.length };
      } else {
        const trenner = aktuell && !/\s$/.test(aktuell) ? " " : "";
        const start = aktuell.length + trenner.length;
        feld.value = `${aktuell}${trenner}${mitPunkt}`;
        letzterSatz = { start, ende: feld.value.length };
      }
    }

    sprache.onZwischen = (zwischen) => {
      if (!sprache.aktiv) return;
      if (state.sprachZiel === "befehl") {
        el.befehlFortschritt.hidden = false;
        el.befehlFortschritt.textContent = zwischen ? `„${zwischen}“` : "Ich höre zu … Zum Ausführen das Mikrofon erneut drücken.";
        return;
      }
      el.mikroStatus.classList.toggle("zwischen", Boolean(zwischen));
      el.mikroStatus.textContent = zwischen || "Ich höre zu …";
    };
    sprache.onStatus = (status) => {
      if (status.gestartet) {
        anzeigen(true);
        if (state.sprachZiel === "befehl") {
          el.befehlFortschritt.hidden = false;
          el.befehlFortschritt.textContent = "Ich höre zu … Zum Ausführen das Mikrofon erneut drücken.";
        } else {
          el.mikroStatus.textContent = "Ich höre zu …";
        }
      }
      if (status.hinweis) {
        // Aufnahme beendet, der letzte Abschnitt wird noch verschriftet
        anzeigen(false);
        el.mikro.disabled = true;
        el.befehlMikro.disabled = true;
        if (state.sprachZiel === "befehl") {
          el.befehlFortschritt.hidden = false;
          el.befehlFortschritt.textContent = status.hinweis;
        } else {
          el.mikroStatus.textContent = status.hinweis;
        }
      }
      if (status.fehler) {
        toast(status.fehler, "error");
        if (!sprache.aktiv && !sprache.beschaeftigt) anzeigen(false);
      }
      if (status.beendet) {
        anzeigen(false);
        if (state.sprachZiel === "befehl" && !state.kiLaeuft) el.befehlFortschritt.hidden = true;
        // Befehl erst ausführen, wenn die Erkennung den letzten Satz geliefert hat
        if (state.befehlNachStopp) {
          state.befehlNachStopp = false;
          if (el.befehl.value.trim()) befehlAusfuehren();
        }
        if (state.erzeugenNachStopp) {
          state.erzeugenNachStopp = false;
          modellErzeugen();
        }
      }
    };

    const starte = (ziel) => {
      state.sprachZiel = ziel;
      state.befehlNachStopp = false;
      state.erzeugenNachStopp = false;
      letzterSatz = null;
      sprache.start();
    };

    el.mikro.addEventListener("click", () => {
      if (sprache.aktiv) {
        sprache.stop();
        if (!sprache.beschaeftigt) anzeigen(false);
      } else {
        starte("quelltext");
      }
    });

    el.befehlMikro.addEventListener("click", () => {
      if (sprache.aktiv) {
        state.befehlNachStopp = state.sprachZiel === "befehl";
        sprache.stop();
      } else if (!state.kiLaeuft) {
        starte("befehl");
      }
    });
  }

  // ---------- Anmeldung ----------

  function zeigeLogin() {
    if (!el.dialogLogin.open) {
      el.loginFehler.hidden = true;
      el.dialogLogin.showModal();
      el.loginPasswort.focus();
    }
  }

  el.formLogin.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const anmeldung = await api("/api/anmelden", { method: "POST", body: { passwort: el.loginPasswort.value } });
      el.loginPasswort.value = "";
      el.dialogLogin.close();
      if (await nachAnmeldung(anmeldung.konto)) return;
      if (await oeffneAusAdresse() || await oeffneAusHash()) return;
      await oeffneZuletzt();
    } catch (error) {
      el.loginFehler.textContent = error.message;
      el.loginFehler.hidden = false;
    }
  });
  el.dialogLogin.addEventListener("cancel", (event) => event.preventDefault());

  async function ladeModelle() {
    const modelle = await api("/api/modelle");
    const gewaehlt = speicherLesen("pp.modell");
    el.modell.replaceChildren(...modelle.map((m) => {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = m.label;
      return o;
    }));
    if (gewaehlt && modelle.some((m) => m.id === gewaehlt)) el.modell.value = gewaehlt;
  }

  // Liefert true, wenn es gleich zum Chat weitergeht
  async function nachAnmeldung(konto) {
    if (adresse.get("weiter") === "chat") {
      window.location.replace("/chat/");
      return true;
    }
    $("btn-abmelden").title = konto ? `Abmelden (angemeldet als ${konto})` : "Abmelden";
    await Promise.all([ladeModelle(), ladeBereiche()]);
    aktualisiereVorschlagZahl();
    return false;
  }

  // Öffnet den Prozess aus dem Chat und wählt die Fundstelle aus; true, wenn die Adresse einen Prozess nannte
  async function oeffneAusAdresse() {
    const id = adresse.get("prozess");
    const elementId = adresse.get("element");
    if (!id) return false;
    adresse.delete("prozess");
    adresse.delete("element");
    window.history.replaceState(null, "", window.location.pathname);
    await oeffneProzess(id);
    if (elementId && id === state.prozessId) springeZu(elementId);
    return true;
  }

  // ---------- Start ----------

  async function start() {
    // Links aus dem Chat öffnen dieses Fenster statt eines zweiten Editors
    if (!window.name) window.name = "prozesspilot";
    // Entwürfe zu gespeicherten Prozessen liest erst ladeProzess, nach dem Vergleich mit dem Server.
    // Hier nur der Entwurf eines neuen Prozesses; vor dem ersten setDirty(false) lesen, das ihn sonst verwirft
    uebernimmAltenEntwurf();
    const modellEntwurf = modellEntwurfLesen(null);
    baueModeButtons();
    baueWissenFelder();
    setzePanelZu(speicherLesen("pp.panelZu") === "1");
    await erstelleModeler(state.mode, LEER_XML);
    setDirty(false);
    entwurfLaden();
    if (modellEntwurf) {
      try {
        await importiere(modellEntwurf.xml);
        verbergeLeerHinweis();
        uebernimmFelder(modellEntwurf.felder || {});
        setDirty(true);
        toast("Ungespeichertes Modell eines neuen Prozesses wiederhergestellt.", "ok");
      } catch (error) {
        console.error(error);
        await importiere(LEER_XML);
        setDirty(false);
      }
    }

    $("btn-erzeugen").addEventListener("click", modellErzeugen);
    $("btn-speichern").addEventListener("click", speichern);
    el.btnRegister.addEventListener("click", () => (state.ansicht === "register" ? zeigeEditor() : zeigeRegister()));
    // Gleicher Link wie die aktuelle Adresse löst kein hashchange aus: dann direkt neu laden
    for (const id of ["btn-leitstand", "btn-leitstand-offene"]) {
      $(id).addEventListener("click", (event) => {
        if (window.location.hash === "#leitstand") {
          event.preventDefault();
          zeigeLeitstand(LEITSTAND_HASH.exec("#leitstand"));
        }
      });
    }
    $("btn-zum-editor").addEventListener("click", zeigeEditor);
    $("btn-zum-register").addEventListener("click", zeigeRegister);
    $("btn-neu").addEventListener("click", () => neu());
    $("btn-oeffnen").addEventListener("click", oeffneDatei);
    $("btn-export").addEventListener("click", exportBpmn);
    $("btn-svg").addEventListener("click", exportSvg);
    $("btn-handbuch").addEventListener("click", exportHandbuch);
    $("btn-vorschlaege").addEventListener("click", zeigeVorschlaege);
    $("btn-kommentar").addEventListener("click", kommentarAbschicken);
    el.btnVersion.addEventListener("click", zeigeVersionen);
    el.versionWiederherstellen.addEventListener("click", () => versionWiederherstellen(state.version));
    $("btn-version-neueste").addEventListener("click", neuesteLaden);
    el.dialogVersionen.querySelector("[data-close]").addEventListener("click", () => el.dialogVersionen.close());
    // Zurück im Fenster: hat inzwischen jemand anderes gespeichert, etwa Claude über MCP?
    window.addEventListener("focus", pruefeNeueste);
    el.dialogVorschlaege.querySelector("[data-close]").addEventListener("click", () => el.dialogVorschlaege.close());
    $("btn-selbst-zeichnen").addEventListener("click", verbergeLeerHinweis);
    $("btn-element-schliessen").addEventListener("click", () => state.modeler.get("selection").select([]));
    el.befehlAusfuehren.addEventListener("click", befehlAusfuehren);
    el.befehl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        befehlAusfuehren();
      }
    });
    el.rueckgaengig.addEventListener("click", rueckgaengig);
    el.bezugWeg.addEventListener("click", bezugEntfernen);
    el.panelZu.addEventListener("click", () => panelUmschalten(true));
    el.panelAuf.addEventListener("click", () => panelUmschalten(false));
    $("btn-abmelden").addEventListener("click", async () => {
      await api("/api/abmelden", { method: "POST" }).catch(() => {});
      zeigeLogin();
    });
    window.addEventListener("hashchange", oeffneAusHash);
    el.prozessKurz.addEventListener("input", () => {
      aktualisiereZaehler();
      entwurfSichern();
      setDirty(true);
    });
    el.prozessOrdner.addEventListener("change", () => {
      entwurfSichern();
      setDirty(true);
    });
    el.prozessBereich.addEventListener("change", verschiebeInBereich);
    el.prozessLoeschen.addEventListener("click", loescheProzess);
    el.arbeitsbereich.addEventListener("change", () => waehleBereich(el.arbeitsbereich.value));
    $("btn-bereich-neu").addEventListener("click", bereichAnlegen);
    $("btn-bereich-umbenennen").addEventListener("click", bereichUmbenennen);
    el.elementName.addEventListener("input", uebernehmeName);
    el.elementBeschreibung.addEventListener("input", uebernehmeBeschreibung);
    el.quelltext.addEventListener("input", angabenGeaendert);
    el.prozessname.addEventListener("input", angabenGeaendert);
    el.modell.addEventListener("change", () => speicherSchreiben("pp.modell", el.modell.value));

    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        speichern();
      }
    });
    window.addEventListener("beforeunload", (event) => {
      if (state.dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    window.addEventListener("resize", () => state.modeler && state.modeler.get("canvas").resized());

    let sitzung = null;
    try {
      sitzung = await api("/api/sitzung");
    } catch (error) {
      toast(error.message, "error");
    }
    richteSpracheEin(Boolean(sitzung && sitzung.spracheServer));
    if (!sitzung) return;
    try {
      if (!sitzung.passwortGesetzt) {
        toast("Auf dem Server ist noch kein Passwort hinterlegt (APP_PASSWORD).", "error");
        return;
      }
      if (!sitzung.angemeldet) {
        zeigeLogin();
        return;
      }
      if (await nachAnmeldung(sitzung.konto)) return;
      if (await oeffneAusAdresse()) return;
      if (await oeffneAusHash()) return;
      await oeffneZuletzt();
    } catch (error) {
      if (error.status !== 401) toast(error.message, "error");
    }
  }

  start();
})();
