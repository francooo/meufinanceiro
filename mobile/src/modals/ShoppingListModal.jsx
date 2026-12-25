/* Nova lista, renomear e orçamento: os mesmos dois campos. */
import { useState } from "react";
import { ListChecks } from "lucide-react-native";
import { Sheet } from "../ui/Sheet";
import { parseAmount } from "../core/amount";
import { amountToInput } from "../core/format";
import { AmountField, Field, TextField } from "../ui/fields";

export default function ShoppingListModal({ visible, list, kind, typeName, onClose, onSave }) {
  const [name, setName] = useState(list?.name || "");
  const [budget, setBudget] = useState(list?.budget ? amountToInput(list.budget) : "");
  const amount = budget.trim() === "" ? null : parseAmount(budget);
  const budgetOk = amount == null || (!Number.isNaN(amount) && amount >= 0);
  const canSave = name.trim() !== "" && budgetOk;

  return (
    <Sheet
      visible={visible}
      title={list ? "Editar lista" : "Nova lista"}
      subtitle={typeName ? `Uma lista de ${typeName}.` : kind === "farmacia" ? "Uma lista de farmácia." : "Ex.: Churrasco, Mês, Festa."}
      onClose={onClose}
      onSave={() => canSave && onSave({ name: name.trim(), budget: amount || null })}
      canSave={canSave}
      saveLabel={list ? "Salvar" : "Criar lista"}
    >
      <Field label="Nome da lista">
        <TextField value={name} onChangeText={setName} placeholder="Ex.: Churrasco" autoFocus={!list} icon={ListChecks} maxLength={60} />
      </Field>
      <Field label="Orçamento" optional hint="O Modo Mercado avisa a partir de 90% e ao passar." error={budgetOk ? undefined : "Valor inválido."}>
        <AmountField value={budget} onChangeText={setBudget} invalid={!budgetOk} />
      </Field>
    </Sheet>
  );
}
