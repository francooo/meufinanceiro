/* Listas de compras com escrita POR ITEM (Mercado e Farmácia, fase 1).

   Diferente das outras coleções, aqui não há autosave de coleção inteira: cada
   toque vira uma chamada (marcar no carrinho, preço da etiqueta, mover). A
   tela muda na hora (otimista) e a chamada vai em seguida. Se a chamada falha,
   o erro aparece (Alert + "Erro" no cabeçalho) e as listas são recarregadas
   do servidor — a tela nunca fica mostrando algo que não foi gravado.

   Ids: item, lista e o gasto do "Finalizar compra" são gerados aqui (uid) e o
   servidor usa ON CONFLICT DO NOTHING. Quem repete uma chamada que falhou
   reusa o mesmo id (os rascunhos guardam o id). */
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { store } from "../api/store";
import { readCache, writeCache } from "../api/cache";
import { defaultListId } from "../core/shopping";
import { setListTypeRegistry } from "../core/listTypes";
import { uid } from "../core/uid";

const EMPTY = { lists: [], items: [], types: [] };
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function useShopping({ track }) {
  const [shop, setShopState] = useState(EMPTY);
  const shopRef = useRef(EMPTY);
  /* Escritas em voo: a recarga periódica das listas da casa espera elas
     terminarem, senão mostraria por um instante o estado de antes do toque. */
  const pendingRef = useRef(0);
  const setShop = useCallback((fn) => {
    setShopState((prev) => {
      const next = typeof fn === "function" ? fn(prev) : fn;
      shopRef.current = next;
      setListTypeRegistry(next.types);
      return next;
    });
  }, []);

  /* Lança em falha: o carregamento global (loadGlobals) é tudo-ou-nada. */
  const load = useCallback(async () => {
    const data = await store.loadShopping();
    setShop(data);
    return data;
  }, [setShop]);

  const hydrateFromCache = useCallback(async () => {
    const c = await readCache("shopping-v2");
    if (c && Array.isArray(c.lists) && Array.isArray(c.items)) setShop({ types: [], ...c });
  }, [setShop]);

  /* Recarga silenciosa (lista da casa aberta, app de volta do segundo plano):
     pula se há escrita em voo. Lança em falha; quem chama decide o aviso. */
  const refresh = useCallback(async () => {
    if (pendingRef.current > 0) return null;
    const data = await store.loadShopping();
    if (pendingRef.current > 0) return null;
    setShop(data);
    return data;
  }, [setShop]);

  /* Uma escrita: muda a tela, chama o servidor, e em falha avisa e recarrega.
     Devolve a resposta do servidor, ou lança (quem chama pode querer saber). */
  const write = useCallback(
    async (failTitle, local, remote) => {
      if (local) setShop(local);
      pendingRef.current += 1;
      const p = remote();
      track(p);
      try {
        const out = await p;
        pendingRef.current -= 1;
        writeCache("shopping-v2", shopRef.current);
        return out;
      } catch (err) {
        pendingRef.current -= 1;
        if (err?.message !== "unauthorized") Alert.alert(failTitle, err?.message || "Tente de novo.");
        /* A recarga também pode falhar (sem rede): aí o Alert acima já contou
           o problema, e o "Erro" do cabeçalho continua aceso. */
        await load().catch((e) => console.warn("recarregar listas falhou:", e?.message));
        throw err;
      }
    },
    [load, setShop, track]
  );

  const patchItem = (id, changes) => (s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...changes } : i)) });
  const patchList = (id, changes) => (s) => ({ ...s, lists: s.lists.map((l) => (l.id === id ? { ...l, ...changes } : l)) });

  /* `item` já traz o id (gerado no modal ou na proposta da IA). */
  const createItem = (listId, item) => {
    const list = shopRef.current.lists.find((l) => l.id === listId);
    const row = { doneAt: null, inCartAt: null, shelfPrice: null, value: 0, note: "", ...item, listId, kind: list?.kind };
    return write(
      "Não foi possível adicionar o item",
      (s) => (s.items.some((i) => i.id === row.id) ? s : { ...s, items: [...s.items, row] }),
      () => store.createShoppingItem({ ...item, listId })
    );
  };

  const updateItem = (id, changes) =>
    write("Não foi possível salvar o item", patchItem(id, changes), () => store.updateShoppingItem(id, changes));

  const deleteItem = (id) =>
    write("Não foi possível excluir o item", (s) => ({ ...s, items: s.items.filter((i) => i.id !== id) }), () => store.deleteShoppingItem(id));

  /* Carrinho e comprado: a data é do mês aberto (doneDate), como nos Desejos. */
  const toggleCart = (it) =>
    write(
      "Não foi possível marcar o item",
      patchItem(it.id, { inCartAt: it.inCartAt ? null : today() }),
      () => store.updateShoppingItem(it.id, { inCart: !it.inCartAt })
    );

  const toggleDone = (it, doneDate) =>
    write(
      "Não foi possível marcar o item",
      patchItem(it.id, it.doneAt ? { doneAt: null } : { doneAt: doneDate, inCartAt: null }),
      () => store.updateShoppingItem(it.id, it.doneAt ? { done: false } : { done: true, date: doneDate })
    );

  const setShelfPrice = (id, shelfPrice) => updateItem(id, { shelfPrice });

  /* Mover devolve de onde cada item saiu; é isso que o Desfazer reenvia. */
  const moveItems = async (ids, toListId) => {
    const target = shopRef.current.lists.find((l) => l.id === toListId);
    const moved = await write(
      "Não foi possível mover os itens",
      (s) => ({ ...s, items: s.items.map((i) => (ids.includes(i.id) ? { ...i, listId: toListId, kind: target?.kind ?? i.kind } : i)) }),
      () => store.moveShoppingItems(ids, toListId)
    );
    return moved;
  };

  const undoMove = async (moved) => {
    const byList = new Map();
    for (const m of moved) {
      if (!byList.has(m.fromListId)) byList.set(m.fromListId, []);
      byList.get(m.fromListId).push(m.id);
    }
    for (const [listId, ids] of byList) await moveItems(ids, listId);
  };

  const createList = (kind, name, budget = null) => {
    const list = { id: uid(), kind, name, budget, order: null, archivedAt: null };
    return write(
      "Não foi possível criar a lista",
      (s) => ({ ...s, lists: [...s.lists, list] }),
      () => store.createShoppingList({ id: list.id, kind, name, budget })
    ).then(() => list);
  };

  /* Compartilhar com uma casa ou tornar pessoal (house = null). A lista e os
     itens trocam de dono no servidor; aqui só muda o selo da lista. */
  const shareList = (id, house) =>
    write(
      "Não foi possível compartilhar a lista",
      patchList(id, { householdId: house?.id ?? null, householdName: house?.name ?? null }),
      () => store.shareShoppingList(id, house?.id ?? null)
    );

  const updateList = (id, changes) => {
    const local = { ...changes };
    if ("archived" in changes) {
      local.archivedAt = changes.archived ? today() : null;
      delete local.archived;
    }
    return write("Não foi possível salvar a lista", patchList(id, local), () => store.updateShoppingList(id, changes));
  };

  const mergeLists = async (fromId, intoId) => {
    const out = await write(
      "Não foi possível juntar as listas",
      (s) => ({
        ...s,
        lists: s.lists.map((l) => (l.id === fromId && !fromId.startsWith("default-") ? { ...l, archivedAt: today() } : l)),
        items: s.items.map((i) => (i.listId === fromId ? { ...i, listId: intoId } : i)),
      }),
      () => store.mergeShoppingLists(fromId, intoId)
    );
    return out;
  };

  const undoMerge = async (fromId, out) => {
    if (out?.archived) await updateList(fromId, { archived: false });
    if (out?.moved?.length) await moveItems(out.moved.map((m) => m.id), fromId);
  };

  /* `body.expenseId` vem do rascunho da folha: repetir não duplica o gasto.
     Sem otimismo aqui: o total e os itens marcados são decididos no servidor,
     e a tela recarrega com o resultado. */
  const checkout = async (listId, body) => {
    const out = await write("Não foi possível finalizar a compra", null, () => store.checkoutShoppingList(listId, body));
    /* A compra JÁ foi finalizada: falha só na recarga não pode virar "não finalizou". */
    await load().catch(() => Alert.alert("Compra finalizada", "A lista não recarregou. Puxe a tela para baixo para atualizar."));
    return out;
  };

  /* Tipos de lista (Configurações): gravam e recarregam tudo, porque a aba
     nova precisa das listas e o arquivamento muda as abas. Lançam em falha:
     a folha mostra o erro e continua aberta com o mesmo id. */
  const createType = async (body) => {
    await store.createListType(body);
    await load();
  };
  const updateType = async (id, changes) => {
    await store.updateListType(id, changes);
    await load();
  };

  return {
    createType, updateType,
    shop, load, refresh, hydrateFromCache, shareList, createItem, updateItem, deleteItem, toggleCart, toggleDone, setShelfPrice,
    moveItems, undoMove, createList, updateList, mergeLists, undoMerge, checkout, defaultListId,
  };
}
