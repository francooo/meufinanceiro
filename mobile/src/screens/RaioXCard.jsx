/* Raio-X do mercado (fase 5 no app), na visão geral: total das notas do mês,
   peso nos gastos, mercado × farmácia, comparação com o mês anterior e lojas.
   Calculado no servidor (/api/receipts/summary); some quando o mês não tem
   nota. `version` muda a cada nota salva ou apagada e força a recarga. */
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { Pill, ShoppingCart } from "lucide-react-native";
import { LinkAction, Meter, Panel, SectionTitle } from "../ui/kit";
import { NUM, useTheme } from "../ui/theme";
import { fmt, monthLabel } from "../core/format";
import { pctLabel } from "../core/receipts";
import { store as api } from "../api/store";

export default function RaioXCard({ month, totalGastos, version, onOpenReceipts }) {
  const { colors } = useTheme();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setError("");
    api.receiptsSummary(month).then((d) => alive && setData(d), (err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [month, version]);

  if (error) return <Text className="font-brand text-[13px] text-coral">Raio-X do mercado: {error}</Text>;
  if (!data || data.month !== month || data.count === 0) return null;

  const share = totalGastos > 0 ? Math.round((data.total / totalGastos) * 1000) / 10 : null;
  const maxStore = data.byStore[0]?.total || 1;

  return (
    <Panel>
      <SectionTitle action={<LinkAction label="Ver notas" onPress={onOpenReceipts} />}>Raio-X do mercado</SectionTitle>
      <Text className="font-display text-[28px] text-heading" style={NUM}>{fmt(data.total)}</Text>
      <Text className="font-brand text-[13px] text-muted">
        em {data.count} {data.count === 1 ? "nota" : "notas"}
        {share != null ? ` · ${String(share).replace(".", ",")}% dos gastos do mês` : ""}
      </Text>
      {data.change != null ? (
        <Text className="font-brand text-[13px] text-muted mt-1">
          <Text style={{ color: data.change > 0 ? colors.coral : data.change < 0 ? colors.positive : colors.muted }}>{pctLabel(data.change)}</Text>
          {` em relação a ${monthLabel(data.previous.month)} (${fmt(data.previous.total)})`}
        </Text>
      ) : null}
      <View className="flex-row gap-2.5 mt-3">
        {[["mercado", "Mercado", ShoppingCart], ["farmacia", "Farmácia", Pill]].map(([k, label, Icon]) => (
          <View key={k} className="flex-1 rounded-[12px] bg-surface-2 px-3 py-2.5">
            <View className="flex-row items-center gap-1.5">
              <Icon size={13} color={colors.muted} />
              <Text className="font-brand text-[12px] text-muted">{label}</Text>
            </View>
            <Text className="font-display text-[17px] text-heading" style={NUM}>{fmt(data.byKind[k])}</Text>
          </View>
        ))}
      </View>
      {data.byStore.length ? (
        <View className="mt-3 gap-2">
          <Text className="font-brand text-[12px] text-muted">Onde você mais gastou</Text>
          {data.byStore.slice(0, 5).map((s) => (
            <View key={s.store} className="gap-1">
              <View className="flex-row items-center gap-2">
                <Text className="flex-1 font-brand text-[14px] text-ink" numberOfLines={1}>{s.store}</Text>
                <Text className="font-brand text-[12px] text-muted">{s.count} {s.count === 1 ? "nota" : "notas"}</Text>
                <Text className="font-brand-semibold text-[14px] text-ink" style={NUM}>{fmt(s.total)}</Text>
              </View>
              <Meter value={s.total} max={maxStore} color={colors.positive} />
            </View>
          ))}
        </View>
      ) : null}
    </Panel>
  );
}
