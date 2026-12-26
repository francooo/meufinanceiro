/* Rotas das notas fiscais (fase 2) e do histórico de preços (fase 4).
 *
 *   POST   /api/receipts        nota conferida pela pessoa → grava (e lança o gasto)
 *   GET    /api/receipts?month= notas do mês, com os itens
 *   DELETE /api/receipts/:id    desfazer: some a nota e o gasto que ela lançou
 *   GET    /api/prices?q=&kind=&period=&store=&compared=1
 *                               histórico por produto e loja, com a loja mais barata
 *   PATCH  /api/receipts/:id/items/:idx  peças de um item pesado (informadas à mão)
 *   POST   /api/prices/links    junta dois produtos ("é o mesmo")
 *   DELETE /api/prices/links/:aliasKey  separa de novo
 *   GET    /api/prices/inflation  variação do preço da sua cesta, mês a mês
 *   GET    /api/receipts/summary?month=  raio-X: gasto em mercado/farmácia por loja
 *
 * A leitura da foto (POST /api/receipts/read) fica em assistant.js, junto do
 * cliente da Groq: ela só PROPÕE, não grava nada. */
import { createReceipt, getReceipts, deleteReceipt, getPriceRows, getInflationRows, getProductLinks, setReceiptItemPieces, linkProducts, unlinkProduct, getReceiptTotals, NotFoundError, ConflictError, DuplicateReceiptError, MAX_ID_LENGTH } from "./db.js";
import { receiptProblem, receiptRows, priceReport, normalizeProductName, basketInflation, marketSummary, prevMonthOf } from "./receipt-core.js";

const MONTH_RE = /^\d{4}-\d{2}$/;
const validId = (id) => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH;
const PERIOD_DAYS = { "30d": 30, "90d": 90, "365d": 365 };
const validKey = (k) => typeof k === "string" && k.length > 0 && k.length <= 200;
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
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
      const [rows, links] = await Promise.all([getInflationRows(req.userEmail), getProductLinks(req.userEmail)]);
      res.json(basketInflation(rows, links));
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
    const str = (v) => (typeof v === "string" ? v : "");
    const q = normalizeProductName(str(req.query.q));
    const kind = str(req.query.kind);
    const period = str(req.query.period) || "all";
    if (kind && !["mercado", "farmacia"].includes(kind)) return res.status(400).json({ error: "Tipo inválido. Use mercado ou farmacia." });
    if (period !== "all" && !PERIOD_DAYS[period]) return res.status(400).json({ error: "Período inválido. Use 30d, 90d, 365d ou all." });
    const since = period === "all" ? "" : daysAgo(PERIOD_DAYS[period]);
    try {
      const [rows, links] = await Promise.all([getPriceRows(req.userEmail, { kind, since }), getProductLinks(req.userEmail)]);
      const out = priceReport(rows, links, { q, store: str(req.query.store).slice(0, 120), compared: req.query.compared === "1" });
      res.json({ ...out, products: out.products.slice(0, 200) });
    } catch (err) {
      console.error("GET /api/prices failed:", err);
      res.status(500).json({ error: "Falha ao carregar os preços." });
    }
  });

  app.patch("/api/receipts/:id/items/:idx", requireAuth, async (req, res) => {
    const idx = Number(req.params.idx);
    if (!validId(req.params.id) || !Number.isInteger(idx) || idx < 0) return res.status(400).json({ error: "Item inválido." });
    const p = req.body?.pieces;
    if (!(p === null || (Number.isInteger(p) && p >= 1 && p <= 999))) return res.status(400).json({ error: "Peças: um número inteiro de 1 a 999." });
    try {
      res.json({ ok: true, ...(await setReceiptItemPieces(req.userEmail, req.params.id, idx, p)) });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error("PATCH /api/receipts/:id/items/:idx failed:", err);
      res.status(500).json({ error: "Falha ao gravar as peças." });
    }
  });

  app.post("/api/prices/links", requireAuth, async (req, res) => {
    const { aliasKey, targetKey } = req.body || {};
    if (!validKey(aliasKey) || !validKey(targetKey)) return res.status(400).json({ error: "Produtos inválidos." });
    if (aliasKey === targetKey) return res.status(400).json({ error: "Escolha outro produto para juntar." });
    try {
      res.json({ ok: true, ...(await linkProducts(req.userEmail, aliasKey, targetKey)) });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
      console.error("POST /api/prices/links failed:", err);
      res.status(500).json({ error: "Falha ao juntar os produtos." });
    }
  });

  app.delete("/api/prices/links/:aliasKey", requireAuth, async (req, res) => {
    if (!validKey(req.params.aliasKey)) return res.status(400).json({ error: "Produto inválido." });
    try {
      res.json({ ok: true, ...(await unlinkProduct(req.userEmail, req.params.aliasKey)) });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error("DELETE /api/prices/links/:aliasKey failed:", err);
      res.status(500).json({ error: "Falha ao separar os produtos." });
    }
  });
}
