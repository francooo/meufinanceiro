/* Casa (fase 3) no site: mesmas rotas do app (mobile/src/hooks/useHouseholds.js).
   As ações lançam em falha; quem chama mostra o erro. */
import { useCallback, useState } from "react";
import { uid } from "./format.js";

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

export function useHouseholds({ onListsChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const d = await api("/api/households");
      const out = { households: Array.isArray(d.households) ? d.households : [], me: d.me || null };
      setData(out);
      return out;
    } catch (err) {
      setError(err.message || "Não foi possível carregar as casas.");
      throw err;
    }
  }, []);

  const create = async (name, id = uid()) => {
    await api("/api/households", { method: "POST", body: { id, name } });
    await load();
    return id;
  };
  const rename = async (id, name) => {
    await api(`/api/households/${enc(id)}`, { method: "PATCH", body: { name } });
    await load();
  };
  const invite = (id) => api(`/api/households/${enc(id)}/invite`, { method: "POST", body: {} });
  const join = async (code) => {
    const out = await api("/api/households/join", { method: "POST", body: { code } });
    await Promise.all([load(), onListsChanged()]);
    return out;
  };
  const removeMember = async (id, email) => {
    const out = await api(`/api/households/${enc(id)}/members/${enc(email)}`, { method: "DELETE" });
    await Promise.all([load(), onListsChanged()]);
    return out;
  };

  return { households: data?.households ?? null, me: data?.me ?? null, error, load, create, rename, invite, join, removeMember };
}
