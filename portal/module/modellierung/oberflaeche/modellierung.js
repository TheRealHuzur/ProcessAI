// Modul Modellierung im Kundenportal: Prozessregister (Start) und Editor auf einer Seite.
// Adresse: #p=<id> öffnet einen Prozess, #neu oder #neu=<ordnerId> legt einen an, sonst Register.
(function () {
  "use strict";

  const API = "/api/m/modellierung";
  const { api, zeigeMeldung } = window.Portal;
  const $ = (id) => document.getElementById(id);

  const vorlage = $("vorlage-prozess").content.cloneNode(true);
  const prozessFelder = vorlage.firstElementChild;
  const feld = {
    name: vorlage.getElementById("prozess-name"),
    beschreibung: vorlage.getElementById("prozess-beschreibung"),
    zaehler: vorlage.getElementById("prozess-zaehler"),
    ordner: vorlage.getElementById("prozess-ordner"),
    loeschen: vorlage.getElementById("btn-loeschen")
  };

  const zustand = { prozessId: null, ansicht: null, hash: "", hashIgnorieren: false };

  // ---------- Meldungen ----------
  let meldungTimer = null;
  function meldung(text, art = "fehler") {
    clearTimeout(meldungTimer);
    zeigeMeldung($("meldung"), text, art);
    if (text) meldungTimer = setTimeout(() => zeigeMeldung($("meldung"), ""), art === "ok" ? 3500 : 8000);
  }
  $("meldung").addEventListener("click", () => meldung(""));

  const zurAnmeldung = () => {
    location.href = "/";
  };

  // ---------- Bausteine ----------
  const af = window.PPArbeitsflaeche.erstelle({
    flaeche: $("flaeche"),
    seitenfeld: $("seitenfeld"),
    prozessInhalt: prozessFelder,
    modusLeiste: $("modi"),
    entwurfSchluessel: "pp.portal.modellierung.entwurf",
    entwurfKontext: () => ({ prozessId: zustand.prozessId, name: feld.name.value, beschreibung: feld.beschreibung.value, ordnerId: feld.ordner.value || null }),
    meldung
  });

  const register = window.PPRegister.erstelle({
    wurzel: $("register"),
    api: API,
    maxTiefe: 3,
    prozessLink: (id) => `#p=${encodeURIComponent(id)}`,
    beiNeu: (ordnerId) => {
      location.hash = ordnerId ? `neu=${encodeURIComponent(ordnerId)}` : "neu";
    },
    beiAbgemeldet: zurAnmeldung
  });

  function zeigeTitel() {
    $("editor-titel").textContent = feld.name.value.trim() || "Neuer Prozess";
    document.title = `${feld.name.value.trim() || "Neuer Prozess"} · Modellierung · ProzessPilot`;
  }

  function zaehle() {
    feld.zaehler.textContent = `${feld.beschreibung.value.length} von 300 Zeichen`;
  }

  // Auswahl der Ordner in Baumreihenfolge, jeweils mit ganzem Pfad
  function fuelleOrdnerAuswahl(gewaehlt) {
    const optionen = [new Option("Prozessregister (oberste Ebene)", "")];
    const pfad = [];
    for (const o of window.PPRegister.ordnerMitTiefe(register.daten().ordner)) {
      pfad.length = o.tiefe - 1;
      pfad.push(o.name);
      optionen.push(new Option(pfad.join(" › "), o.id));
    }
    feld.ordner.replaceChildren(...optionen);
    feld.ordner.value = gewaehlt || "";
  }

  feld.name.addEventListener("input", () => {
    zeigeTitel();
    af.markiereGeaendert();
  });
  feld.beschreibung.addEventListener("input", () => {
    zaehle();
    af.markiereGeaendert();
  });
  feld.ordner.addEventListener("change", () => af.markiereGeaendert());

  // ---------- Ansichten ----------
  function zeigeAnsicht(ansicht) {
    zustand.ansicht = ansicht;
    $("ansicht-register").hidden = ansicht !== "register";
    $("ansicht-editor").hidden = ansicht !== "editor";
    document.body.classList.toggle("mo-im-editor", ansicht === "editor");
    // In der Kopfzeile ist „Prozessregister“ unterstrichen, solange es die aktuelle Seite ist
    if (ansicht === "register") $("link-register").setAttribute("aria-current", "page");
    else $("link-register").removeAttribute("aria-current");
    schliesseExport();
    if (ansicht === "register") document.title = "Prozessregister · Modellierung · ProzessPilot";
  }

  async function zeigeRegister() {
    zustand.prozessId = null;
    zeigeAnsicht("register");
    try {
      await register.laden();
    } catch (error) {
      meldung(`Das Prozessregister konnte nicht geladen werden: ${error.message}`);
    }
  }

  // Ungesicherter Entwurf aus dem Browser für diesen Prozess (oder für einen neuen)?
  function entwurfAnbieten(prozessId) {
    const e = af.entwurfLesen();
    if (!e || (e.prozessId || null) !== (prozessId || null)) return null;
    const zeit = window.Portal.datum(e.zeit);
    if (window.confirm(`Es gibt ungespeicherte Änderungen vom ${zeit}. Wiederherstellen?`)) return e;
    af.entwurfVerwerfen();
    return null;
  }

  async function oeffneEditor({ prozessId = null, ordnerId = null }) {
    try {
      await register.laden();
      let prozess = { id: null, name: "", beschreibung: "", ordnerId, version: 0, bpmnXml: "" };
      if (prozessId) prozess = (await api(`${API}/prozesse/${encodeURIComponent(prozessId)}`)).prozess;
      zeigeAnsicht("editor");
      zustand.prozessId = prozess.id;
      const entwurf = entwurfAnbieten(prozess.id);
      const quelle = entwurf || prozess;
      feld.name.value = quelle.name || "";
      feld.beschreibung.value = quelle.beschreibung || "";
      fuelleOrdnerAuswahl(quelle.ordnerId);
      feld.loeschen.hidden = !prozess.id;
      zaehle();
      zeigeTitel();
      if (entwurf) {
        await af.laden(entwurf.xml);
        af.markiereGeaendert();
      } else if (prozess.bpmnXml) {
        await af.laden(prozess.bpmnXml);
      } else {
        await af.neu();
      }
      af.auswahlAufheben();
      if (!prozess.id) feld.name.focus();
    } catch (error) {
      if (error.status === 401 || error.status === 403) return zurAnmeldung();
      meldung(error.status === 404 ? "Der Prozess wurde nicht gefunden." : `Der Prozess konnte nicht geöffnet werden: ${error.message}`);
      geheZu("");
    }
  }

  // ---------- Adresse ----------
  function geheZu(hash) {
    zustand.hashIgnorieren = true;
    history.replaceState(null, "", hash ? `#${hash}` : location.pathname);
    zustand.hash = hash;
    zustand.hashIgnorieren = false;
    folgeAdresse();
  }

  function folgeAdresse() {
    const hash = location.hash.replace(/^#/, "");
    zustand.hash = hash;
    const p = hash.match(/^p=(.+)$/);
    const neu = hash.match(/^neu(?:=(.+))?$/);
    if (p) return oeffneEditor({ prozessId: decodeURIComponent(p[1]) });
    if (neu) return oeffneEditor({ ordnerId: neu[1] ? decodeURIComponent(neu[1]) : null });
    return zeigeRegister();
  }

  window.addEventListener("hashchange", () => {
    if (zustand.hashIgnorieren) return;
    const neu = location.hash.replace(/^#/, "");
    if (zustand.ansicht === "editor" && af.istGeaendert() && neu !== zustand.hash) {
      if (!window.confirm("Ungespeicherte Änderungen verwerfen?")) {
        zustand.hashIgnorieren = true;
        history.pushState(null, "", zustand.hash ? `#${zustand.hash}` : location.pathname);
        zustand.hashIgnorieren = false;
        return;
      }
      af.entwurfVerwerfen();
      af.gespeichert();
    }
    folgeAdresse();
  });

  $("link-register").addEventListener("click", (event) => {
    event.preventDefault();
    // Der Wechsel der Adresse löst hashchange aus; dort wird bei ungespeicherten Änderungen gefragt
    if (zustand.ansicht !== "register") location.hash = "";
  });

  // ---------- Menü Export ----------
  const exportKnopf = $("btn-export");
  const exportListe = $("export-liste");
  const exportEintraege = () => [...exportListe.querySelectorAll('[role="menuitem"]')];

  function oeffneExport() {
    exportListe.hidden = false;
    exportKnopf.setAttribute("aria-expanded", "true");
    exportEintraege()[0].focus();
  }

  function schliesseExport(fokusZurueck = false) {
    if (exportListe.hidden) return;
    exportListe.hidden = true;
    exportKnopf.setAttribute("aria-expanded", "false");
    if (fokusZurueck) exportKnopf.focus();
  }

  exportKnopf.addEventListener("click", () => (exportListe.hidden ? oeffneExport() : schliesseExport()));
  exportKnopf.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      oeffneExport();
    }
  });
  exportListe.addEventListener("keydown", (event) => {
    const eintraege = exportEintraege();
    const i = eintraege.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      schliesseExport(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const schritt = event.key === "ArrowDown" ? 1 : -1;
      eintraege[(i + schritt + eintraege.length) % eintraege.length].focus();
    } else if (event.key === "Tab") {
      schliesseExport();
    }
  });
  document.addEventListener("click", (event) => {
    if (!$("menue-export").contains(event.target)) schliesseExport();
  });

  // ---------- Speichern, Handbuch, Export, Löschen ----------
  async function speichern() {
    const name = feld.name.value.trim();
    if (!name) {
      af.auswahlAufheben();
      feld.name.focus();
      return meldung("Bitte geben Sie dem Prozess einen Namen.");
    }
    const knopf = $("btn-speichern");
    knopf.disabled = true;
    try {
      const { prozess } = await api(`${API}/prozesse`, {
        method: "POST",
        body: { prozessId: zustand.prozessId, name, beschreibung: feld.beschreibung.value, ordnerId: feld.ordner.value || null, bpmnXml: await af.xml() }
      });
      const warNeu = !zustand.prozessId;
      zustand.prozessId = prozess.id;
      feld.loeschen.hidden = false;
      af.gespeichert();
      if (warNeu) {
        zustand.hash = `p=${encodeURIComponent(prozess.id)}`;
        history.replaceState(null, "", `#${zustand.hash}`);
      }
      meldung(`Gespeichert als Version ${prozess.version}.`, "ok");
    } catch (error) {
      if (error.status === 401 || error.status === 403) return zurAnmeldung();
      meldung(`Speichern fehlgeschlagen: ${error.message}`);
    } finally {
      knopf.disabled = false;
    }
  }

  async function handbuch() {
    if (!zustand.prozessId || af.istGeaendert()) {
      return meldung("Bitte speichern Sie zuerst. Das Handbuch entsteht aus dem gespeicherten Stand.");
    }
    const knopf = $("btn-handbuch");
    knopf.disabled = true;
    try {
      const res = await fetch(`${API}/prozesse/${encodeURIComponent(zustand.prozessId)}/handbuch`, { credentials: "same-origin" });
      if (res.status === 401 || res.status === 403) return zurAnmeldung();
      if (!res.ok) {
        const daten = await res.json().catch(() => ({}));
        throw new Error(daten.fehler || `Fehler ${res.status}`);
      }
      af.herunterladen(await res.blob(), "application/pdf", af.dateiname(feld.name.value, "pdf").replace(/\.pdf$/, "-handbuch.pdf"));
    } catch (error) {
      meldung(`Das Handbuch konnte nicht erstellt werden: ${error.message}`);
    } finally {
      knopf.disabled = false;
    }
  }

  async function loeschen() {
    if (!zustand.prozessId) return;
    if (!window.confirm(`Prozess „${feld.name.value.trim() || "ohne Namen"}“ löschen?`)) return;
    try {
      await api(`${API}/prozesse/${encodeURIComponent(zustand.prozessId)}`, { method: "DELETE" });
      af.entwurfVerwerfen();
      af.gespeichert();
      meldung("Der Prozess wurde gelöscht.", "ok");
      geheZu("");
    } catch (error) {
      if (error.status === 401 || error.status === 403) return zurAnmeldung();
      meldung(`Löschen fehlgeschlagen: ${error.message}`);
    }
  }

  $("btn-speichern").addEventListener("click", speichern);
  $("btn-handbuch").addEventListener("click", handbuch);
  $("btn-bpmn").addEventListener("click", () => {
    schliesseExport(true);
    af.exportBpmn(feld.name.value).catch(() => meldung("Export fehlgeschlagen."));
  });
  $("btn-svg").addEventListener("click", () => {
    schliesseExport(true);
    af.exportSvg(feld.name.value).catch(() => meldung("Export fehlgeschlagen."));
  });
  feld.loeschen.addEventListener("click", loeschen);

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && zustand.ansicht === "editor") {
      event.preventDefault();
      speichern();
    }
  });

  window.addEventListener("beforeunload", (event) => {
    if (zustand.ansicht === "editor" && af.istGeaendert()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  // Übersicht und Abmelden: vorher nach ungespeicherten Änderungen fragen
  const verlassenOk = () => zustand.ansicht !== "editor" || !af.istGeaendert() || window.confirm("Ungespeicherte Änderungen verwerfen?");
  $("link-uebersicht").addEventListener("click", (event) => {
    if (!verlassenOk()) return event.preventDefault();
    af.gespeichert();
  });
  $("btn-abmelden").addEventListener("click", () => {
    if (!verlassenOk()) return;
    af.gespeichert();
    window.Portal.abmelden();
  });

  // ---------- Start ----------
  (async function start() {
    try {
      const sitzung = await api("/api/sitzung");
      if (!sitzung.angemeldet) return zurAnmeldung();
      $("mandant-name").textContent = sitzung.mandant.name;
    } catch {
      return zurAnmeldung();
    }
    folgeAdresse();
  })();
})();
