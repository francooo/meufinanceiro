/* Espelha CATS/SERASA_CATS/PAYMENT_METHOD_META de meu-caixa.jsx, mas com `icon`
   como STRING. Na web esses objetos embutem componentes do lucide-react; manter
   dado puro aqui e o que permite diffar os dois lados e, mais tarde, compartilhar. */
import { allListTypes } from "./listTypes.js";
export const CATS = [
  { name: "Moradia", color: "#2E7D6B", icon: "Home" },
  { name: "Educação", color: "#3B6EA5", icon: "GraduationCap" },
  { name: "Saúde", color: "#C65D7B", icon: "HeartPulse" },
  { name: "Casa / Utilidades", color: "#E8873C", icon: "Lightbulb" },
  { name: "Telefonia", color: "#1098AD", icon: "Smartphone" },
  { name: "Impostos", color: "#7A5AF8", icon: "Landmark" },
  { name: "Transporte", color: "#2F9E44", icon: "Car" },
  { name: "Cartões / Financeiro", color: "#D6493B", icon: "CreditCard" },
  { name: "Assinaturas / Serviços", color: "#B5892E", icon: "Repeat" },
  { name: "Lazer / Hobbies", color: "#E64980", icon: "Gamepad2" },
  { name: "Alimentação", color: "#0B7285", icon: "ShoppingCart" },
];

export const FALLBACK = { color: "#64748B", icon: "Tag" };
export const CARTOES_CATEGORY = "Cartões / Financeiro";

/* ---------- cadastro de categorias da conta (GET /api/categories) ----------
   Fica num modulo, e nao em props, porque cor e icone sao lidos em toda parte
   (graficos, listas, assistente). Quem carrega chama setCategoryRegistry e
   depois atualiza um estado, para a tela redesenhar. Enquanto o cadastro nao
   chega (primeiro boot sem rede), valem as fixas acima. Espelho de
   src/web/lib/catalog.jsx. */
let REGISTRY = null;
export const setCategoryRegistry = (r) => {
  REGISTRY = Array.isArray(r) && r.length > 0 ? r : null;
};
const fixedOf = (scope) => (scope === "debt" ? SERASA_CATS : CATS);
const registryOf = (scope) => (REGISTRY ? REGISTRY.filter((c) => c.scope === scope) : null);
const metaIn = (scope, n) => {
  const r = registryOf(scope)?.find((c) => c.name === n);
  if (r) return { name: r.name, color: r.color, icon: r.icon };
  return fixedOf(scope).find((c) => c.name === n) || { name: n, ...FALLBACK };
};
export const catMeta = (n) => metaIn("expense", n);
export const serasaCatMeta = (n) => metaIn("debt", n);

/* Todos os nomes que o cadastro conhece (arquivadas inclusive): o que nao
   estiver aqui e nome solto, usado num gasto e ainda nao importado. */
export const knownCategoryNames = (scope = "expense") =>
  new Set((registryOf(scope) || fixedOf(scope)).map((c) => c.name));

/* O que o seletor oferece: as ativas, na ordem do cadastro; depois os nomes
   soltos de `extra`; e o valor atual do item em edicao, mesmo arquivado (senao
   ele sumiria do campo). */
export const categoryOptions = (scope = "expense", extra = [], current = "") => {
  const reg = registryOf(scope);
  const base = reg ? reg.filter((c) => !c.archived).map(({ name, color, icon }) => ({ name, color, icon })) : fixedOf(scope);
  const known = knownCategoryNames(scope);
  const names = new Set(base.map((c) => c.name));
  const out = [...base];
  for (const n of [...extra, current]) {
    if (!n || names.has(n) || (known.has(n) && n !== current)) continue;
    names.add(n);
    out.push({ ...metaIn(scope, n), name: n });
  }
  return out;
};

/* Lista de nomes: ativas primeiro, as soltas depois. Gemeo de allPaymentMethods. */
export const allCategories = (extra = []) => categoryOptions("expense", extra).map((c) => c.name);

/* A categoria dos cartoes (gastos agrupados por forma de pagamento) e
   reconhecida pelo papel no cadastro: continua valendo depois de renomeada. */
export const isCardsCategory = (n) => {
  const r = REGISTRY?.find((c) => c.role === "cards");
  return n === (r ? r.name : CARTOES_CATEGORY);
};

/* Categoria sugerida para o gasto do "Finalizar compra" e da nota fiscal.
   Espelho de server/categories-core.js (CHECKOUT_CATEGORY_IDS): a padrao e
   seguida pelo id (continua valendo se a pessoa a renomeou). Mercado vai para
   Alimentacao; arquivada, para Casa / Utilidades; sem nenhuma, a primeira
   ativa. A pessoa pode trocar na folha. */
const CHECKOUT_DEFAULT_IDS = { mercado: ["default-alimentacao", "default-casa"], farmacia: ["default-saude"] };
const CHECKOUT_FIXED = { mercado: "Alimentação", farmacia: "Saúde" };
export const checkoutCategoryFor = (kind) => {
  /* Tipo cadastrado: a categoria que a pessoa escolheu para ele, se ativa. */
  if (!CHECKOUT_FIXED[kind]) {
    const t = allListTypes().find((x) => x.id === kind);
    const c = t?.categoryId && REGISTRY?.find((r) => r.id === t.categoryId && !r.archived);
    if (c) return c.name;
  }
  const k = CHECKOUT_FIXED[kind] ? kind : "mercado";
  if (!REGISTRY) return CHECKOUT_FIXED[k];
  for (const id of CHECKOUT_DEFAULT_IDS[k]) {
    const r = REGISTRY.find((c) => c.id === id && !c.archived);
    if (r) return r.name;
  }
  return categoryOptions("expense")[0]?.name || CHECKOUT_FIXED[k];
};

/* Cores e icones oferecidos no cadastro. Espelho de server/categories-core.js. */
export const CATEGORY_COLORS = [
  "#2E7D6B", "#3B6EA5", "#C65D7B", "#E8873C", "#1098AD", "#7A5AF8", "#2F9E44",
  "#D6493B", "#B5892E", "#E64980", "#64748B", "#0B7285",
];
export const CATEGORY_ICONS = [
  "Tag", "Home", "GraduationCap", "HeartPulse", "Lightbulb", "Smartphone", "Landmark",
  "Car", "CreditCard", "Repeat", "Gamepad2", "HandCoins", "FileText", "AlertTriangle",
  "ShoppingCart", "Utensils", "Coffee", "PawPrint", "Baby", "Plane", "Gift", "Dumbbell",
  "Shirt", "Briefcase", "Fuel", "Wifi", "BookOpen", "Music", "Heart", "PiggyBank",
  "Wrench", "Pill",
];
/* Só o Pix vem pronto. Cartões e contas são do cadastro de cada conta
   (GET /api/payment-methods, que já devolve os nomes em `methods`). */
export const PAYMENT_METHODS = ["Pix"];
export const PAYMENT_METHOD_FALLBACK = "Sem forma de pagamento";

export const allPaymentMethods = (extra = []) => [
  ...PAYMENT_METHODS,
  ...extra.filter((p) => !PAYMENT_METHODS.includes(p)),
];

/* "PAGO - Cartão X" marca uma fatura ja paga: serve so para o fechamento do
   cartao, nao para lancar gasto novo. Fica fora da selecao do gasto, a nao ser
   que seja a forma do proprio gasto em edicao (senao ela sumiria do campo). */
export const isPaidMarker = (name) => /^\s*pago\b/i.test(name || "");
export const expensePaymentMethods = (extra = [], current = "") =>
  allPaymentMethods(extra).filter((p) => !isPaidMarker(p) || p === current);

/* Icone pela MARCA que aparece no nome ("Cartão Nubank da Ana" usa o do Nubank),
   nao mais por nomes pessoais. Mesma regra de paymentMethodMeta na web
   (src/web/lib/catalog.jsx). `icon` e id: "pix" | "nubank" | "samsclub" sao
   desenhos proprios (ui/PaymentIcon.jsx); os outros vem do lucide. */
const PAYMENT_BRANDS = [
  [/\bpix\b/i, { icon: "pix", color: "#77B6A8" }],
  [/nubank/i, { icon: "nubank", color: "#820AD1" }],
  [/sam'?s/i, { icon: "samsclub", color: "#0067A0" }],
  [/renner/i, { icon: "Shirt", color: "#E4002B" }],
];
const PAYMENT_METHOD_FALLBACK_META = { icon: "CreditCard", color: "#64748B" };
export const paymentMethodMeta = (name) =>
  PAYMENT_BRANDS.find(([re]) => re.test(String(name || "")))?.[1] || PAYMENT_METHOD_FALLBACK_META;

/* Tipos do cadastro (server/db.js PAYMENT_KINDS), com os rotulos da web. */
export const PAYMENT_KIND_LABELS = {
  card: "Cartão de crédito",
  pix: "Pix",
  debit: "Débito / boleto",
  cash: "Dinheiro",
  other: "Outra",
};

export const SERASA_CATS = [
  { name: "Cartão de crédito", color: "#D6493B", icon: "CreditCard" },
  { name: "Empréstimo", color: "#7A5AF8", icon: "HandCoins" },
  { name: "Financiamento", color: "#1098AD", icon: "FileText" },
  { name: "Conta atrasada", color: "#E8873C", icon: "AlertTriangle" },
  { name: "Outros", color: "#64748B", icon: "Tag" },
];
