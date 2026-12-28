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
 *   GET    /api/prices/duplicates       pares que parecem o mesmo produto
 *   POST   /api/prices/duplicates/dismiss  "não são iguais"
 *   PATCH  /api/receipts/:id    corrigir loja e nomes dos itens (valores não mudam)
 *   GET    /api/receipts/:id/suggestions  nomes sugeridos para os itens (corrigir)
 *   GET    /api/stores          lojas da pessoa, com o nome exibido
 *   PUT    /api/stores/:key     dar nome a uma loja
 *   GET    /api/cnpj/:cnpj      nome oficial de um CNPJ (BrasilAPI, com cache)
 *   GET    /api/prices/inflation  variação do preço da sua cesta, mês a mês
 *   GET    /api/receipts/summary?month=  raio-X: gasto em mercado/farmácia por loja
 *
 * A leitura da foto (POST /api/receipts/read) fica em assistant.js, junto do
 * cliente da Groq: ela só PROPÕE, não grava nada. */
import { getStores, getStoreLabels, renameStore, updateReceipt, getDismissedPairs, dismissPair, hitRateLimit, getNameHistory, getReceiptForSuggestions } from "./db.js";
import { lookupCnpj } from "./cnpj-lookup.js";
import { createReceipt, getReceipts, deleteReceipt, getPriceRows, getInflationRows, getProductLinks, setReceiptItemPieces, linkProducts, unlinkProduct, getReceiptTotals, NotFoundError, ConflictError, DuplicateReceiptError, MAX_ID_LENGTH } from "./db.js";
import { validCnpj, buildPriceHistory, duplicatePairs, titleCase, suggestNames } from "./receipt-core.js";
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
      const rows = receiptRows(b);
      /* Guarda o nome oficial da loja no cache antes de gravar. Falha na
         consulta não impede a nota (fica o nome lido; o log registra). */
      if (rows.cnpj) await lookupCnpj(rows.cnpj);
      const out = await createReceipt(req.userEmail, b.id, rows, {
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
      const [rows, links, labels] = await Promise.all([getPriceRows(req.userEmail, { kind, since }), getProductLinks(req.userEmail), getStoreLabels(req.userEmail)]);
      for (const r of rows) r.store = labels.get(r.storeKey) || r.store;
      const out = priceReport(rows, links, { q, store: str(req.query.store).slice(0, 120), compared: req.query.compared === "1" });
      res.json({ ...out, products: out.products.slice(0, 200) });
    } catch (err) {
      console.error("GET /api/prices failed:", err);
      res.status(500).json({ error: "Falha ao carregar os preços." });
    }
  });

  app.get("/api/prices/duplicates", requireAuth, async (req, res) => {
    try {
      const [rows, links, dismissed] = await Promise.all([getPriceRows(req.userEmail), getProductLinks(req.userEmail), getDismissedPairs(req.userEmail)]);
      res.json({ pairs: duplicatePairs(buildPriceHistory(rows, links), dismissed) });
    } catch (err) {
      console.error("GET /api/prices/duplicates failed:", err);
      res.status(500).json({ error: "Falha ao procurar produtos repetidos." });
    }
  });

  app.post("/api/prices/duplicates/dismiss", requireAuth, async (req, res) => {
    const { a, b } = req.body || {};
    if (!validKey(a) || !validKey(b) || a === b) return res.status(400).json({ error: "Produtos inválidos." });
    try {
      res.json({ ok: true, ...(await dismissPair(req.userEmail, a, b)) });
    } catch (err) {
      console.error("POST /api/prices/duplicates/dismiss failed:", err);
      res.status(500).json({ error: "Falha ao gravar." });
    }
  });

  app.patch("/api/receipts/:id", requireAuth, async (req, res) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "Nota inválida." });
    const b = req.body || {};
    const patch = {};
    if (b.storeName !== undefined) {
      patch.storeName = text(b.storeName, 120);
      if (!patch.storeName) return res.status(400).json({ error: "Nome da loja obrigatório." });
    }
    if (b.cnpj !== undefined) {
      if (b.cnpj === null || b.cnpj === "") patch.cnpj = null;
      else {
        patch.cnpj = validCnpj(b.cnpj);
        if (!patch.cnpj) return res.status(400).json({ error: "CNPJ inválido. Confira os 14 dígitos." });
      }
    }
    if (b.items !== undefined) {
      if (!Array.isArray(b.items) || b.items.length > 150) return res.status(400).json({ error: "Itens inválidos." });
      patch.items = [];
      for (const it of b.items) {
        const name = text(it?.name, 200);
        if (!Number.isInteger(it?.idx) || it.idx < 0 || !name) return res.status(400).json({ error: "Todo item precisa de nome." });
        patch.items.push({ idx: it.idx, name });
      }
    }
    try {
      if (patch.cnpj) await lookupCnpj(patch.cnpj);
      res.json({ ok: true, ...(await updateReceipt(req.userEmail, req.params.id, patch)) });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error("PATCH /api/receipts/:id failed:", err);
      res.status(500).json({ error: "Falha ao corrigir a nota." });
    }
  });

  /* Mesmas sugestões da conferência, para uma nota já salva: o nome usado em
     outra nota da mesma loja com a mesma descrição, ou o produto mais parecido.
     Só sugere; quem grava é o PATCH acima, depois que a pessoa aceita. */
  app.get("/api/receipts/:id/suggestions", requireAuth, async (req, res) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "Nota inválida." });
    try {
      const { storeKey, items } = await getReceiptForSuggestions(req.userEmail, req.params.id);
      const history = await getNameHistory(req.userEmail, { excludeReceiptId: req.params.id });
      const names = suggestNames(items, history, storeKey);
      res.json({ items: items.map((it, i) => (names[i] ? { idx: it.idx, ...names[i] } : null)).filter(Boolean) });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error("GET /api/receipts/:id/suggestions failed:", err);
      res.status(500).json({ error: "Falha ao buscar sugestões." });
    }
  });

  app.get("/api/stores", requireAuth, async (req, res) => {
    try {
      const stores = await getStores(req.userEmail);
      res.json({
        stores: stores.map((s) => ({
          key: s.key, cnpj: s.cnpj, label: s.label, customName: s.customName, readName: s.readName,
          official: titleCase(s.fantasia || s.razao || "") || null,
        })),
      });
    } catch (err) {
      console.error("GET /api/stores failed:", err);
      res.status(500).json({ error: "Falha ao carregar as lojas." });
    }
  });

  app.put("/api/stores/:key", requireAuth, async (req, res) => {
    if (!validKey(req.params.key)) return res.status(400).json({ error: "Loja inválida." });
    const n = req.body?.name;
    if (!(n === null || n === "" || (typeof n === "string" && n.trim().length <= 60))) return res.status(400).json({ error: "Nome inválido (até 60 caracteres)." });
    try {
      res.json({ ok: true, ...(await renameStore(req.userEmail, req.params.key, typeof n === "string" ? n.trim() : null)) });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error("PUT /api/stores/:key failed:", err);
      res.status(500).json({ error: "Falha ao renomear a loja." });
    }
  });

  app.get("/api/cnpj/:cnpj", requireAuth, async (req, res) => {
    const cnpj = validCnpj(req.params.cnpj);
    if (!cnpj) return res.status(400).json({ error: "CNPJ inválido. Confira os 14 dígitos." });
    try {
      if (!(await hitRateLimit(`cnpj:${req.userEmail}`, 30, 3600))) return res.status(429).json({ error: "Muitas consultas. Tente mais tarde." });
      const out = await lookupCnpj(cnpj);
      if (!out) return res.status(503).json({ error: "Consulta de CNPJ desligada." });
      if (out.error) return res.status(503).json({ error: out.error });
      if (out.notFound) return res.status(404).json({ error: "CNPJ não encontrado na Receita." });
      res.json({ cnpj, label: titleCase(out.fantasia || out.razao || ""), razao: out.razao, bairro: out.bairro, municipio: out.municipio, uf: out.uf });
    } catch (err) {
      console.error("GET /api/cnpj/:cnpj failed:", err);
      res.status(500).json({ error: "Falha ao consultar o CNPJ." });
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
