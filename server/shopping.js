/* Rotas das listas de compras (Mercado e Farmácia, fase 1).

   A escrita é POR ITEM: o Modo Mercado marca itens a toda hora e, com a casa
   compartilhada (fase 3), duas pessoas vão gravar ao mesmo tempo — com o PUT
   da coleção inteira ganharia quem gravou por último. A rota antiga
   (/api/shopping?list=…) continua em app.js para o app desatualizado e só age
   na lista padrão de cada tipo. */
import {
  getShoppingLists, getShoppingItems, createShoppingList, updateShoppingList, createListItem, updateListItem,
  deleteListItem, moveListItems, mergeShoppingLists, checkoutShoppingList, shareShoppingList, NotFoundError, ConflictError,
  ForbiddenError, MAX_ID_LENGTH, getListTypes, createListType, updateListType,
} from "./db.js";
import { LIST_KINDS, sanitizeItemFields, itemProblem } from "./shopping-core.js";
import {
  validListTypeId, validListTypeName, reservedListTypeName, validListTypeColor, validListTypeIcon,
} from "./list-types-core.js";

const MONTH_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_MOVE = 500;

const validId = (id) => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH;
const filled = (v) => typeof v === "string" && v.trim() !== "";
const validBudget = (v) => v == null || (typeof v === "number" && Number.isFinite(v) && v >= 0);

function fail(res, err, route, label) {
  if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
  if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
  if (err instanceof ForbiddenError) return res.status(403).json({ error: err.message });
  console.error(`${route} failed:`, err);
  return res.status(500).json({ error: `Falha ao ${label}.` });
}

export function registerShoppingRoutes(app, { requireAuth }) {
  app.get("/api/shopping/lists", requireAuth, async (req, res) => {
    try {
      /* types: os tipos cadastrados que a pessoa enxerga (as abas além de
         Mercado e Farmácia). Vem junto para as abas chegarem com as listas. */
      const [lists, items, types] = await Promise.all([
        getShoppingLists(req.userEmail), getShoppingItems(req.userEmail), getListTypes(req.userEmail),
      ]);
      res.json({ lists, items, types });
    } catch (err) {
      fail(res, err, "GET /api/shopping/lists", "carregar as listas");
    }
  });

  app.post("/api/shopping/lists", requireAuth, async (req, res) => {
    const b = req.body || {};
    if (!validId(b.id)) return res.status(400).json({ error: "Id inválido." });
    if (!LIST_KINDS.includes(b.kind) && !validListTypeId(b.kind)) return res.status(400).json({ error: "Tipo de lista inválido." });
    if (!filled(b.name)) return res.status(400).json({ error: "Nome obrigatório." });
    if (!validBudget(b.budget)) return res.status(400).json({ error: "Orçamento inválido." });
    if (b.householdId != null && !validId(b.householdId)) return res.status(400).json({ error: "Casa inválida." });
    if (b.householdId && b.id.startsWith("default-")) return res.status(400).json({ error: "Id inválido." });
    try {
      const created = await createShoppingList(req.userEmail, { ...b, name: b.name.trim() });
      res.status(created ? 201 : 200).json({ ok: true, id: b.id, created });
    } catch (err) {
      fail(res, err, "POST /api/shopping/lists", "criar a lista");
    }
  });

  /* ---------- tipos de lista (list-types-core.js) ---------- */
  app.get("/api/list-types", requireAuth, async (req, res) => {
    try {
      res.json({ types: await getListTypes(req.userEmail) });
    } catch (err) {
      fail(res, err, "GET /api/list-types", "carregar os tipos de lista");
    }
  });

  const typeProblem = (b, creating) => {
    if (creating || b.name !== undefined) {
      if (!validListTypeName(b.name)) return "Dê um nome ao tipo de lista (até 40 caracteres).";
      if (reservedListTypeName(b.name)) return "Mercado e Farmácia já existem. Escolha outro nome.";
    }
    if (b.color != null && !validListTypeColor(b.color)) return "Cor inválida.";
    if (b.icon != null && !validListTypeIcon(b.icon)) return "Ícone inválido.";
    if (b.categoryId != null && !validId(b.categoryId)) return "Categoria inválida.";
    if (b.archived !== undefined && typeof b.archived !== "boolean") return "Pedido inválido.";
    return null;
  };

  app.post("/api/list-types", requireAuth, async (req, res) => {
    const b = req.body || {};
    if (!validListTypeId(b.id)) return res.status(400).json({ error: "Id inválido." });
    const problem = typeProblem(b, true);
    if (problem) return res.status(400).json({ error: problem });
    try {
      const id = await createListType(req.userEmail, { ...b, name: b.name.trim() });
      res.status(201).json({ ok: true, id });
    } catch (err) {
      fail(res, err, "POST /api/list-types", "criar o tipo de lista");
    }
  });

  app.put("/api/list-types/:id", requireAuth, async (req, res) => {
    const b = req.body || {};
    const problem = typeProblem(b, false);
    if (problem) return res.status(400).json({ error: problem });
    try {
      await updateListType(req.userEmail, req.params.id, {
        name: b.name, color: b.color, icon: b.icon, archived: b.archived,
        categoryId: "categoryId" in b ? b.categoryId ?? null : undefined,
      });
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, "PUT /api/list-types/:id", "salvar o tipo de lista");
    }
  });

  app.patch("/api/shopping/lists/:id", requireAuth, async (req, res) => {
    const b = req.body || {};
    const patch = {};
    if ("name" in b) {
      if (!filled(b.name)) return res.status(400).json({ error: "Nome obrigatório." });
      patch.name = b.name.trim();
    }
    if ("budget" in b) {
      if (!validBudget(b.budget)) return res.status(400).json({ error: "Orçamento inválido." });
      patch.budget = b.budget ?? null;
    }
    if ("order" in b) {
      if (b.order != null && !Number.isInteger(b.order)) return res.status(400).json({ error: "Ordem inválida." });
      patch.order = b.order ?? null;
    }
    if ("archived" in b) patch.archived = !!b.archived;
    try {
      await updateShoppingList(req.userEmail, req.params.id, patch);
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, "PATCH /api/shopping/lists/:id", "salvar a lista");
    }
  });

  /* Compartilhar com uma casa (householdId) ou tornar pessoal (null). A
     resposta traz de onde a lista saiu, para o "Desfazer". */
  app.post("/api/shopping/lists/:id/share", requireAuth, async (req, res) => {
    const { householdId } = req.body || {};
    if (householdId != null && !validId(householdId)) return res.status(400).json({ error: "Casa inválida." });
    try {
      const out = await shareShoppingList(req.userEmail, req.params.id, householdId || null);
      res.json({ ok: true, ...out });
    } catch (err) {
      fail(res, err, "POST /api/shopping/lists/:id/share", "compartilhar a lista");
    }
  });

  app.post("/api/shopping/items", requireAuth, async (req, res) => {
    const b = req.body || {};
    if (!validId(b.id)) return res.status(400).json({ error: "Id inválido." });
    if (!validId(b.listId)) return res.status(400).json({ error: "Lista inválida." });
    const problem = itemProblem(b, true);
    if (problem) return res.status(400).json({ error: problem });
    if (b.order != null && !Number.isInteger(b.order)) return res.status(400).json({ error: "Ordem inválida." });
    try {
      const created = await createListItem(req.userEmail, {
        ...sanitizeItemFields(b), id: b.id, listId: b.listId, order: b.order ?? null,
      });
      res.status(created ? 201 : 200).json({ ok: true, id: b.id, created });
    } catch (err) {
      fail(res, err, "POST /api/shopping/items", "salvar o item");
    }
  });

  /* Mover antes de /items/:id: senão "move" seria lido como um id. */
  app.post("/api/shopping/items/move", requireAuth, async (req, res) => {
    const { ids, toListId } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_MOVE || !ids.every(validId)) {
      return res.status(400).json({ error: "Itens inválidos." });
    }
    if (!validId(toListId)) return res.status(400).json({ error: "Lista inválida." });
    try {
      const moved = await moveListItems(req.userEmail, [...new Set(ids)], toListId);
      res.json({ ok: true, moved });
    } catch (err) {
      fail(res, err, "POST /api/shopping/items/move", "mover os itens");
    }
  });

  app.patch("/api/shopping/items/:id", requireAuth, async (req, res) => {
    const b = req.body || {};
    const problem = itemProblem(b, false);
    if (problem) return res.status(400).json({ error: problem });
    if ("order" in b && b.order != null && !Number.isInteger(b.order)) return res.status(400).json({ error: "Ordem inválida." });
    if (b.date != null && !(typeof b.date === "string" && DATE_RE.test(b.date))) {
      return res.status(400).json({ error: "Data inválida. Use AAAA-MM-DD." });
    }
    const patch = sanitizeItemFields(b);
    if ("order" in b) patch.order = b.order ?? null;
    if ("inCart" in b) patch.inCart = !!b.inCart;
    if ("done" in b) patch.done = !!b.done;
    if (b.date) patch.date = b.date;
    try {
      await updateListItem(req.userEmail, req.params.id, patch);
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, "PATCH /api/shopping/items/:id", "salvar o item");
    }
  });

  app.delete("/api/shopping/items/:id", requireAuth, async (req, res) => {
    try {
      const deleted = await deleteListItem(req.userEmail, req.params.id);
      res.json({ ok: true, deleted });
    } catch (err) {
      fail(res, err, "DELETE /api/shopping/items/:id", "apagar o item");
    }
  });

  app.post("/api/shopping/lists/:id/merge", requireAuth, async (req, res) => {
    const { intoListId } = req.body || {};
    if (!validId(intoListId)) return res.status(400).json({ error: "Lista inválida." });
    try {
      const out = await mergeShoppingLists(req.userEmail, req.params.id, intoListId);
      res.json({ ok: true, ...out });
    } catch (err) {
      fail(res, err, "POST /api/shopping/lists/:id/merge", "juntar as listas");
    }
  });

  /* Finalizar compra. `expenseId` vem do cliente e é reusado se a chamada for
     repetida: o gasto não duplica. */
  app.post("/api/shopping/lists/:id/checkout", requireAuth, async (req, res) => {
    const b = req.body || {};
    if (typeof b.date !== "string" || !DATE_RE.test(b.date)) return res.status(400).json({ error: "Data inválida. Use AAAA-MM-DD." });
    const createExpense = b.createExpense === true;
    if (createExpense) {
      if (typeof b.month !== "string" || !MONTH_RE.test(b.month)) return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
      if (!validId(b.expenseId)) return res.status(400).json({ error: "Id do gasto inválido." });
    }
    const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    try {
      const out = await checkoutShoppingList(req.userEmail, req.params.id, {
        createExpense,
        month: b.month,
        date: b.date,
        expenseId: b.expenseId,
        store: text(b.store, 120),
        paymentMethod: text(b.paymentMethod, 60),
        category: text(b.category, 60),
      });
      res.json({ ok: true, ...out });
    } catch (err) {
      fail(res, err, "POST /api/shopping/lists/:id/checkout", "finalizar a compra");
    }
  });
}
