// ProzessPilot · Baustein Modellierung: Prozessregister (Ordnerbaum links, Prozesskarten rechts).
// Ohne Datenbank und Anmeldung: Die Ansicht spricht eine Schnittstelle an, die die App bereitstellt:
//   GET    <api>/register        → { ordner: [{ id, name, elternId }], prozesse: [{ id, name, beschreibung, ordnerId, geaendert }] }
//   POST   <api>/ordner          { name, elternId }   → { ordner }
//   PATCH  <api>/ordner/:id      { name }             → { ordner }
//   DELETE <api>/ordner/:id                           → 409, wenn der Ordner nicht leer ist
//
//   const reg = PPRegister.erstelle({
//     wurzel,                 Element, in das die Ansicht gebaut wird
//     api,                    Basisadresse, z. B. "/api/m/modellierung"
//     maxTiefe = 3,           Ordnerebenen
//     prozessLink(id),        Adresse einer Karte (z. B. "#p=<id>"); die App öffnet den Prozess
//     beiNeu(ordnerId),       Knopf „Neuer Prozess“ im gewählten Ordner (null = oberste Ebene)
//     beiAbgemeldet()         optional: Schnittstelle meldet 401 oder 403
//     karteZusatz(prozess)    optional: Element unter der Karte (neben dem Link, nicht darin), null = nichts;
//                             ohne Angabe entsteht genau dieselbe Karte wie bisher (Portal)
//   });
//   await reg.laden(); reg.daten(); reg.gewaehlt(); PPRegister.ordnerMitTiefe(ordner)
(function (global) {
  "use strict";

  const WURZEL = "";
  const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>';
  const ORDNER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"></path></svg>';
  const REGISTER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect></svg>';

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

  const sortiert = (liste) => [...liste].sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));

  // Ordner in Baumreihenfolge mit Ebene (1 bis maxTiefe), z. B. für eine Auswahl mit Einrückung
  function ordnerMitTiefe(ordner) {
    const kinder = new Map();
    for (const o of ordner) {
      const k = o.elternId || WURZEL;
      if (!kinder.has(k)) kinder.set(k, []);
      kinder.get(k).push(o);
    }
    const ergebnis = [];
    const gehe = (elternId, tiefe) => {
      for (const o of sortiert(kinder.get(elternId) || [])) {
        ergebnis.push({ ...o, tiefe });
        gehe(o.id, tiefe + 1);
      }
    };
    gehe(WURZEL, 1);
    return ergebnis;
  }

  function erstelle({ wurzel, api, maxTiefe = 3, prozessLink, beiNeu = () => {}, beiAbgemeldet = () => {}, karteZusatz = () => null }) {
    const zustand = { ordner: [], prozesse: [], gewaehlt: WURZEL, offen: new Set([WURZEL]), suche: "", formModus: null, ersterLauf: true };

    async function rufe(pfad, { method = "GET", body } = {}) {
      const res = await fetch(`${api}${pfad}`, {
        method,
        credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined
      });
      const daten = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) beiAbgemeldet();
      if (!res.ok) {
        const fehler = new Error(daten.fehler || `Fehler ${res.status}`);
        fehler.status = res.status;
        throw fehler;
      }
      return daten;
    }

    // ---------- Gerüst ----------
    const baum = knoten("ul", { class: "pp-reg-baum", role: "tree", "aria-label": "Ordner im Prozessregister" });
    const knopfNeuOrdner = knoten("button", { type: "button", class: "pp-btn pp-btn--text", text: "Neuer Ordner", onclick: () => zeigeForm("neu") });
    const knopfUmbenennen = knoten("button", { type: "button", class: "pp-btn pp-btn--text", text: "Umbenennen", onclick: () => zeigeForm("umbenennen") });
    const knopfLoeschen = knoten("button", { type: "button", class: "pp-btn pp-btn--text", text: "Löschen", onclick: () => loescheOrdner() });
    const formFeld = knoten("input", { class: "pp-field", id: "pp-reg-ordnername", type: "text", maxlength: "80", autocomplete: "off", required: true });
    const formLabel = knoten("label", { class: "pp-label", for: formFeld.id });
    const form = knoten("form", { class: "pp-reg-form", hidden: true },
      formLabel, formFeld,
      knoten("div", { class: "pp-reg-form-knoepfe" },
        knoten("button", { type: "submit", class: "pp-btn pp-btn--primary", text: "Speichern" }),
        knoten("button", { type: "button", class: "pp-btn pp-btn--text", text: "Abbrechen", onclick: () => versteckeForm() })));
    const ordnerMeldung = knoten("div", { class: "pp-reg-meldung", hidden: true });
    const titel = knoten("h2", { class: "pp-reg-titel", id: "pp-reg-titel" });
    const suche = knoten("input", { class: "pp-field pp-reg-suche", type: "search", placeholder: "Prozess suchen", "aria-label": "Prozess suchen" });
    const knopfNeuProzess = knoten("button", { type: "button", class: "pp-btn pp-btn--primary", text: "Neuer Prozess", onclick: () => beiNeu(zustand.gewaehlt || null) });
    const karten = knoten("ul", { class: "pp-reg-karten", "aria-labelledby": titel.id });
    const leer = knoten("p", { class: "pp-reg-leer", hidden: true });

    wurzel.classList.add("pp-reg");
    wurzel.replaceChildren(
      knoten("nav", { class: "pp-reg-spalte pp-reg-spalte--baum", "aria-label": "Ordner" },
        baum,
        knoten("div", { class: "pp-reg-aktionen" }, knopfNeuOrdner, knopfUmbenennen, knopfLoeschen),
        form, ordnerMeldung),
      knoten("section", { class: "pp-reg-spalte pp-reg-spalte--karten" },
        knoten("div", { class: "pp-reg-leiste" }, titel, knoten("div", { class: "pp-reg-leiste-rechts" }, suche, knopfNeuProzess)),
        karten, leer));

    suche.addEventListener("input", () => {
      zustand.suche = suche.value.trim().toLowerCase();
      zeichneKarten();
    });

    function meldeOrdner(text) {
      ordnerMeldung.textContent = text || "";
      ordnerMeldung.className = "pp-reg-meldung pp-message pp-message--error";
      ordnerMeldung.setAttribute("role", "alert");
      ordnerMeldung.hidden = !text;
    }

    // ---------- Baum ----------
    const kinderVon = (id) => sortiert(zustand.ordner.filter((o) => (o.elternId || WURZEL) === id));
    const ordnerById = (id) => zustand.ordner.find((o) => o.id === id) || null;

    function tiefeVon(id) {
      let t = 0;
      for (let o = ordnerById(id); o; o = ordnerById(o.elternId)) t += 1;
      return t;
    }

    // Alle Ordner-IDs unterhalb (einschließlich) eines Ordners
    function unterbaum(id) {
      const ids = new Set([id]);
      let gewachsen = true;
      while (gewachsen) {
        gewachsen = false;
        for (const o of zustand.ordner) {
          if (ids.has(o.elternId || WURZEL) && !ids.has(o.id)) {
            ids.add(o.id);
            gewachsen = true;
          }
        }
      }
      return ids;
    }

    function zeile(id, name, ebene, hatKinder, icon) {
      const offen = zustand.offen.has(id);
      const li = knoten("li", {
        role: "treeitem", class: "pp-reg-knoten", "data-id": id, "aria-level": String(ebene),
        "aria-selected": String(zustand.gewaehlt === id), "aria-expanded": hatKinder ? String(offen) : null,
        tabindex: zustand.gewaehlt === id ? "0" : "-1"
      });
      const umschalter = knoten("span", { class: "pp-reg-umschalter", "aria-hidden": "true" });
      if (hatKinder) {
        umschalter.innerHTML = CHEVRON;
        umschalter.addEventListener("click", (event) => {
          event.stopPropagation();
          umschalten(id);
        });
      }
      const symbol = knoten("span", { class: "pp-reg-symbol", "aria-hidden": "true" });
      symbol.innerHTML = icon;
      const reihe = knoten("div", { class: "pp-reg-reihe", style: `padding-left: ${(ebene - 1) * 18 + 6}px` }, umschalter, symbol, knoten("span", { class: "pp-reg-name", text: name }));
      reihe.addEventListener("click", () => waehle(id, true));
      li.append(reihe);
      return li;
    }

    function zeichneBaum() {
      const fokusHatte = baum.contains(document.activeElement);
      const wurzelLi = zeile(WURZEL, "Prozessregister", 1, kinderVon(WURZEL).length > 0, REGISTER_SVG);
      const haenge = (eltern, id, ebene) => {
        const kinder = kinderVon(id);
        if (!kinder.length || !zustand.offen.has(id)) return;
        const gruppe = knoten("ul", { role: "group" });
        for (const o of kinder) {
          const li = zeile(o.id, o.name, ebene, kinderVon(o.id).length > 0, ORDNER_SVG);
          haenge(li, o.id, ebene + 1);
          gruppe.append(li);
        }
        eltern.append(gruppe);
      };
      haenge(wurzelLi, WURZEL, 2);
      baum.replaceChildren(wurzelLi);
      if (fokusHatte) fokussiere(zustand.gewaehlt);
      aktualisiereAktionen();
    }

    function sichtbareKnoten() {
      return [...baum.querySelectorAll("li[role=treeitem]")];
    }

    function fokussiere(id) {
      const li = sichtbareKnoten().find((k) => k.dataset.id === id);
      if (!li) return;
      for (const k of sichtbareKnoten()) k.tabIndex = k === li ? 0 : -1;
      li.focus();
    }

    function umschalten(id, an) {
      const offen = an === undefined ? !zustand.offen.has(id) : an;
      if (offen) zustand.offen.add(id);
      else zustand.offen.delete(id);
      zeichneBaum();
      fokussiere(id);
    }

    function waehle(id, mitFokus) {
      zustand.gewaehlt = id;
      versteckeForm();
      meldeOrdner("");
      zeichneBaum();
      zeichneKarten();
      if (mitFokus) fokussiere(id);
    }

    // Tastatur nach dem Muster „Tree View“ (WAI-ARIA)
    baum.addEventListener("keydown", (event) => {
      const knotenListe = sichtbareKnoten();
      const aktuell = document.activeElement.closest("li[role=treeitem]");
      if (!aktuell) return;
      const index = knotenListe.indexOf(aktuell);
      const id = aktuell.dataset.id;
      const hatKinder = aktuell.hasAttribute("aria-expanded");
      const geh = (i) => {
        const ziel = knotenListe[Math.max(0, Math.min(knotenListe.length - 1, i))];
        if (ziel) fokussiere(ziel.dataset.id);
      };
      switch (event.key) {
        case "ArrowDown": geh(index + 1); break;
        case "ArrowUp": geh(index - 1); break;
        case "Home": geh(0); break;
        case "End": geh(knotenListe.length - 1); break;
        case "ArrowRight":
          if (hatKinder && !zustand.offen.has(id)) umschalten(id, true);
          else if (hatKinder) geh(index + 1);
          break;
        case "ArrowLeft":
          if (hatKinder && zustand.offen.has(id)) umschalten(id, false);
          else if (id !== WURZEL) fokussiere((ordnerById(id) && ordnerById(id).elternId) || WURZEL);
          break;
        case "Enter":
        case " ":
          waehle(id, true);
          break;
        default:
          return;
      }
      event.preventDefault();
    });

    function aktualisiereAktionen() {
      const istWurzel = zustand.gewaehlt === WURZEL;
      const tiefe = tiefeVon(zustand.gewaehlt);
      knopfNeuOrdner.disabled = tiefe >= maxTiefe;
      knopfNeuOrdner.title = tiefe >= maxTiefe ? `Höchstens ${maxTiefe} Ebenen` : "";
      knopfUmbenennen.hidden = istWurzel;
      knopfLoeschen.hidden = istWurzel;
    }

    // ---------- Ordner anlegen, umbenennen, löschen ----------
    function zeigeForm(modus) {
      zustand.formModus = modus;
      const o = ordnerById(zustand.gewaehlt);
      formLabel.textContent = modus === "neu"
        ? (o ? `Neuer Ordner in „${o.name}“` : "Neuer Ordner")
        : "Neuer Name des Ordners";
      formFeld.value = modus === "umbenennen" && o ? o.name : "";
      meldeOrdner("");
      form.hidden = false;
      formFeld.focus();
    }

    function versteckeForm() {
      zustand.formModus = null;
      form.hidden = true;
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = formFeld.value.trim();
      if (!name) return;
      try {
        if (zustand.formModus === "neu") {
          const { ordner } = await rufe("/ordner", { method: "POST", body: { name, elternId: zustand.gewaehlt || null } });
          zustand.offen.add(zustand.gewaehlt);
          await laden();
          waehle(ordner.id, true);
        } else if (zustand.formModus === "umbenennen") {
          await rufe(`/ordner/${encodeURIComponent(zustand.gewaehlt)}`, { method: "PATCH", body: { name } });
          await laden();
          versteckeForm();
          fokussiere(zustand.gewaehlt);
        }
      } catch (error) {
        meldeOrdner(error.message);
      }
    });

    async function loescheOrdner() {
      const o = ordnerById(zustand.gewaehlt);
      if (!o) return;
      if (!global.confirm(`Ordner „${o.name}“ löschen?`)) return;
      try {
        await rufe(`/ordner/${encodeURIComponent(o.id)}`, { method: "DELETE" });
        await laden();
        waehle(o.elternId || WURZEL, true);
      } catch (error) {
        meldeOrdner(error.message);
      }
    }

    // ---------- Karten ----------
    function zeichneKarten() {
      const o = ordnerById(zustand.gewaehlt);
      titel.textContent = o ? o.name : "Alle Prozesse";
      const bereich = zustand.gewaehlt === WURZEL ? null : unterbaum(zustand.gewaehlt);
      const treffer = sortiert(zustand.prozesse.filter((p) => {
        if (bereich && !bereich.has(p.ordnerId || WURZEL)) return false;
        if (!zustand.suche) return true;
        return `${p.name} ${p.beschreibung || ""}`.toLowerCase().includes(zustand.suche);
      }));
      karten.replaceChildren(...treffer.map((p) => knoten("li", {},
        knoten("a", { class: "pp-reg-karte", href: prozessLink(p.id), title: p.name },
          knoten("h3", { class: "pp-reg-karte-name", text: p.name }),
          knoten("p", { class: "pp-reg-karte-text", text: p.beschreibung || "" })),
        karteZusatz(p))));
      leer.hidden = treffer.length > 0;
      leer.textContent = zustand.suche
        ? "Kein Prozess passt zur Suche."
        : (o ? "In diesem Ordner liegt noch kein Prozess." : "Noch keine Prozesse. Legen Sie mit „Neuer Prozess“ den ersten an.");
    }

    async function laden() {
      const daten = await rufe("/register");
      zustand.ordner = daten.ordner || [];
      zustand.prozesse = daten.prozesse || [];
      if (zustand.gewaehlt !== WURZEL && !ordnerById(zustand.gewaehlt)) zustand.gewaehlt = WURZEL;
      if (zustand.ersterLauf) {
        // Beim ersten Laden alle Ebenen aufklappen, damit die Gliederung sofort sichtbar ist
        for (const o of zustand.ordner) zustand.offen.add(o.id);
        zustand.ersterLauf = false;
      }
      zeichneBaum();
      zeichneKarten();
      return daten;
    }

    return {
      laden,
      daten: () => ({ ordner: zustand.ordner, prozesse: zustand.prozesse }),
      gewaehlt: () => zustand.gewaehlt || null,
      waehle: (id) => waehle(id || WURZEL, false)
    };
  }

  global.PPRegister = { erstelle, ordnerMitTiefe };
})(typeof window !== "undefined" ? window : globalThis);
