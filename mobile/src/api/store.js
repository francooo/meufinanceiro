import { request } from "./client";
import { File } from "expo-file-system";
import { writeCache } from "./cache";

/* Toda leitura que volta do servidor com sucesso vira o novo cache da chave.
   O snapshot do mes junta dois endpoints (/api/data + fechamentos), entao quem
   grava esse e o HomeScreen, que tem os dois. */
/* Filtros da tela de Preços → query string (só os preenchidos). */
const priceQuery = ({ q, kind, period, store, compared } = {}) => {
  const p = new URLSearchParams();
  if (q && q.trim()) p.set("q", q.trim());
  if (kind) p.set("kind", kind);
  if (period && period !== "all") p.set("period", period);
  if (store) p.set("store", store);
  if (compared) p.set("compared", "1");
  return p.toString();
};

const keep = (key) => (data) => {
  writeCache(key, data);
  return data;
};

/* Espelha o objeto `store` da web (meu-caixa.jsx:138), com duas diferencas: a
   URL e absoluta (o client prefixa a base) e o token vai no header Bearer, ja
   que o celular nao tem cookie jar da origem. */
export const store = {
  loadMonths: async () => {
    const d = await request("/api/months");
    return keep("months")(Array.isArray(d.months) ? d.months : []);
  },
  /* Cria o mes no servidor, que ja traz do mes anterior os recorrentes e as
     parcelas em andamento (server/db.js createMonth). Recusa mes existente. */
  createMonth: (month) => request("/api/months", { method: "POST", body: { month } }),
  load: async (month) => {
    const d = await request(`/api/data?month=${encodeURIComponent(month)}`);
    return d && Array.isArray(d.expenses) ? d : null;
  },
  save: (month, data) =>
    request("/api/data", { method: "PUT", body: { month, ...data } }),
  /* "Excluir minha conta": o e-mail digitado vai como confirmacao; o servidor so
     apaga a conta da propria sessao. */
  deleteAccount: (confirm) => request("/api/account", { method: "DELETE", body: { confirm } }),
  loadPaymentMethods: async () => {
    const d = await request("/api/payment-methods");
    return keep("paymentMethods")(Array.isArray(d.methods) ? d.methods : []);
  },
  /* Cadastro de categorias da conta (gastos e dividas) e os nomes ativos.
     `registry` vem vazio de uma API antiga; ai valem as fixas do catalogo. */
  loadCategories: async () => {
    const d = await request("/api/categories");
    return {
      names: keep("categories")(Array.isArray(d.categories) ? d.categories : []),
      registry: keep("categoryRegistry")(Array.isArray(d.registry) ? d.registry : []),
    };
  },
  createCategory: (body) => request("/api/categories", { method: "POST", body }),
  /* Carteiras da Sobra (cadastro por conta, core/wallets.js). */
  loadWallets: async () => {
    const d = await request("/api/wallets");
    return keep("wallets")(Array.isArray(d.wallets) ? d.wallets : []);
  },
  createWallet: (body) => request("/api/wallets", { method: "POST", body }),
  updateWallet: (id, changes) => request(`/api/wallets/${encodeURIComponent(id)}`, { method: "PUT", body: changes }),
  updateCategory: (id, changes) =>
    request(`/api/categories/${encodeURIComponent(id)}`, { method: "PUT", body: changes }),
  /* Endpoint dedicado e atomico: mover nao cabe no PUT de colecao inteira,
     que so enxerga um mes por vez. */
  moveExpenseToMonth: (id, month) =>
    request(`/api/expenses/${encodeURIComponent(id)}/month`, { method: "PUT", body: { month } }),
  loadWishlist: async () => {
    const d = await request("/api/wishlist");
    return keep("wishlist")(Array.isArray(d.items) ? d.items : []);
  },
  saveWishlist: (items) => request("/api/wishlist", { method: "PUT", body: { items } }),
  /* ---------- listas de compras (escrita por item) ----------
     Todas lançam em falha; quem chama mostra o erro e recarrega. Os ids (item,
     lista, gasto do "Finalizar compra") vêm do app e são reusados no retry. */
  loadShopping: async () => {
    const d = await request("/api/shopping/lists");
    return keep("shopping-v2")({
      lists: Array.isArray(d.lists) ? d.lists : [],
      items: Array.isArray(d.items) ? d.items : [],
      types: Array.isArray(d.types) ? d.types : [],
    });
  },
  createListType: (body) => request("/api/list-types", { method: "POST", body }),
  updateListType: (id, changes) => request(`/api/list-types/${encodeURIComponent(id)}`, { method: "PUT", body: changes }),
  createShoppingList: (list) => request("/api/shopping/lists", { method: "POST", body: list }),
  updateShoppingList: (id, changes) =>
    request(`/api/shopping/lists/${encodeURIComponent(id)}`, { method: "PATCH", body: changes }),
  createShoppingItem: (item) => request("/api/shopping/items", { method: "POST", body: item }),
  updateShoppingItem: (id, changes) =>
    request(`/api/shopping/items/${encodeURIComponent(id)}`, { method: "PATCH", body: changes }),
  deleteShoppingItem: (id) => request(`/api/shopping/items/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /* Devolve [{ id, fromListId }]: é o que o "Desfazer" usa para voltar cada item. */
  moveShoppingItems: async (ids, toListId) => {
    const d = await request("/api/shopping/items/move", { method: "POST", body: { ids, toListId } });
    return Array.isArray(d.moved) ? d.moved : [];
  },
  mergeShoppingLists: (fromId, intoListId) =>
    request(`/api/shopping/lists/${encodeURIComponent(fromId)}/merge`, { method: "POST", body: { intoListId } }),
  checkoutShoppingList: (listId, body) =>
    request(`/api/shopping/lists/${encodeURIComponent(listId)}/checkout`, { method: "POST", body }),
  /* Compartilhar com uma casa (householdId) ou tornar pessoal (null).
     Devolve { changed, fromHouseholdId }: o "Desfazer" reenvia o de origem. */
  shareShoppingList: (id, householdId) =>
    request(`/api/shopping/lists/${encodeURIComponent(id)}/share`, { method: "POST", body: { householdId } }),
  /* Lembretes do celular: `from` é o hoje do aparelho. */
  loadReminders: async (from) => {
    const d = await request(`/api/reminders?from=${encodeURIComponent(from)}`);
    return Array.isArray(d.reminders) ? d.reminders : [];
  },
  /* Despensa (fase 6): `today` é o hoje do aparelho. */
  loadPantry: async (today) => {
    const d = await request(`/api/pantry?today=${encodeURIComponent(today)}`);
    return Array.isArray(d.pantries) ? d.pantries : [];
  },
  pantryMark: (body) => request("/api/pantry/marks", { method: "POST", body }),
  /* ---------- casa (fase 3) ---------- */
  loadHouseholds: async () => {
    const d = await request("/api/households");
    return { households: Array.isArray(d.households) ? d.households : [], me: d.me || null };
  },
  createHousehold: (house) => request("/api/households", { method: "POST", body: house }),
  renameHousehold: (id, name) => request(`/api/households/${encodeURIComponent(id)}`, { method: "PATCH", body: { name } }),
  inviteToHousehold: (id) => request(`/api/households/${encodeURIComponent(id)}/invite`, { method: "POST", body: {} }),
  joinHousehold: (code) => request("/api/households/join", { method: "POST", body: { code } }),
  removeHouseholdMember: (id, email) =>
    request(`/api/households/${encodeURIComponent(id)}/members/${encodeURIComponent(email)}`, { method: "DELETE" }),
  /* Texto livre → itens propostos pela IA ({ items }). Não grava nada. */
  parseShoppingText: (text) => request("/api/shopping/parse", { method: "POST", body: { text } }),
  loadSerasa: async () => {
    const d = await request("/api/serasa");
    return keep("serasa")(Array.isArray(d.items) ? d.items : []);
  },
  saveSerasa: (items) => request("/api/serasa", { method: "PUT", body: { items } }),
  loadCards: async () => {
    const d = await request("/api/cards");
    return keep("cards")(Array.isArray(d.items) ? d.items : []);
  },
  saveCards: (items) => request("/api/cards", { method: "PUT", body: { items } }),
  /* Fechamento de cartao e preso ao mes, como /api/data: o mes vai na query. */
  loadCardClosings: async (month) => {
    const d = await request(`/api/card-closings?month=${encodeURIComponent(month)}`);
    return Array.isArray(d.items) ? d.items : [];
  },
  saveCardClosings: (month, items) =>
    request(`/api/card-closings?month=${encodeURIComponent(month)}`, { method: "PUT", body: { items } }),

  /* ---------- compras parceladas (vinculo entre meses) ---------- */
  /* Lanca em falha; quem chama mostra o erro. Sem cache: e a visao do servidor. */
  loadInstallments: async () => {
    const d = await request("/api/installments");
    return Array.isArray(d.purchases) ? d.purchases : [];
  },
  /* "Esta e as proximas": aplica as mudancas da parcela fromNumber em diante.
     Devolve os meses alterados, para descartar o cache deles. */
  updateInstallmentsFrom: async (group, fromNumber, changes) => {
    const d = await request(`/api/installments/${encodeURIComponent(group)}`, {
      method: "PUT",
      body: { fromNumber, changes },
    });
    return Array.isArray(d.months) ? d.months : [];
  },
  deleteInstallmentsFrom: async (group, fromNumber) => {
    const d = await request(
      `/api/installments/${encodeURIComponent(group)}?fromNumber=${encodeURIComponent(fromNumber)}`,
      { method: "DELETE" }
    );
    return Array.isArray(d.months) ? d.months : [];
  },

  /* ---------- cadastro de formas de pagamento ---------- */
  /* `registry` traz o cadastro completo, com as arquivadas; `methods` (acima)
     continua sendo a lista de nomes que os seletores usam. */
  loadPaymentRegistry: async () => {
    const d = await request("/api/payment-methods");
    return Array.isArray(d.registry) ? d.registry : [];
  },
  /* 409 = nome ja ativo; chega como err.status 409 com a mensagem do servidor. */
  createPaymentMethod: (body) => request("/api/payment-methods", { method: "POST", body }),
  updatePaymentMethod: (id, changes) =>
    request(`/api/payment-methods/${encodeURIComponent(id)}`, { method: "PUT", body: changes }),

  /* ---------- assistente (Groq, no servidor) ---------- */
  /* A IA so PROPOE: { reply, proposal? }. Quem grava e o HomeScreen, pelo mesmo
     caminho do formulario, depois do toque em Confirmar. */
  assistantChat: ({ messages, month, today }) =>
    request("/api/assistant/chat", { method: "POST", body: { messages, month, today } }),
  /* `uri` e o .m4a do expo-audio. Devolve { text }.
     O fetch global do SDK 57 e o expo/fetch, que NAO aceita a parte
     { uri, name, type } do React Native ("Unsupported FormDataPart
     implementation"): ele le o arquivo por `bytes()`. O File do
     expo-file-system tem bytes(), name (com a extensao .m4a, que o Whisper usa
     para saber o formato) e type. */
  assistantTranscribe: (uri) => {
    const form = new FormData();
    form.append("audio", new File(uri));
    return request("/api/assistant/transcribe", { method: "POST", body: form });
  },

  /* ---------- notas fiscais e preços (fases 2, 4 e 5) ---------- */
  /* `uris` são as fotos já reduzidas (api/photo.js), até 3 da mesma nota.
     Devolve a proposta lida pela IA; nada é gravado até saveReceipt. */
  readReceipt: async (uris) => {
    const form = new FormData();
    for (const uri of uris) form.append("photos", new File(uri));
    const { receipt } = await request("/api/receipts/read", { method: "POST", body: form });
    return receipt;
  },
  /* 409 = nota já lançada (err.status). Com createExpense, o gasto é criado NO
     SERVIDOR: quem chama recarrega o mês (ver receiptSaved no HomeScreen). */
  saveReceipt: (body) => request("/api/receipts", { method: "POST", body }),
  listReceipts: async (month) => (await request(`/api/receipts?month=${encodeURIComponent(month)}`)).receipts || [],
  deleteReceipt: (id) => request(`/api/receipts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /* { products, stores, ranking }. Filtros: q, kind, period, store, compared. */
  prices: (f = {}) => request(`/api/prices?${priceQuery(f)}`),
  /* Corrigir nota salva (loja, CNPJ, nomes dos itens), lojas e repetidos. */
  updateReceipt: (id, patch) => request(`/api/receipts/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }),
  receiptSuggestions: (id) => request(`/api/receipts/${encodeURIComponent(id)}/suggestions`),
  stores: async () => (await request("/api/stores")).stores || [],
  renameStore: (key, name) => request(`/api/stores/${encodeURIComponent(key)}`, { method: "PUT", body: { name } }),
  cnpjLookup: (cnpj) => request(`/api/cnpj/${encodeURIComponent(String(cnpj).replace(/\D/g, ""))}`),
  duplicates: async () => (await request("/api/prices/duplicates")).pairs || [],
  dismissDuplicate: (a, b) => request("/api/prices/duplicates/dismiss", { method: "POST", body: { a, b } }),
  setPieces: (receiptId, idx, pieces) => request(`/api/receipts/${encodeURIComponent(receiptId)}/items/${idx}`, { method: "PATCH", body: { pieces } }),
  linkProducts: (aliasKey, targetKey) => request("/api/prices/links", { method: "POST", body: { aliasKey, targetKey } }),
  unlinkProduct: (aliasKey) => request(`/api/prices/links/${encodeURIComponent(aliasKey)}`, { method: "DELETE" }),
  inflation: () => request("/api/prices/inflation"),
  receiptsSummary: (month) => request(`/api/receipts/summary?month=${encodeURIComponent(month)}`),
  readTag: async (uri) => {
    const form = new FormData();
    form.append("photo", new File(uri));
    const { tag } = await request("/api/prices/tag", { method: "POST", body: form });
    return tag;
  },
};
