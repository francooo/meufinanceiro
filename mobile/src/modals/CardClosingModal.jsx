/* Fechamento de cartao (modal-novo-fechamento.jpg): cartao + valor a pagar no
   mes. Preso ao mes acessado — quem salva (HomeScreen) carimba o mes, nao este
   modal. O cartao e texto livre, com atalho para os cartoes ja conhecidos.

   "Novo cartão" abre a folha do cadastro de formas de pagamento por cima
   desta; salvo o cartão, ele já vem escolhido aqui. Falha ao cadastrar
   (nome repetido, sem conexão) aparece na própria folha do cadastro. */
import { useState } from "react";
import { Text, View } from "react-native";
import { CreditCard, Plus } from "lucide-react-native";
import { MethodSheet } from "../screens/PaymentMethodsPanel";
import { useTheme } from "../ui/theme";
import { Sheet } from "../ui/Sheet";
import { Touchable } from "../ui/Touchable";
import { parseAmount } from "../core/amount";
import { amountToInput } from "../core/format";
import { AmountField, Field, TextField } from "../ui/fields";

export default function CardClosingModal({ visible, item, suggestions = [], onClose, onSave, onCreateCard }) {
  const { colors } = useTheme();
  const [creating, setCreating] = useState(false);
  const [cardName, setCardName] = useState(item?.cardName || "");
  const [value, setValue] = useState(item ? amountToInput(item.value) : "");

  const amount = parseAmount(value);
  const amountOk = value.trim() !== "" && !Number.isNaN(amount) && amount >= 0;
  const canSave = cardName.trim() !== "" && amountOk;

  const submit = () => {
    if (!canSave) return;
    onSave({ cardName: cardName.trim(), value: amount }, item?.id);
  };

  const quick = suggestions.filter((s) => s !== cardName).slice(0, 6);

  return (
    <Sheet
      visible={visible}
      title={item ? "Editar fechamento" : "Novo fechamento"}
      subtitle="Valor total a pagar deste cartão no mês."
      onClose={onClose}
      onSave={submit}
      canSave={canSave}
      saveLabel={item ? "Salvar alterações" : "Salvar fechamento"}
    >
      <Field label="Cartão">
        <TextField value={cardName} onChangeText={setCardName} placeholder="Ex.: Nubank" autoFocus={!item} icon={CreditCard} />
        {quick.length > 0 || onCreateCard ? (
          <View className="flex-row flex-wrap gap-2 mt-2">
            {quick.map((s) => (
              <Touchable key={s} onPress={() => setCardName(s)} className="px-3 h-9 justify-center rounded-full border border-line bg-surface">
                <Text className="font-brand text-[12px] text-ink">{s}</Text>
              </Touchable>
            ))}
            {onCreateCard ? (
              <Touchable
                onPress={() => setCreating(true)}
                accessibilityLabel="Cadastrar um novo cartão"
                className="flex-row items-center gap-1 px-3 h-9 rounded-full border border-positive bg-tint-green"
              >
                <Plus size={14} color={colors.positive} />
                <Text className="font-brand-semibold text-[12px] text-positive">Novo cartão</Text>
              </Touchable>
            ) : null}
          </View>
        ) : null}
      </Field>

      <Field label="Valor a pagar" error={value.trim() === "" || amountOk ? undefined : "Valor inválido."}>
        <AmountField big value={value} onChangeText={setValue} />
      </Field>

      {creating ? (
        <MethodSheet
          item={null}
          presetName={quick.includes(cardName.trim()) ? "" : cardName.trim()}
          onClose={() => setCreating(false)}
          onSave={async (data) => {
            await onCreateCard(data);
            setCardName(data.name);
          }}
        />
      ) : null}
    </Sheet>
  );
}
