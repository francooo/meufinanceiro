/* Preços (fase 4 no app): inflação da sua cesta e histórico por produto e
   loja, montados no servidor com os itens das notas salvas. Só leitura. */
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronDown, Tags, X } from "lucide-react-native";
import { EmptyState, IconButton, Panel, SearchField } from "../ui/kit";
import { Touchable } from "../ui/Touchable";
import { STROKE } from "../ui/icons";
import { NUM, useTheme } from "../ui/theme";
import { fmt, formatDateBR, monthLabel } from "../core/format";
import { pctLabel } from "../core/receipts";
import { store as api } from "../api/store";

function Inflation() {
  const { colors } = useTheme();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api.inflation().then((d) => alive && setData(d), (err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);
  const tone = (n) => (n > 0 ? colors.coral : n < 0 ? colors.positive : colors.muted);

  if (error) return <Text className="font-brand text-[13px] text-coral">Inflação da cesta: {error}</Text>;
  const months = (data?.months || []).filter((m) => m.change != null);
  if (!months.length) return null;
  const last = months[months.length - 1];
  return (
    <Panel>
      <Text className="font-brand-semibold text-[15px] text-heading">Inflação da sua cesta</Text>
      <Text className="font-display text-[30px] mt-1" style={[NUM, { color: tone(last.change) }]}>{pctLabel(last.change)}</Text>
      <Text className="font-brand text-[13px] text-muted">
        em {monthLabel(last.month)}, comparando {last.matched} {last.matched === 1 ? "produto" : "produtos"} que você já tinha comprado
      </Text>
      {months.length > 1 ? (
        <View className="flex-row flex-wrap gap-2 mt-3">
          {months.slice(-6).map((m) => (
            <View key={m.month} className="rounded-[10px] bg-surface-2 px-2.5 py-1.5 flex-row gap-1">
              <Text className="font-brand text-[12px] text-muted">{monthLabel(m.month)}</Text>
              <Text className="font-brand-semibold text-[12px]" style={[NUM, { color: tone(m.change) }]}>{pctLabel(m.change)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {data.movers?.length ? (
        <View className="mt-3">
          <Text className="font-brand text-[12px] text-muted mb-1">O que mais mudou de preço</Text>
          {data.movers.slice(0, 5).map((m) => (
            <View key={m.key} className="flex-row items-center gap-2 py-1.5 border-t border-line">
              <Text className="flex-1 font-brand text-[14px] text-ink" numberOfLines={1}>{m.name}</Text>
              <Text className="font-brand text-[12px] text-muted" style={NUM}>{fmt(m.before)} → {fmt(m.now)}</Text>
              <Text className="w-14 text-right font-brand-semibold text-[13px]" style={[NUM, { color: tone(m.change) }]}>{pctLabel(m.change)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Panel>
  );
}

export default function PricesScreen({ visible, onClose }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const [products, setProducts] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);

  /* Espera curta: não faz uma chamada por tecla. */
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const t = setTimeout(async () => {
      setError("");
      try {
        const list = await api.prices(q.trim());
        if (alive) setProducts(list);
      } catch (err) {
        if (alive) {
          setError(err.message);
          setProducts([]);
        }
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, visible]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
        <View className="flex-row items-center gap-3 px-4 py-3 bg-surface border-b border-line">
          <Tags size={22} color={colors.positive} strokeWidth={STROKE} />
          <View className="flex-1 min-w-0">
            <Text className="font-display text-[20px] text-heading">Preços</Text>
            <Text className="font-brand text-[12px] text-muted">Quanto você pagou, por loja, ao longo do tempo</Text>
          </View>
          <IconButton icon={X} label="Fechar preços" onPress={onClose} tone="ink" boxed />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
          {visible ? <Inflation /> : null}
          <SearchField value={q} onChangeText={setQ} placeholder="Buscar produto (ex.: leite, arroz)" />
          {products === null ? (
            <ActivityIndicator color={colors.muted} />
          ) : error ? (
            <Text className="font-brand text-[14px] text-coral">{error}</Text>
          ) : products.length === 0 ? (
            <EmptyState icon={Tags} title={q ? "Nenhum produto com esse nome" : "Ainda não há preços"} text="O histórico é montado com as notas fiscais que você salva." />
          ) : (
            <Panel>
              {products.map((p, i) => {
                const up = p.change != null && p.change > 0;
                const down = p.change != null && p.change < 0;
                const isOpen = open === p.key;
                return (
                  <View key={p.key} className={i > 0 ? "border-t border-line" : ""}>
                    <Touchable variant="row" onPress={() => setOpen(isOpen ? null : p.key)} accessibilityState={{ expanded: isOpen }} className="flex-row items-center gap-3 py-3">
                      <View className="flex-1 min-w-0">
                        <Text className="font-brand text-[15px] text-ink" numberOfLines={1}>{p.name}</Text>
                        <Text className="font-brand text-[12px] text-muted" numberOfLines={2}>
                          Último: {p.last.store} em {formatDateBR(p.last.date)} · {p.count} {p.count === 1 ? "compra" : "compras"}
                          {p.count > 1 ? ` · de ${fmt(p.min)} a ${fmt(p.max)}` : ""}
                        </Text>
                      </View>
                      <View className="items-end">
                        <Text className="font-display text-[16px] text-heading" style={NUM}>{fmt(p.last.unitPrice)}<Text className="font-brand text-[11px] text-muted"> /{p.unit}</Text></Text>
                        {p.change != null ? (
                          <Text className="font-brand text-[12px]" style={[NUM, { color: up ? colors.coral : down ? colors.positive : colors.muted }]}>{pctLabel(p.change)}</Text>
                        ) : null}
                      </View>
                      <ChevronDown size={16} color={colors.muted} style={{ transform: [{ rotate: isOpen ? "0deg" : "-90deg" }] }} />
                    </Touchable>
                    {isOpen ? (
                      <View className="mb-3 rounded-[12px] bg-surface-2 px-3 py-1.5">
                        {p.history.map((h, k) => (
                          <View key={k} className="flex-row items-center gap-2 py-1">
                            <Text className="w-20 font-brand text-[13px] text-muted" style={NUM}>{formatDateBR(h.date)}</Text>
                            <Text className="flex-1 font-brand text-[13px] text-ink" numberOfLines={1}>{h.store}</Text>
                            <Text className={"font-brand text-[13px] " + (h.unitPrice === p.min && p.count > 1 ? "text-positive font-brand-semibold" : "text-ink")} style={NUM}>{fmt(h.unitPrice)}</Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Panel>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}
