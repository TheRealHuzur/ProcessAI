# Datenmodell

Datenbank: SQLite (in Node eingebaut, `node:sqlite`), Datei unter `DATA_DIR` (Standard `./data`, im Container `/data`).

## Grundprinzip

- Das BPMN-Modell wird als XML gespeichert. Die Arbeitshilfen stehen im BPMN-Feld `documentation` und reisen damit beim Export mit.
- Weitere Angaben an Aktivitäten (Dokumente, Ansprechpersonen, Rechtsgrundlagen) stehen ebenfalls im XML, als Erweiterung im Element (siehe unten). Dafür gibt es keine eigene Tabelle.
- Jedes BPMN-Element hat eine feste ID (z. B. `Task_AntragPruefen`). Spätere Tabellen hängen über `element_id` an einem Prozessschritt.
- Jede Speicherung erzeugt eine neue Version. Nichts wird überschrieben.

## Version 1 (gebaut)

### prozesse

| Spalte | Typ | Bedeutung |
|---|---|---|
| id | TEXT | UUID |
| name | TEXT | Prozessname |
| erstellt | TEXT | ISO-Zeitstempel |
| geaendert | TEXT | ISO-Zeitstempel der letzten Version |
| arbeitsbereich_id | TEXT | Verweis auf arbeitsbereiche.id (seit Migration 3) |
| ordner_id | TEXT | Verweis auf ordner.id, NULL = oberste Ebene des Prozessregisters (seit Migration 4) |
| beschreibung | TEXT | Kurzbeschreibung für die Karte im Prozessregister, höchstens 300 Zeichen (seit Migration 4) |

### arbeitsbereiche (gebaut 17.11.2026, Migration 3)

Jeder Prozess gehört zu genau einem Arbeitsbereich. Die Migration legt „Allgemein“ (id `allgemein`) an und ordnet alle vorhandenen Prozesse dort ein. Neue Prozesse ohne Angabe landen dort. Speichern einer neuen Version verschiebt nicht; verschoben wird nur ausdrücklich (`PATCH /api/prozesse/:id`, über MCP `prozess_verschieben`). Anlegen und Umbenennen auch über MCP (`arbeitsbereich_anlegen`, `arbeitsbereich_umbenennen`); Löschen gibt es nicht.

| Spalte | Typ | Bedeutung |
|---|---|---|
| id | TEXT | UUID, beim Startbereich `allgemein` |
| name | TEXT | Name, eindeutig ohne Rücksicht auf Groß- und Kleinschreibung, höchstens 60 Zeichen |
| erstellt | TEXT | ISO-Zeitstempel |

### ordner (gebaut 03.12.2026, Migration 4)

Prozessregister wie im Portal-Modul Modellierung, aber je Arbeitsbereich: frei benannte Ordner, höchstens 3 Ebenen. Namen sind je Bereich und Ebene eindeutig (ohne Rücksicht auf Groß- und Kleinschreibung), höchstens 80 Zeichen. Löschen nur leerer Ordner. Ordner und Kurzbeschreibung speichert die App mit der nächsten Version; fehlen sie im Aufruf, bleibt der bisherige Stand. Über MCP setzt `prozess_einordnen` beides ohne neue Version (dort heißt das Feld `kurzbeschreibung`, weil `beschreibung` im Modell-JSON die Arbeitshilfe ist). Verschieben in einen anderen Bereich setzt `ordner_id` auf NULL; über MCP kann `prozess_verschieben` gleich einen Ordner im Zielbereich setzen.

| Spalte | Typ | Bedeutung |
|---|---|---|
| id | TEXT | UUID |
| arbeitsbereich_id | TEXT | Verweis auf arbeitsbereiche.id |
| eltern_id | TEXT | Verweis auf ordner.id, NULL = oberste Ebene |
| name | TEXT | Ordnername |
| erstellt | TEXT | ISO-Zeitstempel |
| geaendert | TEXT | ISO-Zeitstempel |

### prozess_versionen

| Spalte | Typ | Bedeutung |
|---|---|---|
| id | TEXT | UUID |
| prozess_id | TEXT | Verweis auf prozesse.id |
| version | INTEGER | fortlaufend je Prozess |
| bpmn_xml | TEXT | vollständiges BPMN-2.0-XML |
| quelltext | TEXT | eingesprochener bzw. eingegebener Text |
| ki_modell | TEXT | verwendetes KI-Modell, leer bei Handbearbeitung |
| ki_json | TEXT | Zwischenergebnis der KI (JSON), zur Nachvollziehbarkeit |
| pruefung_json | TEXT | Ergebnis des Regelchecks |
| notiz | TEXT | optional |
| erstellt | TEXT | ISO-Zeitstempel |

Die Quelle einer Version (Oberfläche, KI-Modell, Claude über MCP) hat keine eigene Spalte, `server/versionen.js` leitet sie aus `notiz` und `ki_modell` ab: Die Oberfläche schreibt nur feste Notizformen, jede andere Notiz kommt über MCP. Wiederherstellen legt den alten Stand als neue Version an.

Beim Speichern schickt der Editor `basisVersion` mit (Version, auf der er arbeitet). Ist sie nicht die neueste, antwortet `POST /api/prozesse` mit 409 und `neueste`, ohne zu speichern; nach der Rückfrage kommt die neueste Version als Basis. Ohne `basisVersion` wird nicht geprüft. Entwürfe liegen nur im Browser (`pp.modellEntwurf.<prozess-id>`), jeweils mit ihrer `basisVersion`.

### Weitere Angaben am Schritt (im BPMN-XML)

Namensraum `pp` = `https://prozesspilot.wissen-und-werkzeug.de/schema/wissen`, Beschreibung in `kern/modellierung/wissen.js` (gilt für Editor und Server).

```xml
<bpmn:task id="Task_RechnungPruefen" name="Rechnung prüfen">
  <bpmn:documentation>Arbeitshilfe als Fließtext</bpmn:documentation>
  <bpmn:extensionElements>
    <pp:wissen>
      <pp:dokument>Prüfvermerk, Vorlage V3</pp:dokument>
      <pp:ansprechperson>Kassenleitung</pp:ansprechperson>
      <pp:rechtsgrundlage>§ 33 GemHVO</pp:rechtsgrundlage>
    </pp:wissen>
  </bpmn:extensionElements>
</bpmn:task>
```

Im KI-JSON heißt das Feld `wissen` (`dokumente`, `ansprechpersonen`, `rechtsgrundlagen`, je eine Liste). Es geht nie an die KI und wird bei Änderungen über die id übernommen.

### kommentare (gebaut 19.10.2026, Migration 2)

Kommentare und Ergänzungsvorschläge am Schritt (Schritte, Ereignisse, Gateways der gespeicherten Version).

| Spalte | Typ | Bedeutung |
|---|---|---|
| id | TEXT | UUID |
| prozess_id | TEXT | Verweis auf prozesse.id (wird mit dem Prozess gelöscht) |
| element_id | TEXT | feste ID des BPMN-Elements |
| element_name | TEXT | Name des Elements beim Eintragen |
| art | TEXT | `kommentar` (Hinweis, Frage) oder `vorschlag` (Ergänzung zur Arbeitshilfe) |
| text | TEXT | Inhalt; bei der Übernahme der endgültige, ggf. angepasste Text |
| verfasst_von | TEXT | Name des Kontos |
| status | TEXT | `offen`, `uebernommen` (nur Vorschlag), `erledigt` (nur Kommentar), `abgelehnt` |
| entschieden_von | TEXT | Name des Kontos, das entschieden hat |
| entschieden | TEXT | ISO-Zeitstempel der Entscheidung |
| version_uebernommen | INTEGER | Version, in der ein Vorschlag in die Arbeitshilfe kam |
| erstellt | TEXT | ISO-Zeitstempel |

Ein übernommener Vorschlag wird an die Arbeitshilfe (`documentation`) des Elements angehängt; daraus entsteht eine neue Version. Eine Zuständigkeit je Rolle kommt mit dem Rollenkonzept.

### Leitstand (gebaut 12.12.2026, Migration 5)

Laufbuch für Prozesse, die Claude abarbeitet (Phase 13, `server/leitstand.js`). Führt Buch, steuert nicht. Geschrieben wird nur über MCP; es gibt kein Löschen, nur Abbrechen. Alle Zeiten ISO, Fristen als Tag `JJJJ-MM-TT` in Berliner Zeit.

| Tabelle | Inhalt |
|---|---|
| laeufe | Lauf mit `nummer` (L-12), `prozess_id` **ohne Fremdschlüssel** und festgehaltenem `prozess_name` (Läufe überleben das Löschen des Prozesses), `auftrag`, `status` (`offen`, `abgeschlossen`, `abgebrochen`), `begonnen`, `beendet`, `version_beginn`; Herkunft bei Aufrufen `aufruf_lauf_id` und `aufruf_element_id`/`_name`; Abschluss mit `end_element_id`/`_name`, `ohne_korrektur` (1/0) und `abschluss_notiz` (beim Abbruch der Grund); `letzter_eintrag` für die Ansicht; `erfasst` = Schreibzeit |
| lauf_bezuege | freie Kennungen je Lauf: `art`, `wert` (eindeutig ohne Rücksicht auf Groß- und Kleinschreibung), ungeprüft |
| lauf_eintraege | Verlauf: `nr` fortlaufend je Lauf, `zeit` (beim Nachtragen in der Vergangenheit) und `erfasst`, `art` (Liste `ARTEN` im Code, erweiterbar ohne Migration), `element_id`/`_name`, `version` (setzt der Leitstand: neueste Version beim Schreiben), `text`, optional `wartepunkt_id`, `aufgerufener_lauf_id`, `erkannt_von` (Treffer), `daten` (JSON, z. B. alte und neue Frist) |
| wartepunkte | `element_id`/`_name`, `worauf`, `merkmal`, `erkennung`, `kanal` (`mail`, `system`, `gespraech`, leer = nicht angegeben; Migration 6), `frist` (Tag, oder leer mit `ohne_frist_grund`; Migration 7), `bei_fristablauf`, `weiter_element_id`/`_name`, `status` (`offen`, `geschlossen`), `ergebnis` (`eingetroffen`, `fristablauf`, `entfallen`), `gesetzt` (seit wann gewartet wird), `geschlossen`, `schluss_notiz` |

Nachgetragen heißt: die Zeit des Geschehens (`zeit`, `begonnen`, `gesetzt`) weicht von `erfasst` ab; ohne Nachtrag sind beide gleich. Die Ausgaben tragen dafür `nachgetragen`. Der Stand eines offenen Laufs wird nicht gespeichert: `wartet`, solange ein Wartepunkt offen ist, sonst `laeuft`. Endet ein Lauf, entfallen seine offenen Wartepunkte; endet ein aufgerufener Lauf, steht `aufruf_beendet` im aufrufenden. Elemente werden gegen die neueste Version geprüft. Hat ein Element keinen Namen, steht seine Art dort (z. B. „Ereignisbasiertes Gateway“, Liste `ART_NAMEN`); ältere leere Namen füllt die Ausgabe aus der neuesten Version, ohne die Daten zu ändern. Die für Version 2 vorgesehenen `vorgaenge` (Menschen mit Checkliste) sind davon getrennt.

Art der Wartestelle (Phase 17.3, wird nicht gespeichert, sondern beim Lesen aus dem Modell bestimmt): empfangende Zwischenereignisse (auch angeheftete) tragen `zeit`, `nachricht` oder `bedingt`, ohne Ereignisart `zwischen`; alles andere die Elementart (`aufgabe`, `teilprozess`, `xor`, `und`, `ereignisgateway`, `start`, `ende` …). Es gilt die neueste Version des Prozesses; fehlt das Element dort, die Version, in der der Wartepunkt gesetzt wurde, sonst `unbekannt`. Am ereignisbasierten Gateway nennt `ereignisse` die Ereignisse dahinter mit ihrer Art, und eine Abfrage nach Art findet das Gateway auch darüber. Wartestellen sind empfangende Zwischenereignisse und das ereignisbasierte Gateway, hinter dem ein Nachrichtenereignis liegt. Wird an einem anderen Element gewartet, gibt `wartepunkt_setzen` einen Hinweis, keine Sperre.

Kanal eines Wartepunkts: wo das Ereignis eintrifft. Auch ein Stand im System ist eine Nachricht, die Art allein reicht deshalb nicht. Er kommt aus der Arbeitshilfe, wird beim Setzen angegeben oder mit `wartepunkt_aendern` nachgetragen; fehlt er außer am Zeitereignis, gibt es einen Hinweis. Als Filter heißt `ohne`: kein Kanal angegeben.

Warten ohne Frist (Patrick, 28.12.2026, für interne Übergaben): nur mit `ohne_frist_grund` statt `frist`, nie am Zeitereignis. Ein solcher Wartepunkt wird nie fällig, steht in Listen hinten und kommt über die Lese-Schnittstelle nur mit `alle=1` (`frist` ist dann `null`). An alte Wartepunkte zu erinnern ist Sache des Abnehmers.

Lesen ohne MCP (`server/leitstand-api.js`, Phase 13.3 und 13.4):
- `GET /api/leitstand/fristen?bis=JJJJ-MM-TT` vor der Passwortsperre, nur mit `LEITSTAND_LESETOKEN` (Bearer oder `x-api-token`), `Cache-Control: no-store`. Antwort `{bis, heute, anzahl, fristen}`; je offenem Wartepunkt mit Frist bis `bis` (ohne Angabe heute): `wartepunkt_id`, `frist`, `ohne_frist_grund`, `lauf_id`, `lauf` (L-12), `prozess_id`, `prozess`, `auftrag`, `bezuege` (`art`, `wert`), `element`, `art`, `art_name`, am ereignisbasierten Gateway `ereignisse`, `kanal`, `kanal_name`, `worauf`, `merkmal`, `erkennung`, `bei_fristablauf`, `weiter_bei`, `seit`, `link` (`<adresse>/#lauf=<lauf_id>`). Sortiert nach Frist. Mit `alle=1` statt `bis` kommen alle offenen Wartepunkte ohne Blick auf die Frist (`bis` ist dann `null`), mit `art=` nur die einer Art, mit `kanal=` nur die eines Kanals; alles zusammen möglich. Wartepunkt-ID und Frist zusammen sind beim Abnehmer die Sperre gegen Doppeltes.
- Hinter der Anmeldung für die Ansicht: `GET /api/leitstand/laeufe` (offene Läufe, höchstens 200), `/api/leitstand/laeufe/:id` (Lauf mit Verlauf und Wartepunkten), `/api/leitstand/prozesse/:id/laeufe` (alle Läufe eines Prozesses). Das Register liefert je Prozess `laeufe: {gesamt, offen}`.

Prozessmodell im Lauf (`public/lauf-modell.js` Anzeige, `public/lauf-stand.js` Regeln, Tests `test/lauf-stand.test.js`): nichts davon wird gespeichert, der Browser leitet es aus Verlauf und Modell ab. Offene Läufe zeigen die neueste Version, beendete die ihres letzten Eintrags.
- Erledigt: `schritt_erledigt`, `entscheidung`, `warten_beendet` (außer `entfallen`), `fortgesetzt` nur an einem Gateway, `abgeschlossen` am Endereignis. Dazu alles, was laut Modell zwingend vor einer erledigten oder aktuellen Stelle liegt: an einer exklusiven Zusammenführung nur das Gemeinsame aller Wege, an einer durchlaufenen parallelen alle Zweige. Liegt ein belegtes Element nur auf manchen Wegen zu einer exklusiven Zusammenführung, zählen nur diese; innerhalb von Schleifen gilt das nicht. Der Inhalt eines aufgeklappten Teilprozesses, der durchlaufen ist, wird nicht mit abgeleitet.
- Aktuell: alle offenen Wartepunkte (nächste Frist zuerst), sonst die letzte Stelle im Verlauf; beim Abbruch die mit dem Lauf entfallenen Wartepunkte, sonst die letzte Stelle. Notizen, Treffer und geänderte Fristen verschieben sie nicht. Steht der Lauf vor einer parallelen Zusammenführung, ohne dass sie durchlaufen ist, gelten ihre Zweige nicht als erledigt.
- Der Betrachter (`public/vendor/bpmn-js/bpmn-viewer.production.min.js`) muss dieselbe Version haben wie der Editor und vor ihm geladen werden, beide belegen `BpmnJS`.

## Vorgesehen für Version 2 und 3 (noch nicht angelegt)

Alle hängen über `prozess_id` und, wo sinnvoll, `element_id` am Prozess.

| Tabelle | Zweck |
|---|---|
| fragen | Fragen an den Chatbot, die nicht beantwortet werden konnten (Wissenslücken); kommt mit dem Chatbot (aus Version 1 verschoben am 18.10.2026) |
| vorgaenge | konkrete Vorgänge, die per Checkliste durch einen Prozess laufen |
| vorgang_schritte | Zeitstempel je Vorgang und Schritt (Heatmap, Durchlaufzeiten) |
| nutzung | Aufrufe von Arbeitshilfen (Nutzungsauswertung) |
| interviews | Interviews beim Ausscheiden, Rohtext und übernommene Inhalte |

Neue Tabellen werden in `server/db.js` als weitere Migration ergänzt (`user_version` von SQLite).
