/* Conferência da nota lida pela IA. Tudo é editável antes de gravar: loja,
   data, itens, desconto e total. A soma dos itens menos o desconto é comparada
   com o total impresso; se não bater, o aviso fica vermelho e pede revisão.

   Os ids da nota e do gasto nascem quando a tela abre e ficam nela: clicar em
   Salvar de novo depois de uma falha não grava duas vezes.

   O servidor confere CNPJ, chave de acesso e data (avisos junto do campo),
   sugere o nome oficial da loja ou uma loja parecida que a pessoa já tem, e
   por item o nome que ela já usou (espelho de ReceiptReviewSheet do app). */
import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Plus, Sparkles, Store, Trash2 } from "lucide-react";
import { Button, Checkbox } from "../ui/core.jsx";
import { DateInput, Field, Modal, ModalFooter, MoneyInput, TextInput } from "../ui/form.jsx";
import { amountToInput, fmt, monthLabel, parseAmount, uid } from "../lib/format.js";
import { checkTotals, matchListItems, receiptsApi } from "../lib/receipts.js";
import { allCategories, checkoutCategoryFor } from "../lib/catalog.jsx";

const toInput = (n) => (n == null ? "" : amountToInput(n));
const qtyInput = (n) => (n == null ? "1" : String(n).replace(".", ","));
const readMoney = (s) => (String(s).trim() === "" ? NaN : parseAmount(s));

/* Forma de pagamento impressa ("CARTAO CREDITO") → a mais parecida da lista. */
function guessPayment(printed, methods) {
  const p = String(printed || "").toLowerCase();
  if (!p) return "";
  if (p.includes("pix")) return methods.find((m) => /pix/i.test(m)) || "";
  return methods.find((m) => p.includes(m.toLowerCase()) || m.toLowerCase().includes(p)) || "";
}

function Warn({ children }) {
  return (
    <p className="mt-1.5 flex items-start gap-2 rounded-lg bg-tint-gold px-3 py-2 text-[13px] text-ink">
      <AlertTriangle size={15} className="text-gold mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
export function Suggest({ text, action, onClick, className = "" }) {
  return (
    <p className={"mt-1.5 flex items-center gap-2 rounded-lg bg-tint-green px-3 py-2 text-[13px] text-ink " + className}>
      <Sparkles size={15} className="text-positive shrink-0" />
      <span className="flex-1 min-w-0">{text}</span>
      <button type="button" onClick={onClick} className="font-semibold text-positive hover:underline">{action}</button>
    </p>
  );
}

export default function ReceiptReviewModal({ proposal, shopItems, paymentMethods, onClose, onSaved }) {
  const [ids] = useState(() => ({ receipt: uid(), expense: uid() }));
  const [store, setStore] = useState(proposal.store?.label || proposal.store?.name || "");
  const [cnpj, setCnpj] = useState(proposal.store?.cnpj || null);
  const warns = (fields) => (proposal.warnings || []).filter((w) => fields.includes(w.field));
  const official = proposal.store?.official;
  const storeSuggestion = proposal.store?.suggestion;
  const [date, setDate] = useState(proposal.date || "");
  const [time] = useState(proposal.time || null);
  const [rows, setRows] = useState(() =>
    proposal.items.map((it) => ({
      key: uid(),
      description: it.description,
      name: it.suggestion?.sameCode ? it.suggestion.name : it.name,
      readName: it.name,
      suggestion: it.suggestion || null,
      qty: qtyInput(it.qty),
      unit: it.unit,
      total: toInput(it.total),
      doubtful: it.doubtful,
    }))
  );
  const [discount, setDiscount] = useState(toInput(proposal.discount || 0));
  const [total, setTotal] = useState(toInput(proposal.total));
  const [kind, setKind] = useState("mercado");
  const [createExpense, setCreateExpense] = useState(true);
  /* null = a sugerida pelo tipo de compra (troca junto com Mercado/Farmácia). */
  const [pickedCategory, setPickedCategory] = useState(null);
  const category = pickedCategory ?? checkoutCategoryFor(kind);
  const [paymentMethod, setPaymentMethod] = useState(() => guessPayment(proposal.paymentMethod, paymentMethods));
  const pending = useMemo(() => (shopItems || []).filter((i) => !i.doneAt && i.kind === kind), [shopItems, kind]);
  const [marked, setMarked] = useState(() => new Set(matchListItems(proposal.items, (shopItems || []).filter((i) => i.kind === "mercado"))));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const parsedItems = rows.map((r) => ({ ...r, qtyN: parseAmount(r.qty), totalN: readMoney(r.total) }));
  const totalN = readMoney(total);
  const discountN = String(discount).trim() === "" ? 0 : parseAmount(discount);
  const check = checkTotals(parsedItems.map((r) => ({ total: r.totalN })), discountN, totalN);
  /* O botão nunca fica mudo: com algo a corrigir, a lista aparece no topo. */
  const problems = [];
  if (!store.trim()) problems.push("Informe o nome da loja.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) problems.push("Informe a data da compra.");
  if (!(totalN > 0)) problems.push("Informe o total pago.");
  if (Number.isNaN(discountN) || discountN < 0) problems.push("Corrija o desconto.");
  if (!parsedItems.length) problems.push("A nota precisa de pelo menos um item.");
  parsedItems.forEach((r, i) => {
    const name = r.name.trim();
    if (!name) problems.push(`Item ${i + 1}: falta o nome.`);
    else if (!(r.qtyN > 0)) problems.push(`"${name}": quantidade inválida.`);
    else if (!(r.totalN >= 0)) problems.push(`"${name}": valor inválido.`);
  });
  const [showProblems, setShowProblems] = useState(false);
  const suggested = useMemo(() => new Set(matchListItems(parsedItems, pending)), [parsedItems, pending]);
  const listChoices = pending.filter((i) => suggested.has(i.id) || marked.has(i.id));

  const setRow = (key, patch) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const save = async () => {
    if (saving) return;
    if (problems.length) {
      setShowProblems(true);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const out = await receiptsApi.save({
        id: ids.receipt,
        store: { name: store.trim(), cnpj: cnpj || null },
        date,
        time,
        accessKey: proposal.accessKey || null,
        items: parsedItems.map((r) => ({
          description: r.description || r.name.trim(),
          name: r.name.trim(),
          qty: r.qtyN,
          unit: r.unit,
          unitPrice: Math.round((r.totalN / r.qtyN) * 100) / 100,
          total: r.totalN,
        })),
        discount: discountN,
        total: totalN,
        paymentMethod: paymentMethod || proposal.paymentMethod || null,
        kind,
        category: createExpense ? category || null : undefined,
        createExpense,
        expenseId: createExpense ? ids.expense : undefined,
        markDoneIds: listChoices.filter((i) => marked.has(i.id)).map((i) => i.id),
      });
      onSaved(out, { createExpense, store: store.trim(), total: totalN });
    } catch (err) {
      setError(
        err.status === 409 && /já foi lançada/i.test(err.message || "")
          ? "Esta nota já foi lançada antes, e o gasto dela já está no mês da compra. Nada foi gravado de novo."
          : err.message || "Falha ao salvar a nota."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Conferir nota fiscal"
      subtitle="A IA leu a foto. Confira e corrija antes de salvar."
      onClose={onClose}
      size="lg"
      footer={<ModalFooter onCancel={onClose} onSubmit={save} disabled={saving} submitLabel={saving ? "Salvando…" : "Salvar nota"} />}
    >
      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-[12px] bg-tint-coral px-4 py-3 text-[14px] text-coral">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden /> {error}
        </p>
      )}
      {showProblems && problems.length > 0 && (
        <div role="alert" className="rounded-[12px] bg-tint-coral px-4 py-3 text-[14px] text-coral">
          <p className="font-semibold">Falta corrigir antes de salvar:</p>
          <ul className="mt-1 list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
        <Field label="Loja">
          <TextInput icon={Store} value={store} onChange={(e) => setStore(e.target.value)} maxLength={120} placeholder="Nome do mercado ou farmácia" />
          {official && official !== store && <Suggest text={`Nome oficial pelo CNPJ: ${official}`} action="Usar" onClick={() => setStore(official)} />}
          {storeSuggestion && store !== storeSuggestion.name && store !== storeSuggestion.label && (
            <Suggest
              text={`É a loja ${storeSuggestion.label}, que você já tem?`}
              action="Sim"
              onClick={() => {
                setStore(storeSuggestion.name);
                setCnpj(storeSuggestion.cnpj);
              }}
            />
          )}
          {warns(["store", "cnpj", "accessKey"]).map((w, i) => <Warn key={i}>{w.message}</Warn>)}
        </Field>
        <Field label="Data da compra" error={/^\d{4}-\d{2}-\d{2}$/.test(date) ? undefined : "Informe a data."}>
          <DateInput value={date} onChange={setDate} />
          {warns(["date"]).map((w, i) => <Warn key={i}>{w.message}</Warn>)}
        </Field>
      </div>

      <div>
        <p className="text-[14px] font-medium text-ink mb-2">Itens ({rows.length})</p>
        <div className="rounded-xl border border-line divide-y divide-line">
          {rows.map((r) => {
            const qtyBad = !(parseAmount(r.qty) > 0);
            const totalBad = !(readMoney(r.total) >= 0);
            return (
              <div key={r.key} className={"flex flex-wrap items-center gap-2 px-3 py-2.5 " + (r.doubtful ? "bg-tint-gold/60" : "")}>
                <input
                  value={r.name}
                  onChange={(e) => setRow(r.key, { name: e.target.value })}
                  aria-label="Nome do item"
                  className="min-w-[180px] flex-1 h-10 rounded-lg border border-line bg-surface px-3 text-[14px] text-ink"
                />
                <input
                  value={r.qty}
                  onChange={(e) => setRow(r.key, { qty: e.target.value.replace(/[^\d.,]/g, "") })}
                  inputMode="decimal"
                  aria-label="Quantidade"
                  className={"w-20 h-10 rounded-lg border bg-surface px-2 text-[14px] text-ink tabular-nums " + (qtyBad ? "border-coral" : "border-line")}
                />
                <span className="text-[13px] text-muted w-7">{r.unit}</span>
                <div className="w-32">
                  <MoneyInput value={r.total} onChange={(v) => setRow(r.key, { total: v, doubtful: false })} invalid={totalBad} aria-label="Valor do item" />
                </div>
                <button type="button" onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))} aria-label={`Remover ${r.name}`} className="h-10 w-10 flex items-center justify-center text-muted hover:text-coral">
                  <Trash2 size={17} />
                </button>
                {r.suggestion?.sameCode && r.name === r.suggestion.name && r.readName !== r.suggestion.name ? (
                  <Suggest className="basis-full" text="Nome que você já usou nesta loja." action="Usar o lido" onClick={() => setRow(r.key, { name: r.readName })} />
                ) : r.suggestion && !r.suggestion.sameCode && r.name !== r.suggestion.name ? (
                  <Suggest className="basis-full" text={`Parece com: ${r.suggestion.name}`} action="Usar" onClick={() => setRow(r.key, { name: r.suggestion.name })} />
                ) : null}
                {(r.doubtful || r.description !== r.name) && (
                  <p className="basis-full text-[12px] text-muted">
                    {r.doubtful && <span className="text-gold font-medium">Confira este item · </span>}
                    Na nota: {r.description}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <Button variant="ghost" icon={Plus} className="mt-2" onClick={() => setRows((prev) => [...prev, { key: uid(), description: "", name: "", qty: "1", unit: "un", total: "", doubtful: false }])}>
          Adicionar item
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Desconto" optional>
          <MoneyInput value={discount} onChange={setDiscount} invalid={Number.isNaN(discountN) || discountN < 0} />
        </Field>
        <Field label="Total pago (impresso na nota)">
          <MoneyInput value={total} onChange={setTotal} invalid={!(totalN > 0)} />
        </Field>
      </div>

      <div className={"flex items-start gap-2.5 rounded-xl px-4 py-3 text-[14px] " + (check.matches ? "bg-tint-green text-positive" : "bg-tint-coral text-coral")}>
        {check.matches ? <CheckCircle2 size={18} className="mt-0.5 shrink-0" /> : <AlertTriangle size={18} className="mt-0.5 shrink-0" />}
        <span>
          Itens {fmt(check.itemsSum)}
          {discountN > 0 ? ` − desconto ${fmt(discountN)}` : ""} = {fmt(check.expected)}
          {check.matches
            ? " — bate com o total."
            : check.diff == null
              ? ". Informe o total impresso."
              : ` — diferença de ${fmt(Math.abs(check.diff))} para o total de ${fmt(totalN)}. Revise os itens antes de salvar.`}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Tipo de compra">
          <div className="flex gap-2" role="radiogroup">
            {[["mercado", "Mercado"], ["farmacia", "Farmácia"]].map(([v, l]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={kind === v}
                onClick={() => setKind(v)}
                className={"h-10 flex-1 rounded-lg border text-[14px] " + (kind === v ? "bg-tint-green border-positive/40 text-positive font-semibold" : "bg-surface border-line text-ink")}
              >
                {l}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Forma de pagamento" optional hint={proposal.paymentMethod ? `Na nota: ${proposal.paymentMethod}` : undefined}>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            disabled={!createExpense}
            className="w-full h-11 rounded-xl border border-line bg-surface px-3.5 text-[15px] text-ink disabled:opacity-50"
          >
            <option value="">Selecione</option>
            {paymentMethods.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Categoria do gasto">
          <select
            value={category}
            onChange={(e) => setPickedCategory(e.target.value)}
            disabled={!createExpense}
            className="w-full h-11 rounded-xl border border-line bg-surface px-3.5 text-[15px] text-ink disabled:opacity-50"
          >
            {allCategories().map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>

      <label className="flex items-center gap-3 text-[15px] text-ink cursor-pointer">
        <Checkbox checked={createExpense} onChange={() => setCreateExpense((v) => !v)} label="Lançar como gasto" />
        Lançar {fmt(Number.isNaN(totalN) ? 0 : totalN)} como gasto{/^\d{4}-\d{2}/.test(date) ? ` de ${monthLabel(date.slice(0, 7))}` : ""}
      </label>

      {listChoices.length > 0 && (
        <div>
          <p className="text-[14px] font-medium text-ink mb-1.5">Marcar como comprados na lista</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {listChoices.map((li) => (
              <label key={li.id} className="flex items-center gap-2 text-[14px] text-ink cursor-pointer">
                <Checkbox
                  checked={marked.has(li.id)}
                  onChange={() => setMarked((prev) => {
                    const next = new Set(prev);
                    if (next.has(li.id)) next.delete(li.id);
                    else next.add(li.id);
                    return next;
                  })}
                  label={li.title}
                />
                {li.title}
              </label>
            ))}
          </div>
        </div>
      )}

    </Modal>
  );
}
