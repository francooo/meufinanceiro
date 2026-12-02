/* Espelha CATS/SERASA_CATS/PAYMENT_METHOD_META de meu-caixa.jsx, mas com `icon`
   como STRING. Na web esses objetos embutem componentes do lucide-react; manter
   dado puro aqui e o que permite diffar os dois lados e, mais tarde, compartilhar. */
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
];

export const FALLBACK = { color: "#64748B", icon: "Tag" };
export const catMeta = (n) => CATS.find((c) => c.name === n) || { name: n, ...FALLBACK };

/* Lista completa: as fixas primeiro, as criadas pelo usuario depois. Gemeo de
   allPaymentMethods — o mesmo idioma estava copiado em meia duzia de lugares. */
export const allCategories = (extra = []) => [
  ...CATS.map((c) => c.name),
  ...extra.filter((c) => !CATS.some((k) => k.name === c)),
];

export const CARTOES_CATEGORY = "Cartões / Financeiro";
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

export const serasaCatMeta = (n) =>
  SERASA_CATS.find((c) => c.name === n) || { name: n, ...FALLBACK };
