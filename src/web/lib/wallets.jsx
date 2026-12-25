/* Carteiras da Sobra (cadastro por conta). Espelho de mobile/src/core/wallets.js
   — mudou aqui, muda lá; as regras de gravação estão em server/wallets-core.js.
   Só este arquivo da web traduz os ícones das carteiras: o mapa de categorias
   (catalog.jsx) deriva dele a lista de ícones que o servidor aceita para
   categoria, e misturar os dois deixaria escolher um ícone que ele recusa. */
import {
  Wallet, Briefcase, Utensils, PiggyBank, Landmark, Banknote, CreditCard,
  HandCoins, Laptop, Home, Heart, Gift, Baby, Car, GraduationCap, Coins,
} from "lucide-react";

const WALLET_ICON_MAP = {
  Wallet, Briefcase, Utensils, PiggyBank, Landmark, Banknote, CreditCard,
  HandCoins, Laptop, Home, Heart, Gift, Baby, Car, GraduationCap, Coins,
};
export const walletIconFor = (name) => WALLET_ICON_MAP[name] || Wallet;

export const CLT_WALLET_ID = "default-cltpj";
export const VA_WALLET_ID = "default-va";

export const WALLET_ICONS = [
  "Wallet", "Briefcase", "Utensils", "PiggyBank", "Landmark", "Banknote", "CreditCard",
  "HandCoins", "Laptop", "Home", "Heart", "Gift", "Baby", "Car", "GraduationCap", "Coins",
];
export const WALLET_COLORS = [
  "#2E7D6B", "#3B6EA5", "#E8873C", "#7A5AF8", "#2F9E44", "#C65D7B", "#1098AD",
  "#B5892E", "#D6493B", "#64748B",
];
export const WALLET_FALLBACK = { color: "#64748B", icon: "Wallet" };

export const DEFAULT_WALLETS = [
  { id: CLT_WALLET_ID, name: "CLT/PJ", color: "#2E7D6B", icon: "Briefcase", archived: false },
  { id: VA_WALLET_ID, name: "Vale-alimentação", color: "#E8873C", icon: "Utensils", archived: false },
];

/* Cadastro vindo da API; até chegar, valem as padrão. */
let registry = DEFAULT_WALLETS;
export function setWalletRegistry(list) {
  registry = Array.isArray(list) && list.length ? list : DEFAULT_WALLETS;
}
export const allWallets = () => registry;
export const activeWallets = () => registry.filter((w) => !w.archived);

export function walletMeta(id) {
  return registry.find((w) => w.id === id) || { id, name: "Carteira removida", ...WALLET_FALLBACK, archived: true };
}

const LEGACY = {
  expense: { clt: "paidWithCltPj", va: "paidWithVoucher" },
  income: { clt: "cltPjIncome", va: "voucherIncome" },
};

/* As carteiras de um lançamento. */
export function walletIdsOf(item, kind) {
  if (Array.isArray(item?.walletIds)) return item.walletIds;
  const f = LEGACY[kind];
  return [item?.[f.clt] && CLT_WALLET_ID, item?.[f.va] && VA_WALLET_ID].filter(Boolean);
}

/* Campos a gravar: a lista e as booleanas antigas espelhadas (o resto da tela
   e o servidor antigo ainda as leem). */
export function walletFields(ids, kind) {
  const f = LEGACY[kind];
  return { walletIds: ids, [f.clt]: ids.includes(CLT_WALLET_ID), [f.va]: ids.includes(VA_WALLET_ID) };
}

/* Nomes das carteiras de um lançamento, na ordem do cadastro. */
export function walletNames(item, kind) {
  const ids = walletIdsOf(item, kind);
  const order = new Map(registry.map((w, i) => [w.id, i]));
  return [...ids].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99)).map((id) => walletMeta(id).name);
}

/* Opções do seletor: as ativas e, se o lançamento já está numa arquivada,
   ela também (para poder desmarcar). */
export function walletOptions(currentIds = []) {
  const active = activeWallets();
  const extra = currentIds.filter((id) => !active.some((w) => w.id === id)).map(walletMeta);
  return [...active, ...extra];
}

const sum = (list) => list.reduce((s, x) => s + (Number(x.value) || 0), 0);

/* Recebido e gasto de cada carteira ativa no mês, na ordem do cadastro. */
export function walletTotals(incomes, expenses) {
  return activeWallets().map((w) => ({
    id: w.id,
    name: w.name,
    color: w.color,
    icon: w.icon,
    recebido: sum((incomes || []).filter((i) => walletIdsOf(i, "income").includes(w.id))),
    gasto: sum((expenses || []).filter((e) => walletIdsOf(e, "expense").includes(w.id))),
  }));
}

/* A preferência "carteira da Sobra" guardava "cltPj" ou "va". */
export function walletPrefId(pref) {
  if (pref === "cltPj") return CLT_WALLET_ID;
  if (pref === "va") return VA_WALLET_ID;
  return pref || CLT_WALLET_ID;
}
