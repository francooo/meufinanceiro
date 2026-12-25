/* Modais das listas de compras no site (Mercado e Farmácia, fase 1). Espelham
   os do app: ShoppingItemModal, ShoppingListModal, ShoppingParseSheet e
   CheckoutSheet em mobile/src/modals/. */
import { useState } from "react";
import { Check, ListChecks, Package, Ruler, ShoppingCart, Sparkles, Store, Tag } from "lucide-react";
import { Button, Checkbox } from "../ui/core.jsx";
import { Field, Modal, ModalFooter, MoneyInput, MoreOptions, TextArea, TextInput } from "../ui/form.jsx";
import { amountToInput, fmt, monthLabel, parseAmount, uid } from "../lib/format.js";
import { doneDateForMonth } from "../lib/wishes.js";
import { UNITS, formatQty, formatSize, unitPrice } from "../lib/shopping.js";
import { shoppingApi } from "../lib/useShopping.js";
import { allCategories, checkoutCategoryFor } from "../lib/catalog.jsx";

const numToInput = (n) => (n == null ? "" : String(n).replace(".", ","));
const readNum = (s) => {
  if (s.trim() === "") return null;
  const n = parseAmount(s);
  return Number.isNaN(n) || n <= 0 ? NaN : n;
};
const readMoney = (s) => (s.trim() === "" ? 0 : parseAmount(s));

function UnitPicker({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Unidade">
      {UNITS.map((u) => (
        <button
          key={u.value}
          type="button"
          role="radio"
          aria-checked={value === u.value}
          onClick={() => onChange(u.value)}
          className={"h-9 min-w-[48px] px-3 rounded-lg border text-[14px] " + (value === u.value ? "bg-tint-gold border-champagne text-gold font-semibold" : "bg-surface border-line text-ink")}
        >
          {u.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- item ---------- */
export function ShoppingItemModal({ kind, item, onClose, onSave }) {
  const isFarm = kind === "farmacia";
  const [draftId] = useState(() => item?.id || uid());
  const [title, setTitle] = useState(item?.title || "");
  const [qty, setQty] = useState(numToInput(item?.qty));
  const [unit, setUnit] = useState(item?.unit || "un");
  const [brand, setBrand] = useState(item?.brand || "");
  const [sizeValue, setSizeValue] = useState(numToInput(item?.sizeValue));
  const [sizeUnit, setSizeUnit] = useState(item?.sizeUnit || (isFarm ? "un" : "kg"));
  const [value, setValue] = useState(item?.value ? amountToInput(item.value) : "");
  const [note, setNote] = useState(item?.note || "");

  const q = readNum(qty);
  const s = readNum(sizeValue);
  const amount = readMoney(value);
  const amountOk = !Number.isNaN(amount) && amount >= 0;
  const canSave = title.trim() !== "" && !Number.isNaN(q) && !Number.isNaN(s) && amountOk;
  const perUnit = amount > 0 && s ? unitPrice(amount, s, sizeUnit) : null;

  const submit = () =>
    canSave &&
    onSave(
      {
        id: draftId,
        title: title.trim(),
        qty: q,
        unit: q != null ? unit : null,
        brand: brand.trim() || null,
        sizeValue: s,
        sizeUnit: s != null ? sizeUnit : null,
        value: amount,
        note: note.trim(),
      },
      item
    );

  return (
    <Modal
      title={item ? "Editar item" : "Novo item"}
      subtitle={isFarm ? "Item da sua lista de farmácia." : "Item da sua lista de compras."}
      onClose={onClose}
      size="sm"
      footer={<ModalFooter onCancel={onClose} onSubmit={submit} disabled={!canSave} submitLabel={item ? "Salvar alterações" : "Adicionar item"} />}
    >
      <Field label="Nome do item">
        <TextInput icon={ShoppingCart} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isFarm ? "Ex.: Dipirona" : "Ex.: Arroz"} />
      </Field>
      <Field
        label="Quantidade"
        optional
        error={Number.isNaN(q) ? "Quantidade inválida." : undefined}
        hint={item?.quantity && item?.qty == null ? `Anotado antes: ${item.quantity}` : undefined}
      >
        <TextInput icon={Package} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Ex.: 2" />
      </Field>
      {q != null && !Number.isNaN(q) && <UnitPicker value={unit} onChange={setUnit} />}
      <Field label="Preço estimado" optional hint="Por unidade; em kg ou L, o total do item." error={amountOk ? undefined : "Valor inválido."}>
        <MoneyInput value={value} onChange={setValue} invalid={!amountOk} />
      </Field>
      <MoreOptions label="Marca, embalagem e observação" defaultOpen={!!(item?.brand || item?.sizeValue || item?.note)}>
        <Field label="Marca" optional>
          <TextInput icon={Tag} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Ex.: Tio João" />
        </Field>
        <Field
          label="Tamanho da embalagem"
          optional
          error={Number.isNaN(s) ? "Tamanho inválido." : undefined}
          hint={perUnit ? `${fmt(perUnit.value)} por ${perUnit.per}` : "Com o preço, mostra quanto sai o kg ou o litro."}
        >
          <TextInput icon={Ruler} inputMode="decimal" value={sizeValue} onChange={(e) => setSizeValue(e.target.value)} placeholder="Ex.: 5" />
        </Field>
        {s != null && !Number.isNaN(s) && <UnitPicker value={sizeUnit} onChange={setSizeUnit} />}
        <Field label="Observação" optional>
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: o da caixa azul" />
        </Field>
      </MoreOptions>
    </Modal>
  );
}

/* ---------- lista: nova, renomear, orçamento ---------- */
export function ShoppingListModal({ kind, typeName, list, onClose, onSave }) {
  const [name, setName] = useState(list?.name || "");
  const [budget, setBudget] = useState(list?.budget ? amountToInput(list.budget) : "");
  const amount = budget.trim() === "" ? null : parseAmount(budget);
  const budgetOk = amount == null || (!Number.isNaN(amount) && amount >= 0);
  const canSave = name.trim() !== "" && budgetOk;
  return (
    <Modal
      title={list ? "Editar lista" : "Nova lista"}
      subtitle={typeName ? `Uma lista de ${typeName}.` : kind === "farmacia" ? "Uma lista de farmácia." : "Ex.: Churrasco, Mês, Festa."}
      onClose={onClose}
      size="sm"
      footer={<ModalFooter onCancel={onClose} onSubmit={() => canSave && onSave({ name: name.trim(), budget: amount || null })} disabled={!canSave} submitLabel={list ? "Salvar" : "Criar lista"} />}
    >
      <Field label="Nome da lista">
        <TextInput icon={ListChecks} autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Churrasco" />
      </Field>
      <Field label="Orçamento" optional hint="O Modo Mercado avisa a partir de 90% e ao passar." error={budgetOk ? undefined : "Valor inválido."}>
        <MoneyInput value={budget} onChange={setBudget} invalid={!budgetOk} />
      </Field>
    </Modal>
  );
}

/* ---------- escolher a lista de destino (mover / juntar) ---------- */
export function ListPickerModal({ title, options, onClose, onPick }) {
  return (
    <Modal title={title} onClose={onClose} size="sm">
      <div className="flex flex-col gap-2">
        {options.map((o) => (
          <Button key={o.value} variant="secondary" onClick={() => onPick(o.value)} className="justify-start">
            {o.label}
          </Button>
        ))}
      </div>
    </Modal>
  );
}

/* ---------- texto livre → itens (IA) ---------- */
export function ShoppingParseModal({ listName, onClose, onAdd }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [proposal, setProposal] = useState(null);

  const parse = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const { items } = await shoppingApi.parse(text.trim());
      /* Ids nascem com a proposta e são reusados se Adicionar falhar. */
      setProposal((items || []).map((it) => ({ ...it, id: uid(), checked: true })));
    } catch (err) {
      setError(err.message || "Não foi possível ler o texto.");
    } finally {
      setBusy(false);
    }
  };
  const chosen = (proposal || []).filter((p) => p.checked);
  const add = async () => {
    if (!chosen.length || saving) return;
    setSaving(true);
    setError("");
    try {
      await onAdd(chosen.map(({ checked, ...it }) => it));
      onClose();
    } catch {
      setError("Alguns itens não foram gravados. Clique em Adicionar para tentar de novo.");
    } finally {
      setSaving(false);
    }
  };
  const reviewing = proposal && proposal.length > 0;
  return (
    <Modal
      title="Adicionar por texto"
      subtitle={reviewing ? `Confira os itens antes de pôr em ${listName}.` : "Escreva o que precisa comprar."}
      onClose={onClose}
      size="sm"
      footer={
        <ModalFooter
          onCancel={onClose}
          onSubmit={reviewing ? add : parse}
          disabled={reviewing ? !chosen.length || saving : !text.trim() || busy}
          submitLabel={reviewing ? `Adicionar ${chosen.length} ${chosen.length === 1 ? "item" : "itens"}` : busy ? "Lendo…" : "Ler itens"}
        />
      }
    >
      {reviewing ? (
        <div className="rounded-xl border border-line divide-y divide-line">
          {proposal.map((p) => {
            const extra = [formatQty(p.qty, p.unit), p.brand, formatSize(p.sizeValue, p.sizeUnit)].filter(Boolean).join(" · ");
            const toggle = () => setProposal((prev) => prev.map((x) => (x.id === p.id ? { ...x, checked: !x.checked } : x)));
            return (
              <div key={p.id} className="flex items-center gap-3 px-3.5 py-3">
                <Checkbox checked={p.checked} onChange={toggle} label={p.checked ? `Não adicionar ${p.title}` : `Adicionar ${p.title}`} />
                <div className="min-w-0">
                  <p className={"text-[15px] " + (p.checked ? "text-ink" : "text-muted line-through")}>{p.title}</p>
                  {extra && <p className="text-[13px] text-muted">{extra}</p>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Field label="O que você precisa?" hint="Ex.: 2kg de picanha, carvão e 12 latas de cerveja">
          <TextArea autoFocus maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva aqui" />
        </Field>
      )}
      {reviewing && (
        <Button variant="ghost" icon={Sparkles} onClick={() => setProposal(null)}>
          Escrever de novo
        </Button>
      )}
      {error && <p className="text-[14px] text-coral">{error}</p>}
    </Modal>
  );
}

/* ---------- finalizar compra ---------- */
export function CheckoutModal({ listName, kind, total, count, month, paymentMethods, onClose, onConfirm }) {
  const [expenseId] = useState(() => uid());
  const [category, setCategory] = useState(() => checkoutCategoryFor(kind));
  const [store, setStore] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [createExpense, setCreateExpense] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onConfirm({
        month,
        date: doneDateForMonth(month),
        createExpense,
        expenseId,
        store: store.trim() || null,
        paymentMethod: paymentMethod || null,
        category: category || null,
      });
    } catch {
      setError("A compra não foi finalizada. Clique em Finalizar para tentar de novo — o gasto não será lançado duas vezes.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title="Finalizar compra"
      subtitle={`${count} ${count === 1 ? "item" : "itens"} no carrinho de ${listName}`}
      onClose={onClose}
      size="sm"
      footer={<ModalFooter onCancel={onClose} onSubmit={confirm} disabled={!count || saving} submitLabel={saving ? "Finalizando…" : "Finalizar compra"} />}
    >
      <div>
        <p className="text-[14px] text-muted">Total no carrinho</p>
        <p className="font-display text-[32px] text-coral tabular-nums">{fmt(total)}</p>
      </div>
      <Field label="Loja" optional>
        <TextInput icon={Store} maxLength={120} value={store} onChange={(e) => setStore(e.target.value)} placeholder={`Ex.: Atacadão (vazio: "${listName}")`} />
      </Field>
      <label className="flex items-center gap-3 text-[15px] text-ink cursor-pointer">
        <Checkbox checked={createExpense} onChange={() => setCreateExpense((v) => !v)} label="Lançar como gasto" />
        Lançar como gasto de {monthLabel(month)}
      </label>
      {createExpense && (
        <Field label="Forma de pagamento" optional>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="w-full h-11 rounded-xl border border-line bg-surface px-3.5 text-[15px] text-ink"
          >
            <option value="">Selecione</option>
            {paymentMethods.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </Field>
      )}
      {createExpense && (
        <Field label="Categoria do gasto">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full h-11 rounded-xl border border-line bg-surface px-3.5 text-[15px] text-ink"
          >
            {allCategories().map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </Field>
      )}
      <p className="text-[13px] text-gold flex items-start gap-2">
        <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        {createExpense
          ? "O gasto entra em Gastos com o total e soma no cartão escolhido. Os itens vão para Comprados."
          : "Só marca os itens como comprados; nenhum gasto é lançado."}
      </p>
      {error && <p className="text-[14px] text-coral">{error}</p>}
    </Modal>
  );
}
