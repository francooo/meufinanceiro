/* Conferência da nota lida pela IA (espelho da ReceiptReviewModal do site).
   Tudo é editável antes de gravar: loja, data, itens, desconto e total. A soma
   dos itens menos o desconto é comparada com o total impresso; se não bater, o
   aviso fica vermelho e pede revisão.

   Os ids da nota e do gasto nascem quando a folha abre e ficam nela: tocar em
   Salvar de novo depois de uma falha não grava duas vezes.

   O botão Salvar nunca fica mudo: com algo a corrigir ele diz o quê, e uma
   falha da API aparece em alerta e no topo da folha. A folha é comprida (uma
   nota tem dezenas de itens) e um aviso no fim dela ficava fora da tela — foi
   assim que "nota já lançada" passou por "não aconteceu nada".

   O servidor confere CNPJ, chave de acesso e data (avisos junto do campo),
   sugere o nome oficial da loja ou uma loja parecida que a pessoa já tem, e
   por item o nome que ela já usou. Nada é trocado sem ela ver: o nome usado
   na mesma loja vem preenchido, com "usar o lido" ao lado. */
import { useMemo, useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";
import { AlertTriangle, CheckCircle2, CreditCard, Plus, Sparkles, Store, Tag, Trash2 } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { Sheet } from "../ui/Sheet";
import { AmountField, DateField, Field, SegmentedField, SelectField, SwitchRow, TextField } from "../ui/fields";
import { Button, IconButton } from "../ui/kit";
import { NUM, useTheme } from "../ui/theme";
import { parseAmount } from "../core/amount";
import { brToIso, isoToBr } from "../core/dateinput";
import { amountToInput, fmt, monthLabel } from "../core/format";
import { checkTotals, guessPayment, matchListItems, receiptProblems } from "../core/receipts";
import { uid } from "../core/uid";
import { allCategories, checkoutCategoryFor } from "../core/catalog";

const toInput = (n) => (n == null ? "" : amountToInput(n));
const qtyInput = (n) => (n == null ? "1" : String(n).replace(".", ","));
const readMoney = (s) => (String(s).trim() === "" ? NaN : parseAmount(s));

/* Aviso da conferência (dourado), junto do campo. */
function Warn({ children }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-start gap-2 rounded-[10px] bg-tint-gold px-3 py-2 mt-1.5">
      <AlertTriangle size={15} color={colors.gold} />
      <Text className="flex-1 font-brand text-[13px] text-ink">{children}</Text>
    </View>
  );
}
/* Sugestão com um botão: "Nome oficial: Zaffari · Usar". */
export function Suggest({ text, action, onPress }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center gap-2 rounded-[10px] bg-tint-green px-3 py-2 mt-1.5">
      <Sparkles size={15} color={colors.positive} />
      <Text className="flex-1 font-brand text-[13px] text-ink" numberOfLines={2}>{text}</Text>
      <Touchable variant="icon" onPress={onPress} className="px-1 py-1">
        <Text className="font-brand-semibold text-[13px] text-positive">{action}</Text>
      </Touchable>
    </View>
  );
}

const saveErrorMessage = (err) =>
  err.status === 409 && /já foi lançada/i.test(err.message || "")
    ? "Esta nota já foi lançada antes, e o gasto dela já está no mês da compra. Nada foi gravado de novo. Ela aparece em Notas fiscais do mês da compra."
    : err.message || "Falha ao salvar a nota.";

export default function ReceiptReviewSheet({ proposal, shopItems, paymentMethods, onClose, onSave }) {
  const { colors } = useTheme();
  const [ids] = useState(() => ({ receipt: uid(), expense: uid() }));
  const [store, setStore] = useState(proposal.store?.label || proposal.store?.name || "");
  const [cnpj, setCnpj] = useState(proposal.store?.cnpj || null);
  const warns = (fields) => (proposal.warnings || []).filter((w) => fields.includes(w.field));
  const official = proposal.store?.official;
  const storeSuggestion = proposal.store?.suggestion;
  const [date, setDate] = useState(proposal.date ? isoToBr(proposal.date) : "");
  const [rows, setRows] = useState(() =>
    proposal.items.map((it) => ({
      key: uid(),
      description: it.description,
      /* Mesmo código na mesma loja: o nome que a pessoa já usou vem preenchido. */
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

  const iso = brToIso(date);
  const parsed = rows.map((r) => ({ ...r, qtyN: parseAmount(r.qty), totalN: readMoney(r.total) }));
  const totalN = readMoney(total);
  const discountN = String(discount).trim() === "" ? 0 : parseAmount(discount);
  const check = checkTotals(parsed.map((r) => ({ total: r.totalN })), discountN, totalN);
  const problems = receiptProblems({ store, iso, totalN, discountN, rows: parsed });
  const suggested = useMemo(() => new Set(matchListItems(parsed, pending)), [parsed, pending]);
  const listChoices = pending.filter((i) => suggested.has(i.id) || marked.has(i.id));

  const setRow = (key, patch) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const toggleMarked = (id) =>
    setMarked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = async () => {
    if (saving) return;
    if (problems.length) {
      const shown = problems.slice(0, 6).map((p) => `• ${p}`);
      if (problems.length > 6) shown.push(`• e mais ${problems.length - 6}.`);
      Alert.alert("Falta corrigir antes de salvar", shown.join("\n"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave({
        id: ids.receipt,
        store: { name: store.trim(), cnpj: cnpj || null },
        date: iso,
        time: proposal.time || null,
        accessKey: proposal.accessKey || null,
        items: parsed.map((r) => ({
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
    } catch (err) {
      const msg = saveErrorMessage(err);
      setError(msg);
      Alert.alert("Nota não salva", msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      visible
      title="Conferir nota fiscal"
      subtitle="A IA leu a foto. Confira e corrija antes de salvar."
      onClose={onClose}
      onSave={save}
      canSave={!saving}
      saveLabel={saving ? "Salvando…" : "Salvar nota"}
    >
      {error ? (
        <View className="flex-row items-start gap-2.5 rounded-[14px] px-4 py-3 bg-tint-coral">
          <AlertTriangle size={18} color={colors.coral} />
          <Text className="flex-1 font-brand text-[14px] text-coral">{error}</Text>
        </View>
      ) : null}
      <Field label="Loja">
        <TextField value={store} onChangeText={setStore} placeholder="Nome do mercado ou farmácia" icon={Store} maxLength={120} invalid={!store.trim()} />
        {official && official !== store ? <Suggest text={`Nome oficial pelo CNPJ: ${official}`} action="Usar" onPress={() => setStore(official)} /> : null}
        {storeSuggestion && store !== storeSuggestion.name && store !== storeSuggestion.label ? (
          <Suggest
            text={`É a loja ${storeSuggestion.label}, que você já tem?`}
            action="Sim"
            onPress={() => {
              setStore(storeSuggestion.name);
              setCnpj(storeSuggestion.cnpj);
            }}
          />
        ) : null}
        {warns(["store", "cnpj", "accessKey"]).map((w, i) => <Warn key={i}>{w.message}</Warn>)}
      </Field>
      <Field label="Data da compra" error={iso ? undefined : "Informe a data."}>
        <DateField value={date} onChangeText={setDate} invalid={!iso} clearable={false} />
        {warns(["date"]).map((w, i) => <Warn key={i}>{w.message}</Warn>)}
      </Field>

      <Field label={`Itens (${rows.length})`}>
        <View className="rounded-[14px] border border-line">
          {rows.map((r, i) => {
            const qtyBad = !(parseAmount(r.qty) > 0);
            const totalBad = !(readMoney(r.total) >= 0);
            return (
              <View key={r.key} className={"px-3 py-2.5 gap-2 " + (i > 0 ? "border-t border-line " : "") + (r.doubtful ? "bg-tint-gold" : "")}>
                <View className="flex-row items-center gap-2">
                  <TextInput
                    value={r.name}
                    onChangeText={(v) => setRow(r.key, { name: v })}
                    accessibilityLabel="Nome do item"
                    placeholder="Nome do item"
                    placeholderTextColor={colors.muted}
                    className={"flex-1 h-10 rounded-[10px] border bg-surface px-3 font-brand text-[14px] text-ink " + (r.name.trim() ? "border-line" : "border-coral")}
                  />
                  <IconButton icon={Trash2} label={`Remover ${r.name}`} onPress={() => setRows((prev) => prev.filter((x) => x.key !== r.key))} />
                </View>
                <View className="flex-row items-center gap-2">
                  <TextInput
                    value={r.qty}
                    onChangeText={(v) => setRow(r.key, { qty: v.replace(/[^\d.,]/g, "") })}
                    keyboardType="decimal-pad"
                    accessibilityLabel="Quantidade"
                    className={"w-16 h-10 rounded-[10px] border bg-surface px-2 font-brand text-[14px] text-ink " + (qtyBad ? "border-coral" : "border-line")}
                    style={NUM}
                  />
                  <Text className="font-brand text-[13px] text-muted w-8">{r.unit}</Text>
                  <View className="flex-1">
                    <AmountField value={r.total} onChangeText={(v) => setRow(r.key, { total: v, doubtful: false })} invalid={totalBad} />
                  </View>
                </View>
                {r.suggestion?.sameCode && r.name === r.suggestion.name && r.readName !== r.suggestion.name ? (
                  <Suggest text="Nome que você já usou nesta loja." action="Usar o lido" onPress={() => setRow(r.key, { name: r.readName })} />
                ) : r.suggestion && !r.suggestion.sameCode && r.name !== r.suggestion.name ? (
                  <Suggest text={`Parece com: ${r.suggestion.name}`} action="Usar" onPress={() => setRow(r.key, { name: r.suggestion.name })} />
                ) : null}
                {r.doubtful || (r.description && r.description !== r.name) ? (
                  <Text className="font-brand text-[12px] text-muted">
                    {r.doubtful ? <Text className="font-brand-semibold text-gold">Confira este item · </Text> : null}
                    Na nota: {r.description}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
        <View className="mt-2 self-start">
          <Button
            label="Adicionar item"
            icon={Plus}
            variant="ghost"
            onPress={() => setRows((prev) => [...prev, { key: uid(), description: "", name: "", qty: "1", unit: "un", total: "", doubtful: false }])}
          />
        </View>
      </Field>

      <View className="flex-row gap-3">
        <View className="flex-1">
          <Field label="Desconto" optional>
            <AmountField value={discount} onChangeText={setDiscount} invalid={Number.isNaN(discountN) || discountN < 0} />
          </Field>
        </View>
        <View className="flex-1">
          <Field label="Total pago">
            <AmountField value={total} onChangeText={setTotal} invalid={!(totalN > 0)} />
          </Field>
        </View>
      </View>

      <View className={"flex-row items-start gap-2.5 rounded-[14px] px-4 py-3 " + (check.matches ? "bg-tint-green" : "bg-tint-coral")}>
        {check.matches ? <CheckCircle2 size={18} color={colors.positive} /> : <AlertTriangle size={18} color={colors.coral} />}
        <Text className="flex-1 font-brand text-[14px]" style={{ color: check.matches ? colors.positive : colors.coral }}>
          Itens {fmt(check.itemsSum)}
          {discountN > 0 ? ` − desconto ${fmt(discountN)}` : ""} = {fmt(check.expected)}
          {check.matches
            ? " — bate com o total."
            : check.diff == null
              ? ". Informe o total impresso."
              : ` — diferença de ${fmt(Math.abs(check.diff))} para o total de ${fmt(totalN)}. Revise os itens antes de salvar.`}
        </Text>
      </View>

      <Field label="Tipo de compra">
        <SegmentedField value={kind} onSelect={setKind} options={[{ value: "mercado", label: "Mercado" }, { value: "farmacia", label: "Farmácia" }]} />
      </Field>
      <SwitchRow
        label={`Lançar ${fmt(Number.isNaN(totalN) ? 0 : totalN)} como gasto${iso ? ` de ${monthLabel(iso.slice(0, 7))}` : ""}`}
        value={createExpense}
        onToggle={() => setCreateExpense((v) => !v)}
      />
      {createExpense ? (
        <Field label="Forma de pagamento" optional hint={proposal.paymentMethod ? `Na nota: ${proposal.paymentMethod}` : undefined}>
          <SelectField value={paymentMethod} options={paymentMethods} onSelect={setPaymentMethod} title="Forma de pagamento" icon={CreditCard} placeholder="Selecione" />
        </Field>
      ) : null}
      {createExpense ? (
        <Field label="Categoria do gasto">
          <SelectField value={category} options={allCategories()} onSelect={setPickedCategory} title="Categoria" icon={Tag} placeholder="Selecione" />
        </Field>
      ) : null}

      {listChoices.length > 0 ? (
        <Field label="Marcar como comprados na lista">
          {listChoices.map((li) => (
            <SwitchRow key={li.id} label={li.title} value={marked.has(li.id)} onToggle={() => toggleMarked(li.id)} />
          ))}
        </Field>
      ) : null}

    </Sheet>
  );
}
