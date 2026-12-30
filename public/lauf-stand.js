// Leitstand: Was ist in einem Lauf erledigt, wo steht er? Nur Regeln, ohne Oberfläche (Anzeige: lauf-modell.js).
// Läuft im Browser (Definitionen aus dem Betrachter von bpmn-js) und in den Tests (bpmn-moddle).
//
//   PPLaufStand.bestimme(definitions, lauf)   lauf wie von /api/leitstand/laeufe/:id
//   → { erledigt: [Element-IDs], pfeile: [Fluss-IDs], aktuell: [Element-IDs, nächste Frist zuerst], zuletzt: Element-ID oder null,
//       fehlt: [{ name, aktuell }] }   fehlt: im Verlauf genannt, aber nicht in dieser Version
//
// Grundsatz: Gefärbt wird nur, was sicher ist. Aus dem Verlauf kommen die Belege; dazu kommt, was laut Modell zwingend davor liegt.
(function (global) {
  "use strict";

  const ERLEDIGT = new Set(["schritt_erledigt", "entscheidung", "abgeschlossen"]);
  // Einträge, die nichts darüber sagen, wie weit der Lauf gekommen ist
  const OHNE_ORT = new Set(["notiz", "treffer", "frist_geaendert", "wartepunkt_geaendert", "aufruf_beendet"]);

  // Sichtbare Elemente als Graph. Was in einem zugeklappten Teilprozess liegt, steht für diesen (sichtbar: ID → gezeigte ID).
  function leseGraph(definitions) {
    const offen = new Set();
    for (const d of definitions.diagrams || []) {
      for (const s of (d.plane && d.plane.planeElement) || []) if (s.isExpanded && s.bpmnElement) offen.add(s.bpmnElement.id);
    }
    const knoten = new Map();
    const sichtbar = new Map();
    const typen = new Map();
    const gehe = (behaelter, huelle, zugeklapptIn) => {
      const elemente = behaelter.flowElements || [];
      for (const e of elemente) {
        if (!e.$instanceOf("bpmn:FlowNode")) continue;
        typen.set(e.id, e.$type);
        sichtbar.set(e.id, zugeklapptIn || e.id);
        if (!zugeklapptIn) knoten.set(e.id, { id: e.id, und: e.$type === "bpmn:ParallelGateway", rein: [], raus: [] });
        if (e.flowElements) gehe(e, e.id, zugeklapptIn || (offen.has(e.id) ? null : e.id));
      }
      if (zugeklapptIn) return;
      for (const e of elemente) {
        if (e.$type === "bpmn:SequenceFlow" && e.sourceRef && e.targetRef && knoten.has(e.sourceRef.id) && knoten.has(e.targetRef.id)) {
          const fluss = { id: e.id, von: e.sourceRef.id, nach: e.targetRef.id };
          knoten.get(fluss.von).raus.push(fluss);
          knoten.get(fluss.nach).rein.push(fluss);
        } else if (e.attachedToRef && knoten.has(e.attachedToRef.id)) {
          // Angeheftetes Ereignis: Von der Aufgabe geht es dort oder am normalen Ausgang weiter
          knoten.get(e.id).rein.push({ id: null, von: e.attachedToRef.id, angeheftet: true });
          knoten.get(e.attachedToRef.id).verzweigt = true;
        }
      }
      // Im aufgeklappten Teilprozess geht es mit dem weiter, was vor ihm liegt; er selbst ist damit noch nicht erledigt
      if (huelle) {
        for (const e of elemente) {
          const k = knoten.get(e.id);
          if (k && !k.rein.length) k.rein.push({ id: null, von: huelle, nurDavor: true });
        }
      }
    };
    for (const r of definitions.rootElements || []) if (r.$type === "bpmn:Process") gehe(r, null, null);
    return { knoten, sichtbar, typen };
  }

  const vereinigung = (mengen) => new Set(mengen.flatMap((m) => [...m]));
  const schnitt = (mengen) => new Set(mengen.length ? [...mengen[0]].filter((x) => mengen.every((m) => m.has(x))) : []);

  // Alles, was über einen eingehenden Fluss sicher hinter dem Lauf liegt: der Fluss, sein Ursprung und was vor diesem liegt
  function ueber(fluss, davor) {
    const m = new Set(davor.get(fluss.von));
    if (!fluss.nurDavor) m.add(fluss.von);
    if (fluss.id) m.add(fluss.id);
    return m;
  }

  // Je Element: was (Elemente und Flüsse) davor liegen kann, auf welchem Weg auch immer
  function moeglichDavor(knoten, eingaenge) {
    const davor = new Map();
    for (const k of knoten.values()) {
      const menge = new Set();
      const offen = [k.id];
      while (offen.length) {
        for (const f of eingaenge.get(offen.pop())) {
          if (f.id) menge.add(f.id);
          if (menge.has(f.von)) continue;
          menge.add(f.von);
          offen.push(f.von);
        }
      }
      davor.set(k.id, menge);
    }
    return davor;
  }

  // Je Element: was zwingend davor liegt. Mehrere Eingänge: nur das Gemeinsame, bei der parallelen Zusammenführung (und) alles.
  // Beginnt mit allem, was davor liegen kann, und streicht, bis nichts mehr wegfällt; dadurch stören Schleifen nicht.
  function zwingendDavor(knoten, eingaenge, und) {
    const davor = moeglichDavor(knoten, eingaenge);
    // Vom Anfang zum Ende, dann reichen wenige Durchgänge
    const reihe = [...knoten.values()].sort((a, b) => davor.get(a.id).size - davor.get(b.id).size);
    for (let weiter = true; weiter;) {
      weiter = false;
      for (const k of reihe) {
        const wege = eingaenge.get(k.id).map((f) => ueber(f, davor));
        const neu = und && k.und ? vereinigung(wege) : schnitt(wege);
        if (neu.size === davor.get(k.id).size) continue;
        davor.set(k.id, neu);
        weiter = true;
      }
    }
    return davor;
  }

  function regeln(knoten, belegt, aktuell) {
    const eingaenge = new Map([...knoten.values()].map((k) => [k.id, k.rein]));
    const moeglich = moeglichDavor(knoten, eingaenge);
    const immer = zwingendDavor(knoten, eingaenge, false);
    for (const k of knoten.values()) {
      if (k.und) {
        // Führt eine Schleife zurück in ein paralleles Gateway, liegt sie beim ersten Durchlauf nicht davor
        eingaenge.set(k.id, k.rein.filter((f) => f.von !== k.id && !immer.get(f.von).has(k.id)));
        continue;
      }
      // Liegt ein belegtes Element nur auf manchen Wegen zu einer Zusammenführung, ging der Lauf einen davon. Das gilt nicht
      // in einer Schleife (die Zusammenführung kann schon vorher anders erreicht worden sein) und nicht, wenn der Lauf zwischen
      // beiden noch steht (dann kam ein anderer Zweig dort an).
      let wege = k.rein;
      for (const id of belegt) {
        if (id === k.id || moeglich.get(id).has(k.id)) continue;
        if ([...aktuell].some((a) => a !== k.id && moeglich.get(a).has(id) && moeglich.get(k.id).has(a))) continue;
        const ueberId = k.rein.filter((f) => f.von === id || moeglich.get(f.von).has(id));
        if (ueberId.length) wege = wege.filter((f) => ueberId.includes(f));
      }
      // Bleibt keiner übrig, sind mehrere Alternativen belegt: Dann steht der Weg nicht fest
      if (wege.length) eingaenge.set(k.id, wege);
    }
    const davor = zwingendDavor(knoten, eingaenge, true);
    return {
      durchlaufen: (id) => davor.get(id),
      // Nur erreicht: An einer parallelen Zusammenführung können andere Zweige noch fehlen, und die Aufgabe, an der ein
      // Ereignis hängt, kann noch laufen
      erreicht: (id) => schnitt(eingaenge.get(id).map((f) => ueber(f.angeheftet ? { ...f, nurDavor: true } : f, davor)))
    };
  }

  function istErledigt(e, typ) {
    if (e.art === "warten_beendet") return !(e.daten && e.daten.ergebnis === "entfallen");
    if (e.art === "fortgesetzt") return /Gateway$/.test(typ);
    return ERLEDIGT.has(e.art);
  }

  // Element-IDs der aktuellen Stellen, auch solche, die es in dieser Version nicht gibt
  function aktuelleStellen(lauf, letzteStelle) {
    if (lauf.stand === "abgeschlossen") return [];
    const wartet = lauf.wartepunkte
      // Beim Abbruch entfallen die offenen Wartepunkte im selben Moment: Dort stand der Lauf
      .filter((w) => (lauf.stand === "abgebrochen" ? w.ergebnis === "entfallen" && w.geschlossen === lauf.beendet : w.status === "offen"))
      .sort((a, b) => (a.frist || "9999").localeCompare(b.frist || "9999"))
      .map((w) => w.element_id);
    return wartet.length ? wartet : letzteStelle ? [letzteStelle] : [];
  }

  function bestimme(definitions, lauf) {
    const { knoten, sichtbar, typen } = leseGraph(definitions);
    const eintraege = lauf.verlauf.filter((e) => e.element_id);
    const mitOrt = eintraege.filter((e) => !OHNE_ORT.has(e.art));
    const letzteStelle = mitOrt.length ? mitOrt[mitOrt.length - 1].element_id : null;
    const stellen = aktuelleStellen(lauf, letzteStelle);
    const aktuell = new Set(stellen.filter((id) => sichtbar.has(id)).map((id) => sichtbar.get(id)));
    const belegt = new Set(eintraege.filter((e) => sichtbar.has(e.element_id) && istErledigt(e, typen.get(e.element_id))).map((e) => sichtbar.get(e.element_id)));

    const { durchlaufen, erreicht } = regeln(knoten, belegt, aktuell);
    const blau = new Set(belegt);
    for (const id of belegt) for (const x of durchlaufen(id)) blau.add(x);
    for (const id of aktuell) if (!belegt.has(id)) for (const x of erreicht(id)) blau.add(x);
    for (const id of aktuell) blau.delete(id);

    // Von einem erledigten Element mit nur einem Ausgang (oder einem parallelen Gateway) ging es sicher über diesen Pfeil weiter
    for (const k of knoten.values()) {
      if (!blau.has(k.id) || k.verzweigt || (k.raus.length > 1 && !k.und)) continue;
      for (const f of k.raus) if (blau.has(f.nach) || aktuell.has(f.nach)) blau.add(f.id);
    }

    const fehlt = new Map();
    for (const e of eintraege) if (!sichtbar.has(e.element_id)) fehlt.set(e.element_id, { name: e.element || e.element_id, aktuell: stellen.includes(e.element_id) });

    return {
      erledigt: [...blau].filter((x) => knoten.has(x)),
      pfeile: [...blau].filter((x) => !knoten.has(x)),
      aktuell: [...aktuell],
      zuletzt: sichtbar.get(letzteStelle) || null,
      fehlt: [...fehlt.values()]
    };
  }

  global.PPLaufStand = { bestimme };
})(typeof window !== "undefined" ? window : globalThis);
