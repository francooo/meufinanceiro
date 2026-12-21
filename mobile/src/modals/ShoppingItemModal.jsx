/* Item de lista de compras (Mercado e Farmácia, fase 1): nome, quantidade com
   unidade, marca, embalagem (para o preço por kg/L), preço estimado e
   observação. Substitui o ChecklistModal nessas duas abas; Desejos continua
   com ele. */
import { useState } from "react";
import { Package, Pill, Ruler, ShoppingCart, Tag } from "lucide-react-native";
import { Sheet } from "../ui/Sheet";
import { parseAmount } from "../core/amount";
import { amountToInput, fmt } from "../core/format";
import { UNITS, unitPrice } from "../core/shopping";
import { uid } from "../core/uid";
import { AmountField, Field, MoreOptions, SegmentedField, TextField } from "../ui/fields";

const numToInput = (n) => (n == null ? "" : String(n).replace(".", ","));
/* Vazio = sem valor (null); lixo digitado = NaN (bloqueia o salvar). */
const readNum = (s) => {
  if (s.trim() === "") return null;
  const n = parseAmount(s);
  return Number.isNaN(n) || n <= 0 ? NaN : n;
};

export default function ShoppingItemModal({ visible, kind, item, onClose, onSave }) {
  const isFarm = kind === "farmacia";
  /* O id nasce com o rascunho: se a gravação falhar e a pessoa tentar de novo,
     é o mesmo item (o servidor ignora o repetido). */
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
  const amount = value.trim() === "" ? 0 : parseAmount(value);
  const amountOk = !Number.isNaN(amount) && amount >= 0;
  const canSave = title.trim() !== "" && !Number.isNaN(q) && !Number.isNaN(s) && amountOk;
  const perUnit = amount > 0 && s ? unitPrice(amount, s, sizeUnit) : null;

  const submit = () => {
    if (!canSave) return;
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
  };

  return (
    <Sheet
      visible={visible}
      title={item ? "Editar item" : "Novo item"}
      subtitle={isFarm ? "Item da sua lista de farmácia." : "Item da sua lista de compras."}
      onClose={onClose}
      onSave={submit}
      canSave={canSave}
      saveLabel={item ? "Salvar alterações" : "Adicionar item"}
    >
      <Field label="Nome do item">
        <TextField value={title} onChangeText={setTitle} placeholder={isFarm ? "Ex.: Dipirona" : "Ex.: Arroz"} autoFocus={!item} icon={isFarm ? Pill : ShoppingCart} />
      </Field>
      <Field label="Quantidade" optional error={Number.isNaN(q) ? "Quantidade inválida." : undefined} hint={item?.quantity && item?.qty == null ? `Anotado antes: ${item.quantity}` : undefined}>
        <TextField value={qty} onChangeText={setQty} placeholder="Ex.: 2" icon={Package} keyboardType="decimal-pad" invalid={Number.isNaN(q)} />
      </Field>
      {q != null && !Number.isNaN(q) ? <SegmentedField value={unit} options={UNITS} onSelect={setUnit} /> : null}
      <Field label="Preço estimado" optional hint="Por unidade; em kg ou L, o total do item." error={amountOk ? undefined : "Valor inválido."}>
        <AmountField value={value} onChangeText={setValue} invalid={!amountOk} />
      </Field>
      <MoreOptions label="Marca, embalagem e observação" defaultOpen={!!(item?.brand || item?.sizeValue || item?.note)}>
        <Field label="Marca" optional>
          <TextField value={brand} onChangeText={setBrand} placeholder="Ex.: Tio João" icon={Tag} />
        </Field>
        <Field
          label="Tamanho da embalagem"
          optional
          error={Number.isNaN(s) ? "Tamanho inválido." : undefined}
          hint={perUnit ? `${fmt(perUnit.value)} por ${perUnit.per}` : "Com o preço, mostra quanto sai o kg ou o litro."}
        >
          <TextField value={sizeValue} onChangeText={setSizeValue} placeholder="Ex.: 5" icon={Ruler} keyboardType="decimal-pad" invalid={Number.isNaN(s)} />
        </Field>
        {s != null && !Number.isNaN(s) ? <SegmentedField value={sizeUnit} options={UNITS} onSelect={setSizeUnit} /> : null}
        <Field label="Observação" optional>
          <TextField value={note} onChangeText={setNote} placeholder="Ex.: o da caixa azul" />
        </Field>
      </MoreOptions>
    </Sheet>
  );
}
