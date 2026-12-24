/* "Finalizar compra" do Modo Mercado: os itens no carrinho viram comprados e,
   marcado "Lançar como gasto", o total vira UM gasto do mês aberto, na forma
   de pagamento escolhida. O total e o gasto são decididos no servidor
   (POST /api/shopping/lists/:id/checkout); o número aqui é a mesma conta, só
   para mostrar.

   O id do gasto nasce quando a folha abre e fica nela: tocar em Finalizar de
   novo depois de uma falha não lança o gasto duas vezes. */
import { useState } from "react";
import { Text, View } from "react-native";
import { CreditCard, Store, Tag } from "lucide-react-native";
import { Sheet } from "../ui/Sheet";
import { Field, SelectField, SwitchRow, TextField } from "../ui/fields";
import { BigAmount, InfoNote } from "../ui/kit";
import { fmt, monthLabel } from "../core/format";
import { doneDateForMonth } from "../core/checklist";
import { uid } from "../core/uid";
import { allCategories, checkoutCategoryFor } from "../core/catalog";

export default function CheckoutSheet({ visible, listName, kind, total, count, month, paymentMethods, onClose, onConfirm }) {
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
    } catch (err) {
      setError("A compra não foi finalizada. Toque em Finalizar para tentar de novo — o gasto não será lançado duas vezes.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      title="Finalizar compra"
      subtitle={`${count} ${count === 1 ? "item" : "itens"} no carrinho de ${listName}`}
      onClose={onClose}
      onSave={confirm}
      canSave={count > 0 && !saving}
      saveLabel={saving ? "Finalizando…" : "Finalizar compra"}
    >
      <View className="gap-1">
        <Text className="font-display-regular text-[14px] text-muted">Total no carrinho</Text>
        <BigAmount tone="coral">{fmt(total)}</BigAmount>
      </View>
      <Field label="Loja" optional>
        <TextField value={store} onChangeText={setStore} placeholder={`Ex.: Atacadão (vazio: "${listName}")`} icon={Store} maxLength={120} />
      </Field>
      <SwitchRow label={`Lançar como gasto de ${monthLabel(month)}`} value={createExpense} onToggle={() => setCreateExpense((v) => !v)} />
      {createExpense ? (
        <Field label="Forma de pagamento" optional>
          <SelectField value={paymentMethod} options={paymentMethods} onSelect={setPaymentMethod} title="Forma de pagamento" icon={CreditCard} placeholder="Selecione" />
        </Field>
      ) : null}
      {createExpense ? (
        <Field label="Categoria do gasto">
          <SelectField value={category} options={allCategories()} onSelect={setCategory} title="Categoria" icon={Tag} placeholder="Selecione" />
        </Field>
      ) : null}
      <InfoNote>
        {createExpense
          ? "O gasto entra em Gastos com o total e soma no cartão escolhido. Os itens vão para Comprados."
          : "Só marca os itens como comprados; nenhum gasto é lançado."}
      </InfoNote>
      {error ? <Text className="font-brand text-[13px] text-coral">{error}</Text> : null}
    </Sheet>
  );
}
