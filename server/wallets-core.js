/* Cadastro de carteiras: a parte PURA (sem banco), testada sem Postgres.
 *
 * Carteira é de onde sai (gasto) ou para onde entra (ganho) o dinheiro que a
 * Sobra acompanha: "CLT/PJ", "Vale-alimentação", "Freela", "Conta conjunta".
 * Cada conta tem o seu cadastro. As duas que existiam fixas viram as padrão,
 * com id fixo, e continuam espelhadas nas colunas booleanas antigas
 * (paid_with_clt_pj / paid_with_voucher no gasto, clt_pj_income /
 * voucher_income no ganho). Assim o histórico não muda e o app antigo, que só
 * conhece as booleanas, segue lendo e gravando sem apagar as carteiras novas.
 *
 * Um lançamento pode estar em mais de uma carteira (era assim com VA e CLT/PJ):
 * `walletIds` é uma lista.
 */

export const CLT_WALLET_ID = "default-cltpj";
export const VA_WALLET_ID = "default-va";

/* Ícones e cores que a pessoa escolhe: nomes do lucide, iguais na web e no
   celular (cada lado só traduz o nome para o componente). */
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
  { id: CLT_WALLET_ID, name: "CLT/PJ", color: "#2E7D6B", icon: "Briefcase" },
  { id: VA_WALLET_ID, name: "Vale-alimentação", color: "#E8873C", icon: "Utensils" },
];

export const MAX_WALLETS_PER_ITEM = 10;
const MAX_ID = 100;

export const validWalletName = (v) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= 40;
export const validWalletColor = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
export const validWalletIcon = (v) => typeof v === "string" && WALLET_ICONS.includes(v);

/* Lista de ids vinda do cliente: só textos curtos, sem repetir, no máximo 10.
   null = o cliente não mandou o campo (app antigo). */
export function normalizeWalletIds(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const v of raw) {
    if (typeof v !== "string" || !v || v.length > MAX_ID || out.includes(v)) continue;
    out.push(v);
    if (out.length >= MAX_WALLETS_PER_ITEM) break;
  }
  return out;
}

/* Campos booleanos antigos de cada tipo de lançamento. */
const LEGACY = {
  expense: { clt: "paidWithCltPj", va: "paidWithVoucher" },
  income: { clt: "cltPjIncome", va: "voucherIncome" },
};

/* As carteiras de um lançamento a gravar.
   - Com `walletIds` (cliente novo): é a verdade.
   - Sem (app antigo): as padrão saem das booleanas e as carteiras criadas pela
     pessoa que a linha já tinha (`previous`) ficam — o app antigo regrava o mês
     inteiro sem conhecer o campo, e sem isto as apagaria. */
export function resolveWalletIds(item, kind, previous = null) {
  const given = normalizeWalletIds(item?.walletIds);
  if (given) return given;
  const f = LEGACY[kind];
  const ids = [];
  if (item?.[f.clt]) ids.push(CLT_WALLET_ID);
  if (item?.[f.va]) ids.push(VA_WALLET_ID);
  for (const id of previous || []) {
    if (id !== CLT_WALLET_ID && id !== VA_WALLET_ID && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, MAX_WALLETS_PER_ITEM);
}

/* As booleanas antigas, espelho das padrão na lista. */
export function legacyFlags(ids, kind) {
  const f = LEGACY[kind];
  return { [f.clt]: ids.includes(CLT_WALLET_ID), [f.va]: ids.includes(VA_WALLET_ID) };
}

/* SQL que lê `walletIds` de uma linha: a coluna nova, ou (linha antiga, ainda
   NULL) as padrão derivadas das booleanas. */
export const WALLET_IDS_SQL = {
  expense: `COALESCE(wallet_ids, array_remove(ARRAY[CASE WHEN paid_with_clt_pj THEN '${CLT_WALLET_ID}' END, CASE WHEN paid_with_voucher THEN '${VA_WALLET_ID}' END], NULL)) AS "walletIds"`,
  income: `COALESCE(wallet_ids, array_remove(ARRAY[CASE WHEN clt_pj_income THEN '${CLT_WALLET_ID}' END, CASE WHEN voucher_income THEN '${VA_WALLET_ID}' END], NULL)) AS "walletIds"`,
};
