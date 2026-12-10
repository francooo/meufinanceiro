/* Lancamentos › Parcelados: as compras parceladas de todos os meses — quanto
   falta, quando termina e quanto pesa em cada um dos proximos meses.
   Espelho de src/web/screens/Parcelados.jsx; a conta e de core/installments.js. */
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { CalendarClock, ChevronDown, ChevronRight, CreditCard, Layers } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { fmt, monthLabel, SHORT_MONTHS } from "../core/format";
import { buildInstallmentsView, monthKeyOf } from "../core/installments";
import { BigAmount, Chip, EmptyState, FilterChip, IconBubble, Meter, OptionSheet, PageHeader, Panel, Skeleton } from "../ui/kit";
import { STROKE } from "../ui/icons";
import { NUM, useTheme } from "../ui/theme";
import { SelectCheckbox, SelectionHint } from "../ui/SelectionBar";

/* "2027-03" -> "mar/27" */
const shortMonth = (key) => {
  if (!key) return "";
  const [y, m] = key.split("-").map(Number);
  return `${SHORT_MONTHS[m - 1] || ""}/${String(y).slice(2)}`;
};

/* No modo soma, a caixinha marca a parcela do mes aberto — que e a propria
   linha de gasto (mesma chave de Gastos, entao nao soma duas vezes). Compra
   sem parcela neste mes nao tem o que somar e fica sem caixinha. */
function PurchaseRow({ p, onOpen, first, selecting, isSelected, onToggleSelect }) {
  const { colors } = useTheme();
  const parcelas = p.remainingCount === 1 ? "parcela" : "parcelas";
  const canSelect = selecting && !!p.currentId;
  return (
    <View className={"flex-row items-center gap-2 " + (first ? "" : "border-t border-line")}>
    {canSelect ? (
      <SelectCheckbox
        selected={isSelected ? isSelected(p.currentId) : false}
        onToggle={() => onToggleSelect(p.currentId, p.currentValue)}
        label={`Somar parcela ${p.currentNumber} de ${p.description}`}
      />
    ) : null}
    <Touchable
      variant="row"
      onPress={() => onOpen(p.nextOpen?.month || p.endMonth)}
      accessibilityLabel={`${p.description}, ${p.paidCount} de ${p.total} pagas`}
      className="flex-1 flex-row items-center gap-3 py-3.5"
    >
      <IconBubble icon={CreditCard} tone={p.done ? "green" : "gold"} size="sm" />
      <View className="flex-1 min-w-0 gap-1">
        <View className="flex-row items-center gap-2">
          <Text className="font-display text-[15px] text-heading" numberOfLines={1} style={{ flexShrink: 1 }}>
            {p.description}
          </Text>
          {p.currentNumber != null && !p.done ? <Chip tone="gold">{`${p.currentNumber} de ${p.total}`}</Chip> : null}
        </View>
        <Text className="font-brand text-[12px] text-muted" numberOfLines={1} style={NUM}>
          {[p.paymentMethod, `${fmt(p.value)} por mês`, p.done ? `quitada em ${shortMonth(p.endMonth)}` : `termina em ${shortMonth(p.endMonth)}`]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <View className="flex-row items-center gap-2 mt-0.5">
          <View className="flex-1">
            <Meter value={p.paidCount} max={p.total} color={colors.positive} height={5} />
          </View>
          <Text className="font-brand text-[11px] text-muted" style={NUM}>
            {p.paidCount} de {p.total} pagas
          </Text>
        </View>
      </View>
      <View className="items-end shrink-0">
        {p.done ? (
          <Text className="font-brand-semibold text-[13px] text-positive">Quitada</Text>
        ) : (
          <>
            <Text className="font-display text-[15px] text-coral" style={NUM}>
              {fmt(p.remainingAmount)}
            </Text>
            <Text className="font-brand text-[11px] text-muted" style={NUM}>
              falta {p.remainingCount} {parcelas}
            </Text>
          </>
        )}
      </View>
    </Touchable>
    </View>
  );
}

export default function ParceladosTab({ purchases, month, error, onRetry, onOpenMonth, selecting, isSelected, onToggleSelect }) {
  const { colors } = useTheme();
  const [method, setMethod] = useState("");
  const [picker, setPicker] = useState(false);
  const [showDone, setShowDone] = useState(false);
  /* O mês aberto manda: dezembro mostra as parcelas de dezembro em diante. */
  const today = month || monthKeyOf();
  const view = useMemo(() => buildInstallmentsView(purchases || [], { month: today, paymentMethod: method }), [purchases, today, method]);
  const peak = Math.max(0, ...view.projection.map((m) => m.total));
  const methodOptions = [{ value: "", label: "Todas as formas" }, ...view.paymentMethods.map((p) => ({ value: p, label: p }))];

  return (
    <View className="gap-3.5">
      <PageHeader title="Parcelados" subtitle={`Parcelas de ${monthLabel(today).toLowerCase()} em diante`} />

      {error ? (
        <Panel className="gap-3">
          <Text className="font-brand text-[14px] text-coral">{error}</Text>
          <Touchable variant="icon" onPress={onRetry} className="self-start py-1">
            <Text className="font-brand-semibold text-[13px] text-positive">Tentar novamente</Text>
          </Touchable>
        </Panel>
      ) : purchases == null ? (
        <Panel className="gap-3">
          <Skeleton width={180} height={18} />
          <Skeleton height={56} />
          <Skeleton height={56} />
        </Panel>
      ) : purchases.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Layers}
            title="Nenhuma compra parcelada"
            text="Ao lançar um gasto em parcelas, ele aparece aqui com o quanto falta e quando termina."
          />
        </Panel>
      ) : (
        <>
          {selecting ? (
            <SelectionHint text={`Selecione as parcelas de ${monthLabel(today).toLowerCase()} que deseja somar`} />
          ) : (
          <Panel className="flex-row items-center gap-4">
            <IconBubble icon={CalendarClock} tone="coral" size="lg" />
            <View className="flex-1 min-w-0">
              <Text className="font-display-regular text-[15px] text-ink">Comprometido nos próximos meses</Text>
              <BigAmount tone="coral">{fmt(view.committed)}</BigAmount>
              <Text className="font-display-regular text-[14px] text-muted" style={NUM}>
                {view.active.length} {view.active.length === 1 ? "compra em andamento" : "compras em andamento"}
              </Text>
            </View>
          </Panel>
          )}

          <Panel>
            <Text className="font-display text-[17px] text-heading mb-2">Parcelas por mês</Text>
            <View className="flex-row items-end gap-2 h-28" accessibilityLabel="Soma das parcelas em aberto nos próximos 6 meses">
              {view.projection.map((m) => {
                const current = m.month === today;
                return (
                  <View key={m.month} className="flex-1 items-center justify-end gap-1 h-full">
                    <Text className="font-brand text-[10px] text-muted" numberOfLines={1} adjustsFontSizeToFit style={NUM}>
                      {m.total > 0 ? fmt(m.total).replace(",00", "") : "—"}
                    </Text>
                    <View
                      className="w-full rounded-[6px]"
                      style={{
                        height: peak > 0 ? Math.max(4, (m.total / peak) * 64) : 4,
                        backgroundColor: current ? colors.forest2 : colors.champagne,
                        opacity: current ? 1 : 0.7,
                      }}
                    />
                    <Text className={"text-[11px] " + (current ? "font-brand-semibold text-ink" : "font-brand text-muted")}>{shortMonth(m.month)}</Text>
                  </View>
                );
              })}
            </View>
          </Panel>

          <Panel>
            <View className="flex-row items-center justify-between gap-3 mb-1">
              <Text className="font-display text-[17px] text-heading">Em andamento</Text>
              {view.paymentMethods.length > 1 ? (
                <FilterChip icon={CreditCard} label={method || "Forma"} active={!!method} onPress={() => setPicker(true)} />
              ) : null}
            </View>
            {view.active.length === 0 ? (
              <Text className="font-brand text-[14px] text-muted py-4">
                Nenhuma compra em andamento{method ? " nesta forma de pagamento" : ""}.
              </Text>
            ) : (
              view.active.map((p, i) => <PurchaseRow key={p.group} p={p} onOpen={onOpenMonth} first={i === 0} selecting={selecting} isSelected={isSelected} onToggleSelect={onToggleSelect} />)
            )}

            {view.done.length > 0 ? (
              <View className="mt-3">
                <Touchable variant="icon" onPress={() => setShowDone((v) => !v)} accessibilityState={{ expanded: showDone }} className="flex-row items-center gap-1.5 self-start py-1">
                  {showDone ? <ChevronDown size={16} color={colors.muted} strokeWidth={STROKE} /> : <ChevronRight size={16} color={colors.muted} strokeWidth={STROKE} />}
                  <Text className="font-brand-semibold text-[13px] text-muted">Quitadas ({view.done.length})</Text>
                </Touchable>
                {showDone ? view.done.map((p, i) => <PurchaseRow key={p.group} p={p} onOpen={onOpenMonth} first={i === 0} selecting={selecting} isSelected={isSelected} onToggleSelect={onToggleSelect} />) : null}
              </View>
            ) : null}
          </Panel>
        </>
      )}

      <OptionSheet visible={picker} title="Forma de pagamento" options={methodOptions} value={method} onSelect={setMethod} onClose={() => setPicker(false)} />
    </View>
  );
}
