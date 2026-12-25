/* Listas de compras no site: mesma escrita POR ITEM do app
   (mobile/src/hooks/useShopping.js). A tela muda na hora e a chamada vai em
   seguida; em falha, `onError` mostra o aviso e as listas são recarregadas do
   servidor — nunca fica na tela algo que não foi gravado.

   Ids gerados aqui (uid) e reusados no retry: o servidor usa ON CONFLICT DO
   NOTHING. */
import { useCallback, useRef, useState } from "react";
import { uid } from "./format.js";
import { setListTypeRegistry } from "./listTypes.jsx";

const EMPTY = { lists: [], items: [], types: [] };
const shape = (d) => ({
  lists: Array.isArray(d.lists) ? d.lists : [],
  items: Array.isArray(d.items) ? d.items : [],
  types: Array.isArray(d.types) ? d.types : [],
});
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) window.dispatchEvent(new Event("mf:unauthorized"));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
const enc = encodeURIComponent;

export const shoppingApi = {
  load: () => api("/api/shopping/lists"),
  createType: (body) => api("/api/list-types", { method: "POST", body }),
  updateType: (id, changes) => api(`/api/list-types/${enc(id)}`, { method: "PUT", body: changes }),
  share: (id, householdId) => api(`/api/shopping/lists/${enc(id)}/share`, { method: "POST", body: { householdId } }),
  parse: (text) => api("/api/shopping/parse", { method: "POST", body: { text } }),
};

export function useShopping({ onError }) {
  const [shop, setShopState] = useState(EMPTY);
  const shopRef = useRef(EMPTY);
  /* Escritas em voo: a recarga periódica das listas da casa espera elas. */
  const pendingRef = useRef(0);
  const setShop = useCallback((fn) => {
    setShopState((prev) => {
      const next = typeof fn === "function" ? fn(prev) : fn;
      shopRef.current = next;
      setListTypeRegistry(next.types);
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    const data = shape(await shoppingApi.load());
    setShop(data);
    return data;
  }, [setShop]);

  /* Recarga silenciosa (lista da casa aberta, aba de volta ao foco). Lança em falha. */
  const refresh = useCallback(async () => {
    if (pendingRef.current > 0) return null;
    const d = await shoppingApi.load();
    if (pendingRef.current > 0) return null;
    const data = shape(d);
    setShop(data);
    return data;
  }, [setShop]);

  const write = async (failTitle, local, remote) => {
    if (local) setShop(local);
    pendingRef.current += 1;
    try {
      const out = await remote();
      pendingRef.current -= 1;
      return out;
    } catch (err) {
      pendingRef.current -= 1;
      onError(`${failTitle}: ${err.message}`);
      await load().catch((e) => console.warn("recarregar listas falhou:", e.message));
      throw err;
    }
  };

  const patchItem = (id, changes) => (s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...changes } : i)) });
  const patchList = (id, changes) => (s) => ({ ...s, lists: s.lists.map((l) => (l.id === id ? { ...l, ...changes } : l)) });

  const createItem = (listId, item) => {
    const list = shopRef.current.lists.find((l) => l.id === listId);
    const row = { doneAt: null, inCartAt: null, shelfPrice: null, value: 0, note: "", ...item, listId, kind: list?.kind };
    return write(
      "Não foi possível adicionar o item",
      (s) => (s.items.some((i) => i.id === row.id) ? s : { ...s, items: [...s.items, row] }),
      () => api("/api/shopping/items", { method: "POST", body: { ...item, listId } })
    );
  };
  const updateItem = (id, changes) =>
    write("Não foi possível salvar o item", patchItem(id, changes), () => api(`/api/shopping/items/${enc(id)}`, { method: "PATCH", body: changes }));
  const deleteItem = (id) =>
    write("Não foi possível excluir o item", (s) => ({ ...s, items: s.items.filter((i) => i.id !== id) }), () =>
      api(`/api/shopping/items/${enc(id)}`, { method: "DELETE" })
    );
  const toggleCart = (it) =>
    write("Não foi possível marcar o item", patchItem(it.id, { inCartAt: it.inCartAt ? null : today() }), () =>
      api(`/api/shopping/items/${enc(it.id)}`, { method: "PATCH", body: { inCart: !it.inCartAt } })
    );
  const toggleDone = (it, doneDate) =>
    write(
      "Não foi possível marcar o item",
      patchItem(it.id, it.doneAt ? { doneAt: null } : { doneAt: doneDate, inCartAt: null }),
      () => api(`/api/shopping/items/${enc(it.id)}`, { method: "PATCH", body: it.doneAt ? { done: false } : { done: true, date: doneDate } })
    );

  const moveItems = async (ids, toListId) => {
    const target = shopRef.current.lists.find((l) => l.id === toListId);
    const d = await write(
      "Não foi possível mover os itens",
      (s) => ({ ...s, items: s.items.map((i) => (ids.includes(i.id) ? { ...i, listId: toListId, kind: target?.kind ?? i.kind } : i)) }),
      () => api("/api/shopping/items/move", { method: "POST", body: { ids, toListId } })
    );
    return Array.isArray(d.moved) ? d.moved : [];
  };
  const undoMove = async (moved) => {
    const byList = new Map();
    for (const m of moved) byList.set(m.fromListId, [...(byList.get(m.fromListId) || []), m.id]);
    for (const [listId, ids] of byList) await moveItems(ids, listId);
  };

  const createList = async (kind, name, budget = null) => {
    const list = { id: uid(), kind, name, budget, order: null, archivedAt: null };
    await write("Não foi possível criar a lista", (s) => ({ ...s, lists: [...s.lists, list] }), () =>
      api("/api/shopping/lists", { method: "POST", body: { id: list.id, kind, name, budget } })
    );
    return list;
  };
  /* Compartilhar com uma casa ou tornar pessoal (house = null). */
  const shareList = (id, house) =>
    write(
      "Não foi possível compartilhar a lista",
      (st) => ({ ...st, lists: st.lists.map((l) => (l.id === id ? { ...l, householdId: house?.id ?? null, householdName: house?.name ?? null } : l)) }),
      () => shoppingApi.share(id, house?.id ?? null)
    );

  const updateList = (id, changes) => {
    const local = { ...changes };
    if ("archived" in changes) {
      local.archivedAt = changes.archived ? today() : null;
      delete local.archived;
    }
    return write("Não foi possível salvar a lista", patchList(id, local), () => api(`/api/shopping/lists/${enc(id)}`, { method: "PATCH", body: changes }));
  };
  const mergeLists = (fromId, intoId) =>
    write(
      "Não foi possível juntar as listas",
      (s) => ({
        ...s,
        lists: s.lists.map((l) => (l.id === fromId && !fromId.startsWith("default-") ? { ...l, archivedAt: today() } : l)),
        items: s.items.map((i) => (i.listId === fromId ? { ...i, listId: intoId } : i)),
      }),
      () => api(`/api/shopping/lists/${enc(fromId)}/merge`, { method: "POST", body: { intoListId: intoId } })
    );
  const undoMerge = async (fromId, out) => {
    if (out?.archived) await updateList(fromId, { archived: false });
    if (out?.moved?.length) await moveItems(out.moved.map((m) => m.id), fromId);
  };

  /* Sem otimismo: total e itens são decididos no servidor; recarrega depois. */
  const checkout = async (listId, body) => {
    const out = await write("Não foi possível finalizar a compra", null, () =>
      api(`/api/shopping/lists/${enc(listId)}/checkout`, { method: "POST", body })
    );
    await load().catch((e) => onError(`Compra finalizada, mas a lista não recarregou: ${e.message}`));
    return out;
  };

  /* Tipos de lista (Configurações): gravam e recarregam tudo. Lançam em falha. */
  const createType = async (body) => {
    await shoppingApi.createType(body);
    await load();
  };
  const updateType = async (id, changes) => {
    await shoppingApi.updateType(id, changes);
    await load();
  };

  return {
    createType, updateType,
    refresh, shareList,
    shop, load, createItem, updateItem, deleteItem, toggleCart, toggleDone, moveItems, undoMove,
    createList, updateList, mergeLists, undoMerge, checkout,
  };
}
