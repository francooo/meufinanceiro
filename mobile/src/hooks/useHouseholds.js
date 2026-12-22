/* Casa (fase 3): as casas da pessoa, com os moradores. Tudo passa pela API
   (/api/households); as ações lançam em falha e quem chama mostra o erro.
   Depois de entrar ou sair de uma casa as listas mudam: onListsChanged
   recarrega o useShopping. */
import { useCallback, useState } from "react";
import { store } from "../api/store";
import { uid } from "../core/uid";

export function useHouseholds({ onListsChanged }) {
  const [data, setData] = useState(null); // { households, me } | null enquanto carrega
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const d = await store.loadHouseholds();
      setData(d);
      return d;
    } catch (err) {
      if (err?.message !== "unauthorized") setError(err?.message || "Não foi possível carregar as casas.");
      throw err;
    }
  }, []);

  /* O id vem do app: repetir depois de uma falha reusa o mesmo (idRef do chamador). */
  const create = async (name, id = uid()) => {
    await store.createHousehold({ id, name });
    await load();
    return id;
  };
  const rename = async (id, name) => {
    await store.renameHousehold(id, name);
    await load();
  };
  const invite = (id) => store.inviteToHousehold(id);
  const join = async (code) => {
    const out = await store.joinHousehold(code);
    await Promise.all([load(), onListsChanged()]);
    return out;
  };
  const removeMember = async (id, email) => {
    const out = await store.removeHouseholdMember(id, email);
    await Promise.all([load(), onListsChanged()]);
    return out;
  };

  return {
    households: data?.households ?? null,
    me: data?.me ?? null,
    error, load, create, rename, invite, join, removeMember,
  };
}
