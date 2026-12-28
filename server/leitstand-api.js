// Leitstand über HTTP, nur lesend (geschrieben wird über MCP, server/mcp.js).
// fristenRouter: fällige Fristen für andere Programme (z. B. das WorkDESK), eigener Lesezugang LEITSTAND_LESETOKEN, vor der Passwortsperre.
// leitstandRouter: Daten für die Ansicht im Atelier, hinter der Passwortsperre.
import crypto from "node:crypto";
import express from "express";
import { config } from "./config.js";
import { LeitstandFehler } from "./leitstand.js";

function gleich(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function tokenAus(req) {
  const auth = req.get("authorization") || "";
  if (/^bearer /i.test(auth)) return auth.slice(7).trim();
  return String(req.get("x-api-token") || "").trim();
}

function jaNein(wert, feld) {
  if (wert === undefined || wert === "" || wert === "0") return false;
  if (wert === "1") return true;
  throw new LeitstandFehler(`${feld} muss 1 oder 0 sein.`);
}

const basisUrl = (req) => `${req.protocol}://${req.get("host")}`;

// GET /api/leitstand/fristen?bis=JJJJ-MM-TT        fällige: Frist bis einschließlich bis (Standard heute, Berliner Zeit)
// GET /api/leitstand/fristen?alle=1                alle offenen Wartepunkte offener Läufe, ohne Blick auf die Frist, auch ohne Frist (frist: null)
// Beides mit &art=nachricht (zeit, bedingt, aufgabe ...) und &kanal=mail (system, gespraech, ohne) begrenzbar (Phase 17.3).
// Wartepunkt-ID und Frist zusammen erkennen eine Fälligkeit wieder; nach einer Verlängerung ist es eine neue.
export function fristenRouter({ db }) {
  const router = express.Router();

  router.get("/", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!config.leitstandLesetoken) return res.status(503).json({ fehler: "Die Fristen-Schnittstelle ist nicht eingerichtet (LEITSTAND_LESETOKEN fehlt)." });
    const token = tokenAus(req);
    if (!token || !gleich(token, config.leitstandLesetoken)) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return res.status(401).json({ fehler: "Zugang verweigert: Token fehlt oder stimmt nicht." });
    }
    try {
      const ergebnis = db.leitstand.faelligeFristen({ bis: req.query.bis, alle: jaNein(req.query.alle, "alle"), art: req.query.art, kanal: req.query.kanal });
      const basis = basisUrl(req);
      return res.json({
        ...ergebnis,
        anzahl: ergebnis.fristen.length,
        fristen: ergebnis.fristen.map((f) => ({ ...f, link: `${basis}/#lauf=${encodeURIComponent(f.lauf_id)}` }))
      });
    } catch (error) {
      if (error instanceof LeitstandFehler) return res.status(400).json({ fehler: error.message });
      console.error("Fristen-Schnittstelle fehlgeschlagen:", error);
      return res.status(500).json({ fehler: "Unerwarteter Fehler." });
    }
  });

  router.all("/", (req, res) => res.status(405).set("Allow", "GET").json({ fehler: "Nur GET." }));
  return router;
}

// Für die Ansicht im Atelier; alle Arbeitsbereiche, alle Konten sehen alles
export function leitstandRouter({ db }) {
  const router = express.Router();
  const ls = db.leitstand;

  const antworte = (res, fn) => {
    try {
      return res.json(fn());
    } catch (error) {
      if (error instanceof LeitstandFehler) return res.status(404).json({ fehler: error.message });
      console.error("Leitstand fehlgeschlagen:", error);
      return res.status(500).json({ fehler: "Unerwarteter Fehler im Leitstand." });
    }
  };

  // Offene Läufe (läuft und wartet), zuletzt bewegte zuerst
  router.get("/laeufe", (req, res) => antworte(res, () => ({ laeufe: ls.suchen({ stand: "offen", max: 200 }) })));

  // Ein Lauf mit Wartepunkten und Verlauf
  router.get("/laeufe/:id", (req, res) => antworte(res, () => ls.lauf(req.params.id)));

  // Alle Läufe eines Prozesses, auch abgeschlossene und abgebrochene (auch für gelöschte Prozesse)
  router.get("/prozesse/:id/laeufe", (req, res) => antworte(res, () => {
    const ergebnis = ls.laeufeDesProzesses(req.params.id, { max: 200 });
    const prozess = db.holeProzess(req.params.id);
    return { prozess_id: req.params.id, prozess: prozess ? prozess.name : ergebnis.laeufe[0]?.prozess || "", prozess_geloescht: !prozess, ...ergebnis };
  }));

  return router;
}
