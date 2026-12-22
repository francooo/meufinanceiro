/* Rotas da despensa (fase 6). A previsão é calculada a cada leitura
   (pantry-core.js); só as correções da pessoa são gravadas. */
import { getPantrySources, setPantryMark, NotFoundError, MAX_ID_LENGTH } from "./db.js";
import { buildPantry } from "./pantry-core.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ["out", "have"];

export function registerPantryRoutes(app, { requireAuth }) {
  /* `today` é o hoje do aparelho (o fuso é o da pessoa, não o da Vercel). */
  app.get("/api/pantry", requireAuth, async (req, res) => {
    const today = String(req.query.today || "");
    if (!DATE_RE.test(today)) return res.status(400).json({ error: "Data inválida. Use AAAA-MM-DD." });
    try {
      const sources = await getPantrySources(req.userEmail);
      const pantries = sources.map((s) => ({
        householdId: s.householdId,
        name: s.name,
        items: buildPantry({ today, purchases: s.purchases, marks: s.marks, pending: s.pending }),
      }));
      res.json({ pantries });
    } catch (err) {
      console.error("GET /api/pantry failed:", err);
      res.status(500).json({ error: "Falha ao carregar a despensa." });
    }
  });

  app.post("/api/pantry/marks", requireAuth, async (req, res) => {
    const { householdId, key, kind, date } = req.body || {};
    if (householdId != null && !(typeof householdId === "string" && householdId.length > 0 && householdId.length <= MAX_ID_LENGTH)) {
      return res.status(400).json({ error: "Casa inválida." });
    }
    if (typeof key !== "string" || !key.trim() || key.length > 120) return res.status(400).json({ error: "Produto inválido." });
    if (kind != null && !KINDS.includes(kind)) return res.status(400).json({ error: "Marca inválida." });
    if (typeof date !== "string" || !DATE_RE.test(date)) return res.status(400).json({ error: "Data inválida. Use AAAA-MM-DD." });
    try {
      await setPantryMark(req.userEmail, householdId || null, key, kind || null, date);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error("POST /api/pantry/marks failed:", err);
      res.status(500).json({ error: "Falha ao salvar a marca da despensa." });
    }
  });
}
