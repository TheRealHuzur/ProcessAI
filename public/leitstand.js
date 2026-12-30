// ProzessPilot Atelier: Leitstand, nur lesend. Geschrieben wird über Claude (MCP).
// Drei Ansichten: offene Läufe aller Arbeitsbereiche (#leitstand), Läufe eines Prozesses (#laeufe=<prozess-id>),
// ein Lauf mit Prozessmodell (lauf-modell.js), Wartepunkten und Verlauf (#lauf=<lauf-id>). Daten von /api/leitstand (hinter der Passwortsperre).
//
//   const ls = PPLeitstand.erstelle({ wurzel, titel, api });   api(pfad) wie in app.js (meldet 401 selbst)
//   await ls.offene(); await ls.prozess(id); await ls.lauf(id);
(function (global) {
  "use strict";

  const STAND_NAMEN = { laeuft: "läuft", wartet: "wartet", abgeschlossen: "abgeschlossen", abgebrochen: "abgebrochen" };
  const ERGEBNIS_NAMEN = { eingetroffen: "eingetroffen", fristablauf: "Frist abgelaufen", entfallen: "entfallen" };

  function knoten(tag, attribute = {}, ...kinder) {
    const k = document.createElement(tag);
    for (const [name, wert] of Object.entries(attribute)) {
      if (wert === undefined || wert === null || wert === false) continue;
      if (name === "text") k.textContent = wert;
      else if (name.startsWith("on")) k.addEventListener(name.slice(2), wert);
      else k.setAttribute(name, wert === true ? "" : wert);
    }
    for (const kind of kinder.flat()) if (kind !== null && kind !== undefined && kind !== false) k.append(kind);
    return k;
  }

  const tagFormat = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
  const zeitFormat = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  // Frist als Tag (JJJJ-MM-TT) ohne Zeitzonenverschiebung
  function fristText(tag) {
    const [j, m, t] = String(tag || "").split("-");
    return j ? `${t}.${m}.${j}` : "";
  }

  // Nachgetragen als Tag gespeichert (12:00 UTC): nur den Tag zeigen, sonst Tag und Uhrzeit
  function zeitText(iso, { nachgetragen = false } = {}) {
    if (!iso) return "";
    const d = new Date(iso);
    if (nachgetragen && /T12:00:00\.000Z$/.test(iso)) return tagFormat.format(d);
    return zeitFormat.format(d);
  }

  const tagText = (iso) => (iso ? tagFormat.format(new Date(iso)) : "");

  const laufLink = (l) => knoten("a", { href: `#lauf=${encodeURIComponent(l.lauf_id)}`, class: "ls-lauf-nr", text: l.lauf });
  const prozessLink = (id, name) => knoten("a", { href: `#laeufe=${encodeURIComponent(id)}`, text: name || "Prozess" });

  function standMarke(stand) {
    return knoten("span", { class: `ls-stand ls-stand--${stand}`, text: STAND_NAMEN[stand] || stand });
  }

  function bezuegeListe(bezuege) {
    if (!bezuege || !bezuege.length) return knoten("span", { class: "ls-leer", text: "keine" });
    return knoten("span", { class: "ls-bezuege" }, bezuege.map((b) => knoten("span", { class: "ls-bezug", title: b.art }, knoten("span", { class: "ls-bezug-art", text: b.art }), " ", b.wert)));
  }

  function fristMarke(frist, faellig) {
    if (!frist) return knoten("span", { class: "ls-leer", text: "ohne Frist" });
    return knoten("span", { class: `ls-frist${faellig ? " ls-frist--faellig" : ""}`, title: faellig ? "Frist erreicht" : null, text: fristText(frist) });
  }

  // Zelle mit Beschriftung für die schmale Ansicht (Tabelle wird dort zu Karten)
  const zelle = (label, ...inhalt) => knoten("td", { "data-label": label }, knoten("div", { class: "ls-zelle" }, ...inhalt));

  function erstelle({ wurzel, titel, api }) {
    let laufNr = 0;
    let modell = null;

    function setze(ueberschrift, ...inhalt) {
      if (modell) modell.abbauen();
      modell = null;
      if (titel) titel.textContent = ueberschrift;
      wurzel.replaceChildren(...inhalt.filter(Boolean));
      wurzel.scrollTop = 0;
    }

    async function lade(pfad) {
      const nr = ++laufNr;
      wurzel.setAttribute("aria-busy", "true");
      try {
        const daten = await api(pfad);
        return nr === laufNr ? daten : null;
      } catch (error) {
        if (nr !== laufNr) return null;
        if (error.status !== 401) setze("Leitstand", knoten("p", { class: "ls-fehler", text: error.status === 404 ? "Nicht gefunden. Vielleicht ist der Link veraltet." : `Der Leitstand konnte nicht geladen werden: ${error.message}` }));
        return null;
      } finally {
        if (nr === laufNr) wurzel.removeAttribute("aria-busy");
      }
    }

    // ---------- Offene Läufe ----------

    function wartetAuf(l) {
      if (!l.wartet_auf.length) return knoten("span", { class: "ls-leer", text: "–" });
      return knoten("ul", { class: "ls-warte-liste" }, l.wartet_auf.map((w) => knoten("li", {}, w.worauf)));
    }

    function fristen(l) {
      if (!l.wartet_auf.length) return knoten("span", { class: "ls-leer", text: "–" });
      return knoten("ul", { class: "ls-warte-liste" }, l.wartet_auf.map((w) => knoten("li", {}, fristMarke(w.frist, w.faellig))));
    }

    // Wartet der Lauf, steht er an seinen Wartestellen; sonst am Element des letzten Eintrags
    function stelle(l) {
      const orte = l.stand === "wartet" && l.wartet_auf.length
        ? [...new Set(l.wartet_auf.map((w) => w.element))]
        : l.stelle ? [l.stelle.element] : [];
      return knoten("span", { class: "ls-stelle" }, standMarke(l.stand), orte.map((o) => knoten("span", { class: "ls-stelle-element", text: o })));
    }

    function offeneZeile(l, { ebene = 0 } = {}) {
      return knoten("tr", { class: ebene ? "ls-zeile ls-zeile--aufruf" : "ls-zeile" },
        zelle("Lauf", ebene ? knoten("span", { class: "ls-einzug", "aria-hidden": "true", text: "↳" }) : null, laufLink(l)),
        zelle("Prozess", prozessLink(l.prozess_id, l.prozess), ebene && l.aufgerufen_von ? knoten("span", { class: "ls-klein", text: `aufgerufen an „${l.aufgerufen_von.schritt}“` }) : null),
        zelle("Auftrag", l.auftrag),
        zelle("Bezüge", bezuegeListe(l.bezuege)),
        zelle("Wo er steht", stelle(l)),
        zelle("Wartet auf", wartetAuf(l)),
        zelle("Frist", fristen(l)),
        zelle("Letzter Eintrag", tagText(l.letzter_eintrag)));
    }

    async function offene() {
      const daten = await lade("/api/leitstand/laeufe");
      if (!daten) return;
      const laeufe = daten.laeufe;
      const offenIds = new Set(laeufe.map((l) => l.lauf_id));
      const kinder = new Map();
      for (const l of laeufe) {
        const eltern = l.aufgerufen_von && l.aufgerufen_von.lauf_id;
        if (eltern && offenIds.has(eltern)) {
          if (!kinder.has(eltern)) kinder.set(eltern, []);
          kinder.get(eltern).push(l);
        }
      }
      // Aufgerufene Läufe stehen unter ihrem aufrufenden, nicht als eigene Zeile
      const zeilen = [];
      const haenge = (l, ebene) => {
        zeilen.push(offeneZeile(l, { ebene }));
        for (const k of kinder.get(l.lauf_id) || []) haenge(k, ebene + 1);
      };
      for (const l of laeufe) {
        const eltern = l.aufgerufen_von && l.aufgerufen_von.lauf_id;
        if (!eltern || !offenIds.has(eltern)) haenge(l, 0);
      }
      const faellig = laeufe.reduce((n, l) => n + l.wartet_auf.filter((w) => w.faellig).length, 0);
      setze("Leitstand",
        knoten("div", { class: "ls-kopfzeile" },
          knoten("h2", { class: "ls-titel", text: "Offene Läufe" }),
          knoten("p", { class: "ls-erklaerung", text: `${laeufe.length} offen in allen Arbeitsbereichen${faellig ? `, ${faellig} Frist${faellig === 1 ? "" : "en"} erreicht` : ""}. Der Leitstand führt Buch; Läufe trägt Claude ein. Die Läufe eines Prozesses, auch abgeschlossene, stehen an seiner Karte im Prozessregister.` })),
        laeufe.length
          ? knoten("table", { class: "ls-tabelle" },
            knoten("thead", {}, knoten("tr", {}, ["Lauf", "Prozess", "Auftrag", "Bezüge", "Wo er steht", "Wartet auf", "Frist", "Letzter Eintrag"].map((t) => knoten("th", { scope: "col", text: t })))),
            knoten("tbody", {}, zeilen))
          : knoten("p", { class: "ls-leer-hinweis", text: "Keine offenen Läufe." }));
    }

    // ---------- Läufe eines Prozesses ----------

    function ergebnis(l) {
      if (l.stand === "abgeschlossen" && l.abschluss) {
        return knoten("span", {}, l.abschluss.endereignis, knoten("span", { class: "ls-klein", text: l.abschluss.ohne_korrektur ? "ohne Korrektur" : "mit Korrektur" }));
      }
      if (l.stand === "abgebrochen" && l.abbruch) return knoten("span", { class: "ls-klein", text: l.abbruch.grund });
      return wartetAuf(l);
    }

    async function prozess(id) {
      const daten = await lade(`/api/leitstand/prozesse/${encodeURIComponent(id)}/laeufe`);
      if (!daten) return;
      const zeilen = daten.laeufe.map((l) => knoten("tr", { class: "ls-zeile" },
        zelle("Lauf", laufLink(l)),
        zelle("Stand", stelle(l)),
        zelle("Auftrag", l.auftrag, l.aufgerufen_von ? knoten("span", { class: "ls-klein" }, "aufgerufen von ", laufLink({ lauf_id: l.aufgerufen_von.lauf_id, lauf: l.aufgerufen_von.lauf }), ` (${l.aufgerufen_von.prozess})`) : null),
        zelle("Bezüge", bezuegeListe(l.bezuege)),
        zelle("Begonnen", tagText(l.begonnen)),
        zelle("Letzter Eintrag", tagText(l.letzter_eintrag)),
        zelle("Ergebnis oder wartet auf", ergebnis(l))));
      setze("Leitstand",
        knoten("div", { class: "ls-kopfzeile" },
          knoten("h2", { class: "ls-titel", text: `Läufe: ${daten.prozess || "Prozess"}` }),
          knoten("p", { class: "ls-erklaerung" },
            `${daten.gesamt} Lauf${daten.gesamt === 1 ? "" : "e"}, neueste zuerst${daten.gesamt > daten.laeufe.length ? ` (die ${daten.laeufe.length} neuesten)` : ""}. `,
            daten.prozess_geloescht ? "Der Prozess ist gelöscht, seine Läufe bleiben." : knoten("a", { href: `#p=${encodeURIComponent(daten.prozess_id)}`, text: "Prozess im Editor öffnen" }))),
        daten.laeufe.length
          ? knoten("table", { class: "ls-tabelle" },
            knoten("thead", {}, knoten("tr", {}, ["Lauf", "Stand", "Auftrag", "Bezüge", "Begonnen", "Letzter Eintrag", "Ergebnis oder wartet auf"].map((t) => knoten("th", { scope: "col", text: t })))),
            knoten("tbody", {}, zeilen))
          : knoten("p", { class: "ls-leer-hinweis", text: "Für diesen Prozess gibt es noch keine Läufe." }));
    }

    // ---------- Ein Lauf ----------

    function angabe(name, ...wert) {
      return [knoten("dt", { text: name }), knoten("dd", {}, ...wert)];
    }

    function wartepunktKarte(w) {
      const offen = w.status === "offen";
      return knoten("li", { class: `ls-wartepunkt${offen ? "" : " ls-wartepunkt--zu"}` },
        knoten("div", { class: "ls-wartepunkt-kopf" },
          knoten("strong", { text: w.worauf }),
          offen ? fristMarke(w.frist, w.faellig) : knoten("span", { class: "ls-klein", text: `${ERGEBNIS_NAMEN[w.ergebnis] || w.ergebnis}, ${tagText(w.geschlossen)}` })),
        knoten("dl", { class: "ls-angaben ls-angaben--eng" },
          angabe("Wartet an", w.element),
          w.kanal ? angabe("Kanal", w.kanal_name) : null,
          w.merkmal ? angabe("Merkmal", w.merkmal) : null,
          w.erkennung ? angabe("Erkennbar an", w.erkennung) : null,
          angabe("Frist", w.frist ? fristText(w.frist) : `keine: ${w.ohne_frist_grund}`),
          w.bei_fristablauf ? angabe("Bei Fristablauf", w.bei_fristablauf) : null,
          w.weiter_bei ? angabe("Weiter bei", w.weiter_bei) : null,
          angabe("Wartet seit", zeitText(w.seit, { nachgetragen: w.nachgetragen }), w.nachgetragen ? knoten("span", { class: "ls-klein", text: `nachgetragen am ${zeitText(w.erfasst)}` }) : null),
          w.treffer ? angabe("Treffer", String(w.treffer)) : null,
          !offen && w.notiz ? angabe("Notiz", w.notiz) : null));
    }

    function eintragZeile(e, laufIds) {
      const extra = [];
      if (e.nachgetragen) extra.push(knoten("span", { class: "ls-marke", text: `nachgetragen am ${zeitText(e.erfasst)}` }));
      if (e.erkannt_von) extra.push(knoten("span", { class: "ls-marke", text: `erkannt von ${e.erkannt_von}` }));
      if (e.daten && "frist_alt" in e.daten) extra.push(knoten("span", { class: "ls-marke", text: `Frist ${fristText(e.daten.frist_alt) || "ohne"} → ${fristText(e.daten.frist_neu) || "ohne"}` }));
      if (e.daten && e.daten.ergebnis) extra.push(knoten("span", { class: "ls-marke", text: ERGEBNIS_NAMEN[e.daten.ergebnis] || e.daten.ergebnis }));
      if (e.daten && typeof e.daten.ohne_korrektur === "boolean") extra.push(knoten("span", { class: "ls-marke", text: e.daten.ohne_korrektur ? "ohne Korrektur" : "mit Korrektur" }));
      if (e.aufgerufener_lauf_id) extra.push(knoten("a", { class: "ls-marke", href: `#lauf=${encodeURIComponent(e.aufgerufener_lauf_id)}`, text: laufIds.get(e.aufgerufener_lauf_id) || "aufgerufener Lauf" }));
      return knoten("li", { class: `ls-eintrag ls-eintrag--${e.art}` },
        knoten("div", { class: "ls-eintrag-zeit" }, zeitText(e.zeit, { nachgetragen: e.nachgetragen })),
        knoten("div", { class: "ls-eintrag-inhalt" },
          knoten("div", { class: "ls-eintrag-kopf" },
            knoten("span", { class: "ls-art", text: e.art_name }),
            e.element ? knoten("span", { class: "ls-eintrag-element", text: e.element }) : null,
            e.version ? knoten("span", { class: "ls-klein", text: `Version ${e.version}` }) : null),
          e.text ? knoten("p", { class: "ls-eintrag-text", text: e.text }) : null,
          extra.length ? knoten("div", { class: "ls-eintrag-extra" }, extra) : null));
    }

    const eingeklappt = (ueberschrift, inhalt) => knoten("details", { class: "ls-abschnitt" }, knoten("summary", {}, knoten("h3", { text: ueberschrift })), inhalt);

    async function lauf(id) {
      const l = await lade(`/api/leitstand/laeufe/${encodeURIComponent(id)}`);
      if (!l) return;
      const laufIds = new Map(l.aufrufe.map((k) => [k.lauf_id, `${k.lauf} ${k.prozess}`]));
      const offeneWp = l.wartepunkte.filter((w) => w.status === "offen");
      const zuWp = l.wartepunkte.filter((w) => w.status !== "offen");
      const neuesModell = global.PPLaufModell.erstelle({ lauf: l, api });
      setze("Leitstand",
        knoten("div", { class: "ls-kopfzeile" },
          knoten("h2", { class: "ls-titel" }, `${l.lauf} · `, l.prozess),
          knoten("p", { class: "ls-auftrag", text: l.auftrag })),
        neuesModell.element,
        knoten("dl", { class: "ls-angaben" },
          angabe("Stand", stelle(l)),
          angabe("Prozess", prozessLink(l.prozess_id, l.prozess), l.prozess_geloescht ? knoten("span", { class: "ls-klein", text: "gelöscht" }) : knoten("a", { class: "ls-klein", href: `#p=${encodeURIComponent(l.prozess_id)}`, text: "im Editor öffnen" })),
          l.arbeitsbereich ? angabe("Arbeitsbereich", l.arbeitsbereich) : null,
          angabe("Begonnen", zeitText(l.begonnen, { nachgetragen: l.nachgetragen }), l.nachgetragen ? knoten("span", { class: "ls-klein", text: `nachgetragen am ${zeitText(l.erfasst)}` }) : null),
          angabe("Bezüge", bezuegeListe(l.bezuege)),
          l.aufgerufen_von ? angabe("Aufgerufen von", laufLink({ lauf_id: l.aufgerufen_von.lauf_id, lauf: l.aufgerufen_von.lauf }), ` ${l.aufgerufen_von.prozess}, an „${l.aufgerufen_von.schritt}“`) : null,
          l.aufrufe.length ? angabe("Ruft auf", knoten("ul", { class: "ls-warte-liste" }, l.aufrufe.map((k) => knoten("li", {}, laufLink(k), ` ${k.prozess} `, standMarke(k.stand))))) : null,
          l.abschluss ? angabe("Abschluss", `${l.abschluss.endereignis}, ${l.abschluss.ohne_korrektur ? "ohne Korrektur" : "mit Korrektur"}`, l.abschluss.notiz ? knoten("span", { class: "ls-klein", text: l.abschluss.notiz }) : null) : null,
          l.abbruch ? angabe("Abgebrochen", l.abbruch.grund) : null,
          l.beendet ? angabe("Beendet", zeitText(l.beendet)) : null),
        knoten("section", { class: "ls-abschnitt" },
          knoten("h3", { text: `Wartepunkte${offeneWp.length ? ` (${offeneWp.length} offen)` : ""}` }),
          offeneWp.length
            ? knoten("ul", { class: "ls-wartepunkte" }, offeneWp.map(wartepunktKarte))
            : knoten("p", { class: "ls-leer-hinweis", text: zuWp.length ? "Keine offenen Wartepunkte." : "Keine Wartepunkte." })),
        zuWp.length ? eingeklappt(`Erledigte Wartepunkte (${zuWp.length})`, knoten("ul", { class: "ls-wartepunkte" }, zuWp.map(wartepunktKarte))) : null,
        eingeklappt(`Verlauf (${l.verlauf.length})`, knoten("ol", { class: "ls-verlauf" }, l.verlauf.map((e) => eintragZeile(e, laufIds)))));
      modell = neuesModell;
      // Die Seite steht schon; das Modell kommt nach
      modell.laden();
    }

    return { offene, prozess, lauf };
  }

  global.PPLeitstand = { erstelle };
})(window);
