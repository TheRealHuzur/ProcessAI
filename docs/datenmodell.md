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
