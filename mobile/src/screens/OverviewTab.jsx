/* Inicio — Visao geral (inicio.jpg). */
import { useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Circle, Path } from "react-native-svg";
import { Archive, ArrowDown, ArrowUp, HandCoins, Landmark, PieChart, History, ReceiptText, Sparkles, Tags, Wallet } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { fmt, formatDayMonth, formatRelativeTime } from "../core/format";
import { buildByCat, buildRecentItems, totalOf } from "../core/group";
import { buildDonut, buildUpcoming, sobraSummary } from "../core/home";
import { catMeta } from "../core/catalog";
import { VA_WALLET_ID, walletNames } from "../core/wallets";
import { iconFor } from "../ui/icons";
import { Button, EmptyState, IconBubble, LinkAction, Meter, PageHeader, Panel, SectionTitle } from "../ui/kit";
import { NUM, useTheme } from "../ui/theme";
import RaioXCard from "./RaioXCard";

const BAR = { ok: ["#69cb98", "#b4ebc5"], warn: ["#D4A84B", "#e6c47a"], over: ["#C9785A", "#d99a80"] };

/* A carteira em destaque: a escolhida, ou a primeira ativa se a escolhida
   foi arquivada (ou ainda nao chegou do servidor). */
const pickWallet = (wallets, id) => wallets.find((w) => w.id === id) || wallets[0] || { id: "", name: "", recebido: 0, gasto: 0 };

function SobraCard({ wallet, onWalletChange, wallets }) {
  const current = pickWallet(wallets, wallet);
  const { recebido, gasto } = current;
  const s = sobraSummary(recebido, gasto);
  const others = wallets.filter((w) => w.id !== current.id);
  const toggle = (id, label) => {
    const on = current.id === id;
    return (
      <Touchable
        onPress={() => onWalletChange(id)}
        onDark
        accessibilityState={{ selected: on }}
        className="px-3 h-8 rounded-[9px] items-center justify-center"
        style={on ? { borderWidth: 1.5, borderColor: "#d4a84b" } : undefined}
      >
        <Text className={"text-[12px] " + (on ? "font-brand-semibold" : "font-brand")} style={{ color: on ? "#f3dfae" : "rgba(236,253,245,0.85)" }}>
          {label}
        </Text>
      </Touchable>
    );
  };
  const stat = (up, label, value) => (
    <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
      <View className="h-10 w-10 rounded-full items-center justify-center" style={{ backgroundColor: up ? "#2c7a57" : "#c0603f" }}>
        {up ? <ArrowUp size={19} color="#ffffff" strokeWidth={2.2} /> : <ArrowDown size={19} color="#ffffff" strokeWidth={2.2} />}
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-brand text-[12px]" style={{ color: "rgba(236,253,245,0.78)" }}>
          {label}
        </Text>
        <Text className="font-display text-[17px] text-white" style={NUM} numberOfLines={1} adjustsFontSizeToFit>
          {fmt(value)}
        </Text>
      </View>
    </View>
  );

  return (
    <LinearGradient colors={["#0f2e25", "#0d3a2b", "#0a3b2d"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: 20, padding: 18, overflow: "hidden" }}>
      {/* linha de grafico decorativa, como no kit */}
      <Svg pointerEvents="none" width="70%" height={120} viewBox="0 0 300 120" preserveAspectRatio="none" style={{ position: "absolute", right: 0, top: 46, opacity: 0.6 }}>
        <Path d="M0,110 C50,98 80,80 120,74 S190,48 215,42 S265,14 300,0" stroke="rgba(110,200,150,0.4)" strokeWidth={1.5} fill="none" />
        {[
          [120, 74],
          [215, 42],
          [270, 12],
        ].map(([x, y]) => (
          <Circle key={x} cx={x} cy={y} r={3.5} fill="rgba(110,200,150,0.6)" />
        ))}
      </Svg>
      <Text className="font-display text-[19px] text-white">Sobra do mês</Text>
      {/* Uma por carteira ativa (Configurações › Carteiras); rola na horizontal
          quando não cabem. */}
      {wallets.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-2 -mx-1" contentContainerStyle={{ paddingHorizontal: 4 }}>
          <View className="flex-row items-center rounded-[11px] p-0.5" style={{ borderWidth: 1, borderColor: "rgba(255,255,255,0.15)" }}>
            {wallets.map((w) => <View key={w.id}>{toggle(w.id, w.name)}</View>)}
          </View>
        </ScrollView>
      ) : (
        <Text className="font-brand text-[12px] mt-1" style={{ color: "rgba(236,253,245,0.75)" }}>{current.name}</Text>
      )}
      <Text className="font-display text-[36px] leading-[44px] mt-3" style={{ color: s.sobra < 0 ? "#f2b8a2" : "#ffffff", ...NUM }} numberOfLines={1} adjustsFontSizeToFit>
        {fmt(s.sobra)}
      </Text>
      <Text className="font-brand text-[14px]" style={{ color: "rgba(236,253,245,0.8)" }}>
        {s.sobra < 0 ? "Acima do que foi recebido" : "Disponível para seus planos"}
      </Text>
      <View className="flex-row items-center gap-3 mt-5">
        {stat(true, "Recebido", recebido)}
        <View className="h-10 w-px" style={{ backgroundColor: "rgba(255,255,255,0.15)" }} />
        {stat(false, "Gastos", gasto)}
      </View>
      <View className="flex-row items-center gap-3 mt-5">
        <View
          className="h-2.5 flex-1 rounded-full overflow-hidden"
          style={{ backgroundColor: "rgba(255,255,255,0.12)" }}
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: s.pct }}
        >
          <LinearGradient colors={BAR[s.tone]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: "100%", width: `${s.bar}%`, borderRadius: 99 }} />
        </View>
        <Text className="font-brand-medium text-[14px]" style={{ color: "rgba(236,253,245,0.85)", ...NUM }}>
          {s.pct}%
        </Text>
      </View>
      <Text className="font-brand text-[12px] mt-3 leading-[17px]" style={{ color: "rgba(236,253,245,0.8)" }}>
        {s.message}
      </Text>

      {/* As OUTRAS carteiras, sempre visiveis junto (como na 1.2.0, que mostrava
          VA e CLT/PJ lado a lado): trocar o seletor acima so troca qual fica em
          destaque, nunca esconde nenhuma. */}
      {others.map((w) => <OtherWallet key={w.id} wallet={w} />)}
    </LinearGradient>
  );
}

/* Rotulos da 1.2.0: o vale era Recebido / Usado / Restante; as outras,
   Recebido / Gasto / Sobra. */
const labelsFor = (id) => (id === VA_WALLET_ID ? { out: "Usado", left: "Restante" } : { out: "Gasto", left: "Sobra" });

function OtherWallet({ wallet: values }) {
  const l = { title: values.name, ...labelsFor(values.id) };
  const sobra = values.recebido - values.gasto;
  const cell = (label, value, warn) => (
    <View className="flex-1 min-w-0">
      <Text className="font-brand text-[11px]" style={{ color: "rgba(236,253,245,0.7)" }}>
        {label}
      </Text>
      <Text className="font-display text-[15px]" style={{ color: warn ? "#f2b8a2" : "#ffffff", ...NUM }} numberOfLines={1} adjustsFontSizeToFit>
        {fmt(value)}
      </Text>
    </View>
  );
  return (
    <View className="mt-4 pt-3.5" style={{ borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.12)" }}>
      <Text className="font-brand-semibold text-[12px] uppercase mb-2" style={{ color: "rgba(209,250,229,0.8)" }}>
        {l.title}
      </Text>
      <View className="flex-row gap-3">
        {cell("Recebido", values.recebido)}
        {cell(l.out, values.gasto)}
        {cell(l.left, sobra, sobra < 0)}
      </View>
    </View>
  );
}

function UpcomingCard({ expenses, incomes, onGo, onEditItem }) {
  const { colors } = useTheme();
  const items = useMemo(() => buildUpcoming(expenses, incomes), [expenses, incomes]);
  return (
    <Panel>
      <SectionTitle action={<LinkAction label="Ver todas" onPress={() => onGo("gastos")} />}>Próximos 7 dias</SectionTitle>
      {items.length === 0 ? (
        <Text className="font-brand text-[13px] text-muted text-center py-5">Nada previsto para os próximos 7 dias.</Text>
      ) : (
        items.map((it, idx) => {
          const income = it.kind === "income";
          const Icon = income ? HandCoins : iconFor(catMeta(it.category).icon);
          const dot = income ? colors.positive : it.overdue ? colors.coral : colors.gold;
          return (
            <Touchable key={`${it.kind}-${it.id}`} variant="row" onPress={() => onEditItem(it.kind, it.item)} className="flex-row items-center gap-3 py-2.5">
              <Text className={"w-12 text-[12px] " + (it.overdue ? "font-brand-semibold text-coral" : "font-brand text-muted")} style={NUM}>
                {it.date ? formatDayMonth(it.date) : "—"}
              </Text>
              <View className="items-center w-3 self-stretch justify-center">
                {idx > 0 ? <View className="absolute top-0 h-1/2 w-px bg-line" /> : null}
                {idx < items.length - 1 ? <View className="absolute bottom-0 h-1/2 w-px bg-line" /> : null}
                <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: dot }} />
              </View>
              <IconBubble icon={Icon} tone={income ? "green" : "coral"} size="sm" />
              <View className="flex-1 min-w-0">
                <Text className="font-display text-[15px] leading-[19px] text-heading" numberOfLines={2}>
                  {it.title}
                </Text>
                <Text className="font-brand text-[12px] text-muted" numberOfLines={1}>
                  {it.priority ? <Text className="font-brand-medium text-coral">Prioridade · </Text> : null}
                  {it.overdue ? <Text className="text-coral">Vencido · </Text> : null}
                  {it.subtitle}
                </Text>
              </View>
              <Text className="font-brand-semibold text-[13px]" style={{ color: income ? colors.positive : colors.coral, ...NUM }}>
                {income ? "+ " : "− "}
                {fmt(it.value)}
              </Text>
            </Touchable>
          );
        })
      )}
    </Panel>
  );
}

function Donut({ slices, total, size = 132 }) {
  const { colors } = useTheme();
  const R = 50;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <View style={{ width: size, height: size }} accessibilityLabel="Distribuição dos gastos por categoria">
      <Svg width={size} height={size} viewBox="0 0 120 120">
        {slices.map((s) => {
          const len = (s.value / (total || 1)) * C;
          const gap = slices.length > 1 ? 1.2 : 0; // fio entre as fatias
          const el = (
            <Circle
              key={s.name}
              cx="60"
              cy="60"
              r={R}
              fill="none"
              stroke={s.color}
              strokeWidth={20}
              strokeDasharray={`${Math.max(0, len - gap)} ${C}`}
              strokeDashoffset={-offset}
              rotation={-90}
              origin="60, 60"
            />
          );
          offset += len;
          return el;
        })}
      </Svg>
      <View className="absolute inset-0 items-center justify-center px-6">
        <Text className="font-display text-[13px] text-heading text-center" style={NUM} numberOfLines={1} adjustsFontSizeToFit>
          {fmt(total)}
        </Text>
        <Text className="font-brand text-[11px]" style={{ color: colors.muted }}>
          em gastos
        </Text>
      </View>
    </View>
  );
}

function SpendingCard({ expenses, onGo }) {
  const total = useMemo(() => totalOf(expenses), [expenses]);
  const byCat = useMemo(() => buildByCat(expenses), [expenses]);
  const slices = useMemo(() => buildDonut(byCat, total), [byCat, total]);
  return (
    <Panel>
      <SectionTitle action={<LinkAction label="Ver todas" onPress={() => onGo("gastos")} />}>Para onde vai o dinheiro</SectionTitle>
      {slices.length === 0 ? (
        <EmptyState icon={PieChart} title="Sem gastos ainda" text="Os gastos do mês aparecem aqui por categoria." />
      ) : (
        <View className="flex-row items-center gap-4">
          <Donut slices={slices} total={total} />
          <View className="flex-1 min-w-0 gap-3">
            {slices.map((s) => (
              <View key={s.name} className="flex-row items-center gap-2">
                <View className="h-3 w-3 rounded-full" style={{ backgroundColor: s.color }} />
                <Text className="font-brand text-[13px] text-ink flex-1" numberOfLines={1}>
                  {s.name}
                </Text>
                <Text className="font-brand-medium text-[13px] text-ink" style={NUM}>
                  {s.pct}%
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {/* Todas as categorias com o VALOR em R$, % e barra, como na 1.2.0. A rosca
          acima agrupa a partir da 4a em "Outros"; aqui nada fica escondido. */}
      {byCat.length > 0 ? (
        <View className="gap-3 mt-4 pt-4 border-t border-line">
          {byCat.map((c) => {
            const pct = total > 0 ? Math.round((c.value / total) * 100) : 0;
            const Icon = iconFor(c.icon);
            return (
              <View key={c.name} className="gap-1.5">
                <View className="flex-row items-center gap-2.5">
                  <View className="h-7 w-7 rounded-[8px] items-center justify-center" style={{ backgroundColor: c.color + "1F" }}>
                    <Icon size={15} color={c.color} />
                  </View>
                  <Text className="font-brand text-[13px] text-ink flex-1" numberOfLines={1}>
                    {c.name}
                  </Text>
                  <Text className="font-brand-semibold text-[13px] text-ink" style={NUM}>
                    {fmt(c.value)}
                  </Text>
                  <Text className="font-brand text-[12px] text-muted w-9 text-right" style={NUM}>
                    {pct}%
                  </Text>
                </View>
                <View className="ml-9">
                  <Meter value={c.value} max={total} color={c.color} height={6} />
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </Panel>
  );
}

function RecentCard({ expenses, incomes, onEditItem, onGo }) {
  const { colors } = useTheme();
  /* 8, como na 1.2.0 (o redesenho tinha reduzido para 5). */
  const items = useMemo(() => buildRecentItems(expenses, incomes, 8), [expenses, incomes]);
  return (
    <Panel>
      <SectionTitle action={<LinkAction label="Ver lançamentos" onPress={() => onGo("gastos")} />}>Adicionados recentemente</SectionTitle>
      {items.length === 0 ? (
        <EmptyState icon={History} title="Nada adicionado ainda" text="Os últimos gastos e ganhos do mês aparecem aqui." />
      ) : (
        items.map((it, idx) => {
          const income = it.kind === "income";
          const meta = income ? null : catMeta(it.item.category);
          const Icon = income ? Landmark : iconFor(meta.icon);
          const sub = income ? walletNames(it.item, "income").join(" · ") || "Ganho" : it.item.category;
          return (
            /* Toca para editar, como a web. `it.kind` ja e "expense"/"income",
               que e o `mode` esperado pelo EntryModal. */
            <Touchable
              key={`${it.kind}-${it.item.id}`}
              variant="row"
              onPress={() => onEditItem(it.kind, it.item)}
              className={"flex-row items-center gap-3 py-2.5 " + (idx > 0 ? "border-t border-line" : "")}
            >
              <IconBubble icon={Icon} tone="green" color={income ? undefined : meta.color} />
              <View className="flex-1 min-w-0">
                <Text className="font-display text-[15px] text-heading" numberOfLines={1}>
                  {it.label}
                </Text>
                <Text className="font-brand text-[12px] text-muted" numberOfLines={1}>
                  {formatRelativeTime(it.item.createdAt)} · {sub}
                </Text>
              </View>
              <Text className="font-brand-semibold text-[13px]" style={{ color: income ? colors.positive : colors.coral, ...NUM }}>
                {income ? "+ " : "− "}
                {fmt(it.item.value)}
              </Text>
            </Touchable>
          );
        })
      )}
    </Panel>
  );
}

/* Boas-vindas de conta nova: dois passos para o app deixar de estar vazio. Some
   sozinho no primeiro lancamento. */
function WelcomeCard({ onNewIncome, onNewExpense }) {
  const steps = [
    { icon: Wallet, title: "Comece pelos seus ganhos", text: "Salário, renda extra e vale-alimentação: é deles que sai a sobra do mês.", action: "Novo ganho", onPress: onNewIncome },
    { icon: ReceiptText, title: "Depois, registre os gastos", text: "Com categoria e vencimento, eles aparecem em Próximos 7 dias.", action: "Novo gasto", onPress: onNewExpense },
  ];
  return (
    <Panel className="gap-3">
      <View className="flex-row items-center gap-3">
        <IconBubble icon={Sparkles} tone="gold" />
        <Text className="font-display text-[19px] text-heading flex-1">Boas-vindas ao Meu financeiro</Text>
      </View>
      <Text className="font-brand text-[13px] text-muted leading-5">Sua conta está pronta e só você vê estes dados.</Text>
      {steps.map((s, i) => (
        <View key={s.title} className="rounded-[14px] border border-line bg-surface-2 p-3.5 gap-2">
          <View className="flex-row items-center gap-2.5">
            <IconBubble icon={s.icon} size="sm" />
            <Text className="font-display text-[16px] text-heading flex-1">{s.title}</Text>
          </View>
          <Text className="font-brand text-[12px] text-muted leading-[17px]">{s.text}</Text>
          <Button label={s.action} size="sm" variant={i === 0 ? "primary" : "secondary"} onPress={s.onPress} className="self-start" />
        </View>
      ))}
    </Panel>
  );
}

/* Atalho para nota fiscal e preços: antes só existiam em Mais › Mercado,
   e quem procurava na tela inicial não achava. */
function MarketShortcutCard({ onOpenReceipts, onOpenPrices, onOpenPantry, onGo }) {
  return (
    <Panel>
      <SectionTitle action={<LinkAction label="Ver listas" onPress={() => onGo("mercado")} />}>Mercado</SectionTitle>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button label="Notas fiscais" icon={ReceiptText} variant="secondary" size="sm" full onPress={onOpenReceipts} />
        </View>
        <View className="flex-1">
          <Button label="Preços" icon={Tags} variant="secondary" size="sm" full onPress={onOpenPrices} />
        </View>
        <View className="flex-1">
          <Button label="Despensa" icon={Archive} variant="secondary" size="sm" full onPress={onOpenPantry} />
        </View>
      </View>
    </Panel>
  );
}

export default function OverviewTab({ expenses, incomes, wallet, onWalletChange, wallets, onEditItem, onGo, welcome, onNewIncome, onNewExpense, month, receiptsVersion, onOpenReceipts, onOpenPrices, onOpenPantry }) {
  const w = pickWallet(wallets, wallet);
  const sobra = w.recebido - w.gasto;
  return (
    <View className="gap-3.5">
      <PageHeader title="Visão geral" subtitle={sobra >= 0 ? "Seu mês em equilíbrio" : "Atenção aos gastos deste mês"} />
      {welcome ? <WelcomeCard onNewIncome={onNewIncome} onNewExpense={onNewExpense} /> : null}
      <SobraCard wallet={wallet} onWalletChange={onWalletChange} wallets={wallets} />
      <UpcomingCard expenses={expenses} incomes={incomes} onGo={onGo} onEditItem={onEditItem} />
      <SpendingCard expenses={expenses} onGo={onGo} />
      <MarketShortcutCard onOpenReceipts={onOpenReceipts} onOpenPrices={onOpenPrices} onOpenPantry={onOpenPantry} onGo={onGo} />
      <RaioXCard month={month} totalGastos={totalOf(expenses)} version={receiptsVersion} onOpenReceipts={onOpenReceipts} />
      <RecentCard expenses={expenses} incomes={incomes} onEditItem={onEditItem} onGo={onGo} />
    </View>
  );
}

