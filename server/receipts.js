/* Rotas das notas fiscais (fase 2) e do histórico de preços (fase 4).
 *
 *   POST   /api/receipts        nota conferida pela pessoa → grava (e lança o gasto)
 *   GET    /api/receipts?month= notas do mês, com os itens
 *   DELETE /api/receipts/:id    desfazer: some a nota e o gasto que ela lançou
 *   GET    /api/prices?q=       histórico de preços por produto e loja
 *   GET    /api/prices/inflation  variação do preço da sua cesta, mês a mês
 *   GET    /api/receipts/summary?month=  raio-X: gasto em mercado/farmácia por loja
 *
 * A leitura da foto (POST /api/receipts/read) fica em assistant.js, junto do
 * cliente da Groq: ela só PROPÕE, não grava nada. */
import { createReceipt, getReceipts, deleteReceipt, getPriceRows, getInflationRows, getReceiptTotals, NotFoundError, ConflictError, DuplicateReceiptError, MAX_ID_LENGTH } from "./db.js";
import { receiptProblem, receiptRows, buildPriceHistory, normalizeProductName, basketInflation, marketSummary, prevMonthOf } from "./receipt-core.js";

const MONTH_RE = /^\d{4}-\d{2}$/;
const validId = (id) => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH;
const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

export function registerReceiptRoutes(app, { requireAuth }) {
  app.post("/api/receipts", requireAuth, async (req, res) => {
    const b = req.body || {};
    if (!validId(b.id)) return res.status(400).json({ error: "Id inválido." });
    const problem = receiptProblem(b);
    if (problem) return res.status(400).json({ error: problem });
    const createExpense = b.createExpense === true;
    if (createExpense && !validId(b.expenseId)) return res.status(400).json({ error: "Id do gasto inválido." });
    const markDoneIds = Array.isArray(b.markDoneIds) ? b.markDoneIds.filter(validId).slice(0, 500) : [];
    try {
      const out = await createReceipt(req.userEmail, b.id, receiptRows(b), {
        createExpense,
        expenseId: b.expenseId,
        paymentMethod: text(b.paymentMethod, 60),
        category: text(b.category, 60),
        markDoneIds,
      });
      res.status(out.created ? 201 : 200).json({ ok: true, id: b.id, ...out });
    } catch (err) {
      if (err instanceof DuplicateReceiptError) return res.status(409).json({ error: err.message, receiptId: err.receiptId });
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
      console.error("POST /api/receipts failed:", err);
      res.status(500).json({ error: "Falha ao salvar a nota." });
    }
  });

  app.get("/api/receipts", requireAuth, async (req, res) => {
    const { month } = req.query;
    if (typeof month !== "string" || !MONTH_RE.test(month)) return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
    try {
      res.json({ receipts: await getReceipts(req.userEmail, month) });
    } catch (err) {
      console.error("GET /api/receipts failed:", err);
      res.status(500).json({ error: "Falha ao carregar as notas." });
    }
  });

  app.delete("/api/receipts/:id", requireAuth, async (req, res) => {
    try {
      const out = await deleteReceipt(req.userEmail, req.params.id);
      res.json({ ok: true, ...out });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error("DELETE /api/receipts/:id failed:", err);
      res.status(500).json({ error: "Falha ao apagar a nota." });
    }
  });

  app.get("/api/prices/inflation", requireAuth, async (req, res) => {
    try {
      res.json(basketInflation(await getInflationRows(req.userEmail)));
    } catch (err) {
      console.error("GET /api/prices/inflation failed:", err);
      res.status(500).json({ error: "Falha ao calcular a inflação da cesta." });
    }
  });

  app.get("/api/receipts/summary", requireAuth, async (req, res) => {
    const { month } = req.query;
    if (typeof month !== "string" || !MONTH_RE.test(month)) return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
    const prev = prevMonthOf(month);
    try {
      res.json(marketSummary(await getReceiptTotals(req.userEmail, [month, prev]), month, prev));
    } catch (err) {
      console.error("GET /api/receipts/summary failed:", err);
      res.status(500).json({ error: "Falha ao montar o resumo do mês." });
    }
  });

  app.get("/api/prices", requireAuth, async (req, res) => {
    const q = normalizeProductName(typeof req.query.q === "string" ? req.query.q : "");
    try {
      const products = buildPriceHistory(await getPriceRows(req.userEmail, q));
      res.json({ products: products.slice(0, 200) });
    } catch (err) {
      console.error("GET /api/prices failed:", err);
      res.status(500).json({ error: "Falha ao carregar os preços." });
    }
  });
}
