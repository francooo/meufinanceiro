/* Modo Mercado: tela cheia de UMA lista, para usar com o carrinho na mão.
   Letra grande; um toque põe o item no carrinho e abre o campo do preço da
   etiqueta; a barra de baixo mostra o total no carrinho, o que falta e o
   orçamento (âmbar a partir de 90%, vermelho ao estourar). "Finalizar compra"
   abre a CheckoutSheet. */
import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Camera, Check, ShoppingCart, X } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { Button, IconButton, Meter } from "../ui/kit";
import { STROKE } from "../ui/icons";
import { NUM, useTheme } from "../ui/theme";
import { parseAmount } from "../core/amount";
import { amountToInput, fmt } from "../core/format";
import { budgetState, cartTotals, formatQty, formatSize, itemTotal } from "../core/shopping";
import CheckoutSheet from "../modals/CheckoutSheet";
import { store as api } from "../api/store";
import { pickPhotos } from "../api/photo";

/* Preço da etiqueta: o texto cru fica no estado e só vira número ao sair do
   campo — converter a cada tecla impediria de digitar "5,".
   A câmera lê a etiqueta pela IA (/api/prices/tag) e só PREENCHE o campo: o
   valor vale quando a pessoa confirma (Concluir no teclado ou sair do campo). */
function ShelfPrice({ item, onCommit }) {
  const { colors } = useTheme();
  const [text, setText] = useState(item.shelfPrice != null ? amountToInput(item.shelfPrice) : "");
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState("");
  const [readError, setReadError] = useState("");
  const inputRef = useRef(null);
  const readTag = async () => {
    setReadError("");
    setReadNote("");
    try {
      const [uri] = await pickPhotos({ source: "camera", max: 1, preset: "tag" });
      if (!uri) return;
      setReading(true);
      const tag = await api.readTag(uri);
      setText(amountToInput(tag.price));
      setReadNote(`Lido da etiqueta${tag.name ? `: ${tag.name}` : ""}${tag.unit === "kg" ? " (preço por kg)" : ""}${tag.promo ? " · promoção" : ""}. Confira e toque em Concluir.`);
      inputRef.current?.focus();
    } catch (err) {
      setReadError(err.message || "Falha ao ler a etiqueta.");
    } finally {
      setReading(false);
    }
  };
  const commit = () => {
    const raw = text.trim();
    const n = raw === "" ? null : parseAmount(raw);
    if (n != null && (Number.isNaN(n) || n < 0)) return; // lixo: não grava, o campo continua com o texto
    if (n === (item.shelfPrice ?? null)) return;
    onCommit(n);
  };
  const weighed = item.unit && item.unit !== "un" && item.unit !== "pct";
  return (
    <View className="mt-2">
    <View className="flex-row items-center gap-2">
      <Text className="font-brand text-[13px] text-muted">{weighed ? "Preço na balança" : "Preço da etiqueta"}</Text>
      <TextInput
        ref={inputRef}
        value={text}
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        placeholder="0,00"
        placeholderTextColor={colors.muted}
        keyboardType="decimal-pad"
        returnKeyType="done"
        accessibilityLabel={`Preço de ${item.title}`}
        className="flex-1 h-11 rounded-[10px] border border-line bg-surface px-3 font-brand text-[17px] text-ink"
        style={NUM}
      />
      {reading ? (
        <ActivityIndicator color={colors.positive} style={{ width: 44 }} />
      ) : (
        <IconButton icon={Camera} label={`Fotografar a etiqueta de ${item.title}`} onPress={readTag} tone="ink" size={44} boxed />
      )}
    </View>
    {readNote ? <Text className="font-brand text-[12px] text-muted mt-1">{readNote}</Text> : null}
    {readError ? <Text className="font-brand text-[12px] text-coral mt-1">{readError}</Text> : null}
    </View>
  );
}

export default function MarketMode({ visible, list, items, month, paymentMethods, onClose, onToggleCart, onShelfPrice, onCheckout }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [checkingOut, setCheckingOut] = useState(false);
  const pending = useMemo(
    () =>
      (items || [])
        .filter((i) => !i.doneAt)
        /* Fora do carrinho primeiro (é o que falta pegar), na ordem da lista. */
        .sort((a, b) => (!!a.inCartAt - !!b.inCartAt) || (a.order ?? 1e9) - (b.order ?? 1e9) || String(a.title).localeCompare(String(b.title))),
    [items]
  );
  const t = useMemo(() => cartTotals(items), [items]);
  const state = budgetState(t.inCart, list?.budget);
  const barColor = state === "estourou" ? colors.coral : state === "alerta" ? colors.gold : colors.positive;

  if (!list) return null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
        <View className="flex-row items-center gap-3 px-4 py-3 bg-surface border-b border-line">
          <ShoppingCart size={22} color={colors.positive} strokeWidth={STROKE} />
          <View className="flex-1 min-w-0">
            <Text className="font-display text-[20px] text-heading" numberOfLines={1}>{list.name}</Text>
            <Text className="font-brand text-[12px] text-muted">Modo Mercado · toque no item para pôr no carrinho</Text>
          </View>
          <IconButton icon={X} label="Sair do Modo Mercado" onPress={onClose} tone="ink" boxed />
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
          {pending.length === 0 ? (
            <Text className="font-brand text-[16px] text-muted text-center py-10">Nada pendente nesta lista.</Text>
          ) : null}
          {pending.map((it) => {
            const inCart = !!it.inCartAt;
            const extra = [formatQty(it.qty, it.unit, it.quantity), it.brand, formatSize(it.sizeValue, it.sizeUnit)].filter(Boolean).join(" · ");
            const total = itemTotal(it);
            return (
              <View key={it.id} className={"rounded-[16px] border px-4 py-3.5 " + (inCart ? "bg-tint-green border-line" : "bg-surface border-line")}>
                <Touchable
                  variant="row"
                  onPress={() => onToggleCart(it)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: inCart }}
                  accessibilityLabel={inCart ? `Tirar ${it.title} do carrinho` : `Pôr ${it.title} no carrinho`}
                  className="flex-row items-center gap-3.5"
                >
                  <View
                    className="h-8 w-8 rounded-[9px] border-2 items-center justify-center"
                    style={inCart ? { backgroundColor: colors.forest2, borderColor: colors.forest2 } : { borderColor: colors.line }}
                  >
                    {inCart ? <Check size={18} color="#ffffff" strokeWidth={3} /> : null}
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text className={"font-display text-[20px] " + (inCart ? "text-muted" : "text-heading")}>{it.title}</Text>
                    {extra ? <Text className="font-brand text-[14px] text-muted">{extra}</Text> : null}
                  </View>
                  {total > 0 ? (
                    <Text className="font-display text-[17px] text-heading" style={NUM}>{fmt(total)}</Text>
                  ) : null}
                </Touchable>
                {inCart ? <ShelfPrice key={`${it.id}-${it.shelfPrice ?? ""}`} item={it} onCommit={(p) => onShelfPrice(it.id, p)} /> : null}
              </View>
            );
          })}
        </ScrollView>

        <View className="bg-surface border-t border-line px-4 pt-3 gap-2.5" style={{ paddingBottom: insets.bottom + 10 }}>
          <View className="flex-row items-end justify-between">
            <View>
              <Text className="font-brand text-[12px] text-muted">No carrinho ({t.inCartCount})</Text>
              <Text className="font-display text-[26px] text-heading" style={NUM}>{fmt(t.inCart)}</Text>
            </View>
            <View className="items-end">
              <Text className="font-brand text-[12px] text-muted">
                Faltam {t.missingCount} {t.missingCount === 1 ? "item" : "itens"}
              </Text>
              <Text className="font-brand-semibold text-[14px] text-ink" style={NUM}>
                {t.missingEstimate > 0 ? `~${fmt(t.missingEstimate)}` : "—"}
              </Text>
            </View>
          </View>
          {state ? (
            <View className="gap-1">
              <Meter value={t.inCart} max={list.budget} color={barColor} height={8} />
              <Text className="font-brand-medium text-[12px]" style={{ color: barColor }}>
                {state === "estourou"
                  ? `Passou ${fmt(t.inCart - list.budget)} do orçamento de ${fmt(list.budget)}`
                  : state === "alerta"
                    ? `Perto do limite: ${fmt(list.budget - t.inCart)} até ${fmt(list.budget)}`
                    : `Orçamento: ${fmt(list.budget)} · restam ${fmt(list.budget - t.inCart)}`}
              </Text>
            </View>
          ) : null}
          <Button label="Finalizar compra" icon={Check} size="lg" full disabled={t.inCartCount === 0} onPress={() => setCheckingOut(true)} />
        </View>
      </View>

      {checkingOut ? (
        <CheckoutSheet
          visible
          listName={list.name}
          kind={list.kind}
          total={t.inCart}
          count={t.inCartCount}
          month={month}
          paymentMethods={paymentMethods}
          onClose={() => setCheckingOut(false)}
          onConfirm={async (body) => {
            await onCheckout(list.id, body);
            setCheckingOut(false);
          }}
        />
      ) : null}
    </Modal>
  );
}
