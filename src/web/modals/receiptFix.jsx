/* Corrigir uma nota já salva: nome da loja, CNPJ e nomes dos itens (espelho
   de ReceiptFixSheet do app). Valores, data e o gasto lançado não mudam aqui. */
import { useEffect, useState } from "react";
import { AlertTriangle, Search, Store } from "lucide-react";
import { Button } from "../ui/core.jsx";
import { Field, Modal, ModalFooter, TextInput } from "../ui/form.jsx";
import { cnpjDigits, formatCnpj, receiptsApi, renamedItems } from "../lib/receipts.js";
import { Suggest } from "./receipt.jsx";

export default function ReceiptFixModal({ receipt, onClose, onSaved }) {
  const [store, setStore] = useState(receipt.storeName || "");
  const [cnpj, setCnpj] = useState(formatCnpj(receipt.cnpj || ""));
  const [names, setNames] = useState(() => Object.fromEntries((receipt.items || []).map((it) => [it.idx, it.name || it.description || ""])));
  const [official, setOfficial] = useState("");
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState({});
  const [suggestError, setSuggestError] = useState("");

  /* Sugestões de nome: só ajudam. Se falharem, a correção continua e a falha
     aparece numa linha discreta. */
  useEffect(() => {
    let alive = true;
    receiptsApi
      .receiptSuggestions(receipt.id)
      .then((out) => alive && setSuggestions(Object.fromEntries((out?.items || []).map((s) => [s.idx, s]))))
      .catch((err) => alive && setSuggestError(err.message || "Não foi possível buscar sugestões de nomes agora."));
    return () => {
      alive = false;
    };
  }, [receipt.id]);

  const digits = cnpjDigits(cnpj);
  const cnpjBad = digits.length > 0 && digits.length !== 14;
  const { items, blank } = renamedItems(receipt.items, names);
  const problem = !store.trim() ? "Informe o nome da loja." : cnpjBad ? "O CNPJ tem 14 dígitos. Deixe em branco se não souber." : blank ? "Todo item precisa de nome." : "";

  const lookup = async () => {
    setError("");
    setLooking(true);
    try {
      const out = await receiptsApi.cnpjLookup(digits);
      if (out?.label) setOfficial(out.label);
      else setError("A consulta não trouxe nome para este CNPJ.");
    } catch (err) {
      setError(err.message || "Não foi possível consultar o CNPJ.");
    } finally {
      setLooking(false);
    }
  };

  const save = async () => {
    if (saving) return;
    if (problem) return setError(problem);
    setSaving(true);
    setError("");
    try {
      await receiptsApi.updateReceipt(receipt.id, { storeName: store.trim(), cnpj: digits || null, items });
      onSaved(store.trim());
    } catch (err) {
      setError(err.message || "Falha ao salvar a correção.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Corrigir nota"
      subtitle="Loja e nomes dos itens. Valores, data e gasto continuam como estão."
      onClose={onClose}
      footer={<ModalFooter onCancel={onClose} onSubmit={save} submitLabel={saving ? "Salvando…" : "Salvar correção"} disabled={saving} />}
    >
      <div className="space-y-4">
        {error && (
          <p className="flex items-start gap-2 rounded-xl bg-tint-coral px-4 py-3 text-[14px] text-coral">
            <AlertTriangle size={18} className="shrink-0" /> {error}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-[1fr_220px]">
          <Field label="Loja">
            <TextInput icon={Store} value={store} onChange={(e) => setStore(e.target.value)} maxLength={120} placeholder="Nome do mercado ou farmácia" />
          </Field>
          <Field label="CNPJ" optional error={cnpjBad ? "O CNPJ tem 14 dígitos." : undefined}>
            <TextInput value={cnpj} onChange={(e) => setCnpj(formatCnpj(e.target.value))} inputMode="numeric" maxLength={18} placeholder="00.000.000/0000-00" />
          </Field>
        </div>
        {digits.length === 14 && (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ghost" icon={Search} disabled={looking} onClick={lookup}>{looking ? "Consultando…" : "Buscar nome oficial"}</Button>
            {official && official !== store && (
              <span className="text-[14px] text-ink">
                Nome oficial: {official}{" "}
                <button type="button" onClick={() => setStore(official)} className="font-semibold text-positive hover:underline">Usar</button>
              </span>
            )}
          </div>
        )}
        <div>
          <p className="text-[14px] font-medium text-ink mb-2">Itens ({(receipt.items || []).length})</p>
          {suggestError && <p className="mb-2 text-[12px] text-muted">{suggestError}</p>}
          <div className="rounded-xl border border-line divide-y divide-line">
            {(receipt.items || []).map((it) => (
              <div key={it.idx} className="px-3 py-2.5">
                <input
                  value={names[it.idx]}
                  onChange={(e) => setNames((prev) => ({ ...prev, [it.idx]: e.target.value }))}
                  aria-label="Nome do item"
                  className={"w-full h-10 rounded-lg border bg-surface px-3 text-[14px] text-ink " + ((names[it.idx] || "").trim() ? "border-line" : "border-coral")}
                />
                {it.description && it.description !== names[it.idx] && <p className="mt-1 text-[12px] text-muted">Na nota: {it.description}</p>}
                {suggestions[it.idx] && suggestions[it.idx].name !== names[it.idx] && (
                  <Suggest
                    text={(suggestions[it.idx].sameCode ? "Nome que você já usou nesta loja: " : "Parece com: ") + suggestions[it.idx].name}
                    action="Usar"
                    onClick={() => setNames((prev) => ({ ...prev, [it.idx]: suggestions[it.idx].name }))}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
