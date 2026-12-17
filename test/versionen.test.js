// Versionen in der Oberfläche: Liste mit Quelle, ansehen, wiederherstellen, kein stilles Überschreiben
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.APP_PASSWORD = "geheim";
process.env.MCP_TOKEN = "test-token";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const xml = fs.readFileSync(path.join(__dirname, "fixtures", "teilprozesse.bpmn"), "utf8");

const { erstelleApp } = await import("../server/index.js");
const { oeffneDatenbank } = await import("../server/db.js");
const { quelleDerVersion, QUELLEN } = await import("../server/versionen.js");

let server;
let basis;
let tmp;
let cookie = "";

async function api(pfad, { method = "GET", body } = {}) {
  const res = await fetch(`${basis}${pfad}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return { status: res.status, json: await res.json() };
}

async function rufe(name, args) {
  const res = await fetch(`${basis}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "x-api-token": "test-token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
  });
  return JSON.parse((await res.json()).result.content[0].text);
}

const speichere = (body) => api("/api/prozesse", { method: "POST", body: { name: "Webinar", bpmnXml: xml, ...body } });

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pp-versionen-"));
  const app = erstelleApp({ db: oeffneDatenbank(tmp), llm: async () => ({ content: "{}" }) });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  basis = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("Versionen nur angemeldet", async () => {
  assert.equal((await api("/api/prozesse/x/versionen")).status, 401);
  assert.equal((await api("/api/prozesse/x/versionen/1/wiederherstellen", { method: "POST" })).status, 401);
  assert.equal((await api("/api/anmelden", { method: "POST", body: { passwort: "geheim" } })).status, 200);
});

test("Quelle folgt aus der Notiz, auch ohne KI-Modell und bei übernommenem KI-Modell", () => {
  const faelle = [
    [{ notiz: "", ki_modell: "" }, QUELLEN.oberflaeche],
    [{ notiz: "", ki_modell: "myra/qwen" }, QUELLEN.ki],
    [{ notiz: "Geändert per Anweisung: Schritt über Claude Desktop ergänzen", ki_modell: "myra/qwen" }, QUELLEN.ki],
    [{ notiz: "Vorschlag von Hauptkonto übernommen (Hauptkonto): Antrag\nprüfen", ki_modell: "claude-desktop" }, QUELLEN.oberflaeche],
    [{ notiz: "Version 2 wiederhergestellt", ki_modell: "claude-desktop" }, QUELLEN.oberflaeche],
    [{ notiz: "Version 2 wiederhergestellt über Claude Desktop", ki_modell: "" }, QUELLEN.mcp],
    [{ notiz: "Erzeugt über Claude Desktop", ki_modell: "deepseek/x" }, QUELLEN.mcp],
    [{ notiz: "Endereignis umbenannt", ki_modell: "" }, QUELLEN.mcp]
  ];
  for (const [version, quelle] of faelle) assert.equal(quelleDerVersion(version), quelle, version.notiz);
});

test("Veralteter Stand wird nicht still gespeichert", async () => {
  const { id, version } = (await speichere({ basisVersion: null })).json;
  assert.equal(version, 1);
  assert.equal((await speichere({ prozessId: id, basisVersion: 1 })).json.version, 2);
  await rufe("bpmn_xml_speichern", { prozess_id: id, bpmn_xml: xml, notiz: "Einstieg geändert" });

  for (const basisVersion of [2, null]) {
    const abgelehnt = await speichere({ prozessId: id, basisVersion, name: "Überschrieben" });
    assert.equal(abgelehnt.status, 409);
    assert.equal(abgelehnt.json.neueste.version, 3);
    assert.equal(abgelehnt.json.neueste.quelle, QUELLEN.mcp);
  }
  const prozess = (await api(`/api/prozesse/${id}`)).json;
  assert.equal(prozess.name, "Webinar");
  assert.deepEqual(prozess.versionen.map((v) => v.version), [3, 2, 1]);

  // Nach der Rückfrage mit der gemeldeten Version als Basis
  assert.equal((await speichere({ prozessId: id, basisVersion: 3 })).json.version, 4);
});

test("Versionsliste, ansehen und wiederherstellen", async () => {
  const { id } = (await speichere({ quelltext: "erster Text" })).json;
  await speichere({ prozessId: id, basisVersion: 1, quelltext: "zweiter Text", kiModell: "myra/qwen" });
  assert.equal((await api(`/api/prozesse/${id}/versionen/1`)).json.quelltext, "erster Text");

  const neu = await api(`/api/prozesse/${id}/versionen/1/wiederherstellen`, { method: "POST" });
  assert.deepEqual(neu.json, { id, version: 3 });
  const liste = (await api(`/api/prozesse/${id}/versionen`)).json;
  assert.deepEqual(liste.map((v) => [v.version, v.notiz, v.quelle]), [
    [3, "Version 1 wiederhergestellt", QUELLEN.oberflaeche],
    [2, "", QUELLEN.ki],
    [1, "", QUELLEN.oberflaeche]
  ]);
  assert.ok(liste.every((v) => v.erstellt));
  assert.equal((await api(`/api/prozesse/${id}`)).json.aktuell.quelltext, "erster Text");

  assert.equal((await api(`/api/prozesse/${id}/versionen/9`)).status, 404);
  assert.equal((await api(`/api/prozesse/${id}/versionen/9/wiederherstellen`, { method: "POST" })).status, 404);
  assert.equal((await api("/api/prozesse/fehlt/versionen")).status, 404);
});
