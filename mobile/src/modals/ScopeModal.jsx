/* "Só esta parcela" ou "Esta e as próximas" — ao editar ou excluir uma parcela
   que tem próximas. Espelho de InstallmentScopeDialog (src/web/ui/form.jsx).
   Mesmo visual do ConfirmModal: diálogo central, porque a pergunta precisa do
   texto explicando o que cada escolha faz. */
import { Modal, Pressable, Text, View } from "react-native";
import { Layers, Trash2 } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { IconBubble } from "../ui/kit";
import { useTheme } from "../ui/theme";

export default function ScopeModal({ scope, onOnlyThis, onThisAndNext, onCancel }) {
  const { colors } = useTheme();
  const item = scope?.item;
  const isDelete = scope?.kind === "delete";
  const intro = item ? `“${item.description}” é a parcela ${item.installmentNumber} de ${item.installmentTotal}.` : "";
  const question = isDelete
    ? " Excluir só esta ou também as próximas?"
    : " A mudança vale só para esta ou também para as próximas? Parcelas pagas continuam pagas.";

  return (
    <Modal visible={!!scope} animationType="fade" transparent onRequestClose={onCancel}>
      <Pressable className="flex-1 items-center justify-center px-6" style={{ backgroundColor: colors.scrim }} onPress={onCancel}>
        <Pressable className="bg-surface rounded-[20px] w-full p-5" onPress={(e) => e.stopPropagation()}>
          <IconBubble icon={isDelete ? Trash2 : Layers} tone={isDelete ? "coral" : "gold"} />
          <Text className="font-display text-[21px] text-heading mt-3 mb-1">{isDelete ? "Excluir parcela?" : "Alterar parcela?"}</Text>
          <Text className="font-brand text-[14px] text-muted mb-5 leading-5">
            {intro}
            {question}
          </Text>
          <View className="gap-2">
            <Touchable onPress={onOnlyThis} className="h-12 rounded-[12px] border border-line items-center justify-center">
              <Text className="font-brand-semibold text-[14px] text-ink">Só esta parcela</Text>
            </Touchable>
            <Touchable
              onDark
              onPress={onThisAndNext}
              className={"h-12 rounded-[12px] items-center justify-center " + (isDelete ? "bg-coral" : "bg-forest-2")}
            >
              <Text className="font-brand-semibold text-[14px] text-white">Esta e as próximas</Text>
            </Touchable>
            <Touchable onPress={onCancel} className="h-11 items-center justify-center">
              <Text className="font-brand-medium text-[14px] text-muted">Cancelar</Text>
            </Touchable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
