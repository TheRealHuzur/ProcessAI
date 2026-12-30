// Leitstand: Prozessmodell im Lauf, nur zum Ansehen. Was gefärbt wird, bestimmt lauf-stand.js.
// Benutzt den Betrachter von bpmn-js (bpmn-viewer): Er enthält keine Bearbeitungsfunktionen. Verschieben und Zoomen stehen hier,
// damit das Mausrad und ein Finger weiter die Seite scrollen.
//
//   const modell = PPLaufModell.erstelle({ lauf, api });   api(pfad) wie in app.js
//   seite.append(modell.element); modell.laden(); … modell.abbauen();
(function (global) {
  "use strict";

  // Der Betrachter belegt denselben globalen Namen wie der Editor. In index.html steht er deshalb vor dem Editor und
  // wird hier festgehalten, bevor der Editor den Namen übernimmt.
  const Betrachter = global.BpmnJS;

  const BLAU = "#0284c7"; // --sky in app.css; die Pfeilspitzen zeichnet bpmn-js, dort reicht CSS nicht
  const LESBAR = 0.75;
  const GROESSTER = 3;
  // Platz um die aktuelle Stelle in Modellpunkten, links mehr für das, was davor liegt
  const UMFELD = { links: 260, rechts: 110, oben: 100, unten: 100 };

  function el(tag, attribute = {}, ...kinder) {
    const k = document.createElement(tag);
    for (const [name, wert] of Object.entries(attribute)) {
      if (name === "text") k.textContent = wert;
      else k.setAttribute(name, wert);
    }
    k.append(...kinder);
    return k;
  }

  function umriss(shapes) {
    const x = Math.min(...shapes.map((s) => s.x));
    const y = Math.min(...shapes.map((s) => s.y));
    return { x, y, width: Math.max(...shapes.map((s) => s.x + s.width)) - x, height: Math.max(...shapes.map((s) => s.y + s.height)) - y };
  }

  // Zeichenfläche mit eigenem Maßstab: anzeigen, verschieben, zoomen
  function erstelleAusschnitt(rahmen, canvas) {
    let massstab = 1;

    const groesse = () => canvas.viewbox().outer;
    // Weit herausgezoomt behalten die gefärbten Linien ihre Stärke, sonst sieht man sie nicht mehr
    const merke = (faktor) => {
      massstab = faktor;
      rahmen.classList.toggle("lm-klein", faktor < 0.5);
    };

    function zeige(x, y, faktor) {
      const { width, height } = groesse();
      merke(faktor);
      canvas.viewbox({ x, y, width: width / faktor, height: height / faktor });
    }

    function ganzesMass() {
      const { width, height } = groesse();
      const { inner } = canvas.viewbox();
      return Math.min(1, (width - 32) / inner.width, (height - 32) / inner.height);
    }

    function ganz() {
      const { width, height } = groesse();
      const { inner } = canvas.viewbox();
      const f = ganzesMass();
      zeige(inner.x - (width / f - inner.width) / 2, inner.y - (height / f - inner.height) / 2, f);
    }

    function massFuer(kasten) {
      const { width, height } = groesse();
      return Math.min(1, width / (kasten.width + UMFELD.links + UMFELD.rechts), height / (kasten.height + UMFELD.oben + UMFELD.unten));
    }

    function auf(kasten) {
      const { width, height } = groesse();
      const f = Math.max(LESBAR, massFuer(kasten));
      const frei = Math.max(0, width / f - kasten.width);
      const links = frei * (UMFELD.links / (UMFELD.links + UMFELD.rechts));
      zeige(kasten.x - links, kasten.y - (height / f - kasten.height) / 2, f);
    }

    function zoome(faktor, punkt) {
      merke(Math.min(GROESSTER, Math.max(Math.min(LESBAR, ganzesMass()), massstab * faktor)));
      canvas.zoom(massstab, punkt);
    }

    const schiebe = (dx, dy) => canvas.scroll({ dx, dy });
    const imRahmen = (x, y) => {
      const r = rahmen.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top };
    };

    // Mausrad nur mit Strg (oder Cmd); ohne Taste scrollt die Seite
    rahmen.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const weg = Math.max(-30, Math.min(30, e.deltaMode ? e.deltaY * 10 : e.deltaY));
      zoome(Math.exp(-weg / 120), imRahmen(e.clientX, e.clientY));
    }, { passive: false });

    // Ziehen mit der Maus
    let maus = null;
    rahmen.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch" || e.button !== 0 || e.target.closest("a")) return;
      maus = { x: e.clientX, y: e.clientY };
      rahmen.setPointerCapture(e.pointerId);
      rahmen.classList.add("lm-zieht");
    });
    rahmen.addEventListener("pointermove", (e) => {
      if (!maus || e.pointerType === "touch") return;
      schiebe(e.clientX - maus.x, e.clientY - maus.y);
      maus = { x: e.clientX, y: e.clientY };
    });
    rahmen.addEventListener("lostpointercapture", () => {
      maus = null;
      rahmen.classList.remove("lm-zieht");
    });

    // Finger: einer senkrecht scrollt die Seite (touch-action: pan-y), einer waagerecht verschiebt, zwei verschieben und zoomen
    let finger = null;
    const lies = (touches) => {
      const [a, b] = touches;
      if (!b) return { zahl: 1, x: a.clientX, y: a.clientY };
      return { zahl: 2, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, abstand: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
    };
    rahmen.addEventListener("touchstart", (e) => {
      if (e.touches.length > 1) e.preventDefault();
      finger = lies(e.touches);
    }, { passive: false });
    rahmen.addEventListener("touchmove", (e) => {
      if (!finger) return;
      const neu = lies(e.touches);
      const dx = neu.x - finger.x;
      const dy = neu.y - finger.y;
      if (neu.zahl === 1 && !finger.zieht) {
        // Senkrecht begonnen: Das ist Scrollen der Seite
        if (Math.abs(dx) <= Math.abs(dy)) {
          finger = null;
          return;
        }
      }
      if (e.cancelable) e.preventDefault();
      schiebe(dx, dy);
      if (neu.zahl === 2 && finger.abstand) zoome(neu.abstand / finger.abstand, imRahmen(neu.x, neu.y));
      finger = { ...neu, zieht: true };
    }, { passive: false });
    const fingerWeg = (e) => {
      finger = e.touches.length ? { ...lies(e.touches), zieht: true } : null;
    };
    rahmen.addEventListener("touchend", fingerWeg);
    rahmen.addEventListener("touchcancel", fingerWeg);

    return { ganz, auf, zoome, passtLesbar: (kasten) => massFuer(kasten) >= LESBAR, ganzPasstLesbar: () => ganzesMass() >= LESBAR };
  }

  function erstelle({ lauf, api }) {
    const beendet = Boolean(lauf.beendet);
    const abbruch = lauf.stand === "abgebrochen";
    const version = el("span", { class: "ls-klein lm-version" });
    const knoepfe = el("div", { class: "lm-knoepfe", role: "group", "aria-label": "Ausschnitt des Modells" });
    const rahmen = el("div", { class: "lm-rahmen", role: "img", "aria-label": `Prozessmodell „${lauf.prozess}“ mit dem Stand des Laufs` });
    const fuss = el("div", { class: "lm-fuss" });
    const element = el("section", { class: "lm-modell", "aria-label": "Prozessmodell" }, el("div", { class: "lm-kopf" }, version, knoepfe), rahmen, fuss);
    let betrachter = null;
    let beobachter = null;
    let abgebaut = false;

    function hinweisStattModell(text) {
      element.replaceChildren(el("p", { class: "ls-leer-hinweis", text }));
    }

    function knopf(text, beiKlick, hinweis = text) {
      const k = el("button", { type: "button", class: "btn btn-secondary btn-klein", title: hinweis, "aria-label": hinweis, text });
      k.addEventListener("click", beiKlick);
      knoepfe.append(k);
    }

    // Offene Läufe zeigen die neueste Version, beendete die ihres letzten Eintrags
    async function holeStand() {
      const pfad = `/api/prozesse/${encodeURIComponent(lauf.prozess_id)}`;
      if (!beendet) return (await api(pfad)).aktuell;
      const letzter = lauf.verlauf.filter((e) => e.version).reduce((a, b) => (b.nr > a.nr ? b : a), { nr: 0, version: lauf.version_beginn });
      return api(`${pfad}/versionen/${letzter.version}`);
    }

    function faerbe(stand) {
      const registry = betrachter.get("elementRegistry");
      const canvas = betrachter.get("canvas");
      const overlays = betrachter.get("overlays");
      const graphics = betrachter.get("graphicsFactory");
      for (const id of stand.erledigt) if (registry.get(id)) canvas.addMarker(id, "lm-erledigt");
      for (const id of stand.pfeile) {
        const pfeil = registry.get(id);
        if (!pfeil) continue;
        pfeil.di.set("color:border-color", BLAU);
        graphics.update("connection", pfeil, registry.getGraphics(pfeil));
        canvas.addMarker(id, "lm-gegangen");
      }
      const marke = { wartet: "wartet", laeuft: "läuft", abgebrochen: "abgebrochen" }[lauf.stand];
      for (const id of stand.aktuell) {
        if (!registry.get(id)) continue;
        canvas.addMarker(id, abbruch ? "lm-abbruch" : "lm-aktuell");
        overlays.add(id, { position: { top: 0, left: 0 }, scale: { min: 0.9, max: 1.2 }, html: el("div", { class: `lm-marke${abbruch ? " lm-marke--abbruch" : ""}`, text: marke }) });
      }
    }

    function legende(stand) {
      const zeichen = (klasse, text) => el("span", { class: "lm-legende" }, el("span", { class: `lm-zeichen ${klasse}`, "aria-hidden": "true" }), text);
      const teile = [zeichen("lm-zeichen--erledigt", "erledigt oder laut Modell sicher davor")];
      if (stand.aktuell.length) teile.push(abbruch ? zeichen("lm-zeichen--abbruch", "hier abgebrochen") : zeichen("lm-zeichen--aktuell", "aktuelle Stelle"));
      teile.push(zeichen("", "offen oder nicht sicher bekannt"));
      fuss.append(el("div", { class: "lm-legenden" }, ...teile,
        el("span", { class: "lm-bedienung lm-bedienung--maus", text: "Ziehen verschiebt, Strg und Mausrad zoomt" }),
        el("span", { class: "lm-bedienung lm-bedienung--finger", text: "Zwei Finger verschieben und zoomen" })));
      if (stand.fehlt.length) {
        const namen = stand.fehlt.map((f) => `„${f.name}“${f.aktuell ? " (aktuelle Stelle)" : ""}`).join(", ");
        fuss.append(el("p", { class: "lm-hinweis", text: `Im Verlauf genannt, in dieser Version des Modells aber nicht enthalten: ${namen}.` }));
      }
    }

    async function laden() {
      if (lauf.prozess_geloescht) return hinweisStattModell("Der Prozess ist gelöscht, sein Modell lässt sich nicht mehr anzeigen.");
      try {
        const quelle = await holeStand();
        if (abgebaut) return;
        betrachter = new Betrachter({
          container: rahmen,
          // Kein Hineinklicken in Teilprozesse; ihr Inhalt zählt für den Teilprozess selbst
          additionalModules: [{ drilldownOverlayBehavior: ["value", null], drilldownBreadcrumbs: ["value", null] }]
        });
        await betrachter.importXML(quelle.bpmn_xml);
        if (abgebaut) return;
        const stand = global.PPLaufStand.bestimme(betrachter.getDefinitions(), lauf);
        faerbe(stand);
        version.textContent = beendet ? `Version ${quelle.version} (Stand am Ende des Laufs)` : `Version ${quelle.version} (neueste)`;
        legende(stand);
        richteEin(stand);
      } catch (error) {
        if (abgebaut) return;
        console.error("Modell im Lauf:", error);
        abbauen();
        hinweisStattModell("Das Prozessmodell konnte nicht geladen werden.");
      }
    }

    function richteEin(stand) {
      const registry = betrachter.get("elementRegistry");
      const canvas = betrachter.get("canvas");
      const ausschnitt = erstelleAusschnitt(rahmen, canvas);
      const stellen = stand.aktuell.map((id) => registry.get(id)).filter(Boolean);
      let naechste = 0;

      knopf("+", () => ausschnitt.zoome(1.3), "Größer");
      knopf("−", () => ausschnitt.zoome(1 / 1.3), "Kleiner");
      if (stellen.length) {
        const name = abbruch ? "Stelle des Abbruchs" : "Aktuelle Stelle";
        // Die Anzahl zeigt, dass es außerhalb des Ausschnitts noch weitere Stellen gibt
        const mitZahl = stellen.length > 1 ? `${name} (${stellen.length})` : name;
        knopf(mitZahl, () => {
          ausschnitt.auf(umriss([stellen[naechste]]));
          naechste = (naechste + 1) % stellen.length;
        }, stellen.length > 1 ? `${mitZahl}, reihum` : name);
      }
      knopf("Ganzes Modell", ausschnitt.ganz);

      function anfang() {
        const start = registry.get(stand.zuletzt) || registry.find((e) => e.type === "bpmn:StartEvent");
        if (ausschnitt.ganzPasstLesbar() || (!stellen.length && !start)) ausschnitt.ganz();
        else if (!stellen.length) ausschnitt.auf(umriss([start]));
        else if (ausschnitt.passtLesbar(umriss(stellen))) ausschnitt.auf(umriss(stellen));
        else {
          ausschnitt.auf(umriss([stellen[0]]));
          naechste = 1 % stellen.length;
        }
      }

      // Meldet sich auch gleich am Anfang; ist die Seite da gerade ausgeblendet, richtet sie sich beim Einblenden aus
      let ausgerichtet = false;
      beobachter = new ResizeObserver(() => {
        if (!rahmen.clientWidth) return;
        canvas.resized();
        if (!ausgerichtet) anfang();
        ausgerichtet = true;
      });
      beobachter.observe(rahmen);
    }

    function abbauen() {
      abgebaut = true;
      if (beobachter) beobachter.disconnect();
      if (betrachter) betrachter.destroy();
      beobachter = null;
      betrachter = null;
    }

    return { element, laden, abbauen };
  }

  global.PPLaufModell = { erstelle };
})(window);
