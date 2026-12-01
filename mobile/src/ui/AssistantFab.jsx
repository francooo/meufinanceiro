/* Botao flutuante da assistente, no canto inferior direito, empilhado acima do
   botao de soma (SelectionFab) quando ele aparece. */
import { View } from "react-native";
import { Sparkles } from "lucide-react-native";
import { Touchable } from "./Touchable";
import { STROKE } from "./icons";

export const ASSISTANT_FAB_SPACE = 56 + 12;

export function AssistantFab({ onPress, bottom }) {
  return (
    <View className="absolute right-4" style={{ bottom }}>
      <Touchable
        onPress={onPress}
        accessibilityLabel="Abrir assistente financeira"
        className="h-[56px] w-[56px] rounded-[18px] items-center justify-center bg-champagne"
        style={{ elevation: 6, shadowColor: "#0a3827", shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 6 } }}
      >
        <Sparkles size={24} color="#16382c" strokeWidth={STROKE + 0.3} />
      </Touchable>
    </View>
  );
}
