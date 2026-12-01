/* Avisos de proximo recebimento e pagamento, acima das abas, em todas as
   telas — como na 1.2.0 (HomeScreen.jsx:730-756 em 11cfa50). Diferente do card
   "Proximos 7 dias" do Inicio, nao tem limite de prazo: mostra a PROXIMA data,
   mesmo daqui a semanas, e todos os itens dela. Gasto vencido aparece primeiro
   como "Gasto vencido em". Logica em core/upcoming.js (a mesma da 1.2.0). */
import { useMemo } from "react";
import { Text, View } from "react-native";
import { ArrowDownRight, ArrowUpRight, TriangleAlert } from "lucide-react-native";
import { fmt, formatDateBR } from "../core/format";
import { totalOf } from "../core/group";
import { nextExpenses, nextIncomes } from "../core/upcoming";
import { STROKE } from "./icons";
import { NUM, useTheme } from "./theme";

function Notice({ tone, icon: Icon, headline, date, items, label }) {
  const { colors } = useTheme();
  const box = { income: "bg-tint-green border-positive/30", due: "bg-tint-gold border-champagne/50", overdue: "bg-tint-coral border-coral/30" }[tone];
  const color = { income: colors.positive, due: colors.gold, overdue: colors.coral }[tone];
  return (
    <View className={"flex-row items-start gap-2.5 rounded-[14px] border px-3.5 py-2.5 " + box}>
      <Icon size={16} color={color} strokeWidth={STROKE + 0.3} style={{ marginTop: 2 }} />
      <View className="flex-1 min-w-0">
        <Text className="font-brand-semibold text-[13px]" style={{ color }}>
          {headline} {formatDateBR(date)}
        </Text>
        <Text className="font-brand text-[12px] text-ink leading-[17px]" numberOfLines={2} style={NUM}>
          {items.map(label).join(", ")} · {fmt(totalOf(items))}
        </Text>
      </View>
    </View>
  );
}

export function MonthAlerts({ expenses, incomes }) {
  const income = useMemo(() => nextIncomes(incomes), [incomes]);
  const expense = useMemo(() => nextExpenses(expenses), [expenses]);
  if (!income && !expense) return null;
  return (
    <View className="gap-2 mb-3">
      {expense ? (
        <Notice
          tone={expense.overdue ? "overdue" : "due"}
          icon={expense.overdue ? TriangleAlert : ArrowDownRight}
          headline={expense.overdue ? "Gasto vencido em" : "Você precisa pagar no dia"}
          date={expense.date}
          items={expense.items}
          label={(e) => e.description}
        />
      ) : null}
      {income ? (
        <Notice tone="income" icon={ArrowUpRight} headline="Você vai receber no dia" date={income.date} items={income.items} label={(i) => i.source} />
      ) : null}
    </View>
  );
}
