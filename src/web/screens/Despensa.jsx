/* Mercado › Despensa (fase 6): o que deve estar acabando, pelo ritmo de
   compra aprendido das notas e das listas (a conta é do servidor). Espelho de
   mobile/src/screens/PantryScreen.jsx. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, Check, ListPlus, RotateCcw } from "lucide-react";
import { Button, Chip, EmptyState, PageHeader, Panel } from "../ui/core.jsx";
import { formatDateBR, uid } from "../lib/format.js";
import { pantryApi, pantryDetail, pantryStatusLabel, pantryTargetList, pantryTone } from "../lib/pantry.js";

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function Despensa({ lists, onAddToList }) {
  const [pantries, setPantries] = useState(null);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState(null);
  const pendingIds = useRef(new Map());

  const load = useCallback(async () => {
    setError("");
    try {
      setPantries(await pantryApi.load(localToday()));
    } catch (err) {
      setError(err.message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (key, fn, fallback) => {
    setBusyKey(key);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(`${fallback}: ${err.message}`);
    } finally {
      setBusyKey(null);
    }
  };

  const mark = (p, item, kind) =>
    run(`${p.householdId}:${item.key}`, () => pantryApi.mark({ householdId: p.householdId, key: item.key, kind, date: localToday() }), "Não foi possível salvar");

  /* Id do item novo reusado se o envio falhar e a pessoa clicar de novo. */
  const add = (p, item, listId) => {
    const slot = `${listId}:${item.key}`;
    if (!pendingIds.current.has(slot)) pendingIds.current.set(slot, uid());
    return run(`${p.householdId}:${item.key}`, async () => {
      await onAddToList(listId, { id: pendingIds.current.get(slot), title: item.name });
      pendingIds.current.delete(slot);
    }, "Não foi possível pôr na lista");
  };

  return (
    <div>
      <PageHeader title="Despensa" subtitle="O que deve estar acabando, pelo seu ritmo de compra" />
      {error && (
        <Panel className="mb-4">
          <p className="text-[14px] text-coral">{error}</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={load}>Tentar de novo</Button>
        </Panel>
      )}
      {pantries == null && !error && <p className="text-muted">Carregando…</p>}
      <div className="grid gap-4">
        {(pantries || []).map((p) => {
          const target = pantryTargetList(lists, p.householdId);
          return (
            <Panel key={p.householdId || "me"}>
              <h2 className="font-display font-semibold text-[20px] text-heading">{p.name}</h2>
              {p.householdId && !target && (
                <p className="text-[13px] text-muted mt-1">Para pôr na lista, crie uma lista de Mercado compartilhada com a casa.</p>
              )}
              {p.items.length === 0 ? (
                <EmptyState
                  icon={Archive}
                  title="Nada por aqui ainda."
                  text={p.householdId ? "Os itens comprados nas listas da casa aparecem aqui." : "Salve notas fiscais ou marque itens como comprados nas listas: a despensa aprende o ritmo de cada produto."}
                />
              ) : (
                p.items.map((it) => {
                  const busy = busyKey === `${p.householdId}:${it.key}`;
                  return (
                    <div key={it.key} className="py-3 border-t border-line first-of-type:border-t-0 flex flex-wrap items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] text-ink truncate">{it.name}</p>
                        <p className="text-[13px] text-muted">{pantryDetail(it, formatDateBR)}</p>
                      </div>
                      <Chip tone={pantryTone(it.status)}>{pantryStatusLabel(it)}</Chip>
                      <div className="flex gap-2">
                        {it.onList ? (
                          <Chip tone="neutral">Já está na lista</Chip>
                        ) : (
                          <Button variant="secondary" size="sm" icon={ListPlus} disabled={busy || !target} onClick={() => add(p, it, target)}>Pôr na lista</Button>
                        )}
                        {it.mark ? (
                          <Button variant="secondary" size="sm" icon={RotateCcw} disabled={busy} onClick={() => mark(p, it, null)}>Desfazer marca</Button>
                        ) : (
                          <>
                            {it.status !== "out" && <Button variant="secondary" size="sm" icon={Archive} disabled={busy} onClick={() => mark(p, it, "out")}>Acabou</Button>}
                            {(it.status === "out" || it.status === "soon") && (
                              <Button variant="secondary" size="sm" icon={Check} disabled={busy} onClick={() => mark(p, it, "have")}>Ainda tenho</Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </Panel>
          );
        })}
      </div>
    </div>
  );
}
