/* Cadastro de categorias: a parte PURA (sem banco), testada sem Postgres.
 *
 * Cada conta tem o seu cadastro, com dois escopos: "expense" (gastos) e
 * "debt" (dívidas do Serasa). As padrão entram com id fixo, para que a regra
 * especial do cartão (agrupar por forma de pagamento) siga a categoria mesmo
 * depois de renomeada: ela é reconhecida pelo id, não pelo nome.
 *
 * Os gastos continuam guardando o NOME da categoria (texto). Renomear no
 * cadastro leva o nome novo para os gastos daquela conta (server/db.js).
 */

export const CATEGORY_SCOPES = ["expense", "debt"];
export const CARDS_CATEGORY_ID = "default-cartoes";

/* Ícones que a pessoa pode escolher. São nomes do lucide, iguais na web
   (lucide-react) e no celular (lucide-react-native); cada lado só traduz. */
export const CATEGORY_ICONS = [
  "Tag", "Home", "GraduationCap", "HeartPulse", "Lightbulb", "Smartphone", "Landmark",
  "Car", "CreditCard", "Repeat", "Gamepad2", "HandCoins", "FileText", "AlertTriangle",
  "ShoppingCart", "Utensils", "Coffee", "PawPrint", "Baby", "Plane", "Gift", "Dumbbell",
  "Shirt", "Briefcase", "Fuel", "Wifi", "BookOpen", "Music", "Heart", "PiggyBank",
  "Wrench", "Pill",
];

export const CATEGORY_COLORS = [
  "#2E7D6B", "#3B6EA5", "#C65D7B", "#E8873C", "#1098AD", "#7A5AF8", "#2F9E44",
  "#D6493B", "#B5892E", "#E64980", "#64748B", "#0B7285",
];

export const CATEGORY_FALLBACK = { color: "#64748B", icon: "Tag" };

/* Espelho de src/web/lib/catalog.jsx e mobile/src/core/catalog.js (CATS e
   SERASA_CATS): é o que a conta recebe no primeiro acesso ao cadastro. */
export const DEFAULT_CATEGORIES = [
  { id: "default-moradia", scope: "expense", name: "Moradia", color: "#2E7D6B", icon: "Home" },
  { id: "default-educacao", scope: "expense", name: "Educação", color: "#3B6EA5", icon: "GraduationCap" },
  { id: "default-saude", scope: "expense", name: "Saúde", color: "#C65D7B", icon: "HeartPulse" },
  { id: "default-casa", scope: "expense", name: "Casa / Utilidades", color: "#E8873C", icon: "Lightbulb" },
  { id: "default-telefonia", scope: "expense", name: "Telefonia", color: "#1098AD", icon: "Smartphone" },
  { id: "default-impostos", scope: "expense", name: "Impostos", color: "#7A5AF8", icon: "Landmark" },
  { id: "default-transporte", scope: "expense", name: "Transporte", color: "#2F9E44", icon: "Car" },
  { id: CARDS_CATEGORY_ID, scope: "expense", name: "Cartões / Financeiro", color: "#D6493B", icon: "CreditCard" },
  { id: "default-assinaturas", scope: "expense", name: "Assinaturas / Serviços", color: "#B5892E", icon: "Repeat" },
  { id: "default-lazer", scope: "expense", name: "Lazer / Hobbies", color: "#E64980", icon: "Gamepad2" },
  { id: "default-alimentacao", scope: "expense", name: "Alimentação", color: "#0B7285", icon: "ShoppingCart" },
  { id: "default-debt-cartao", scope: "debt", name: "Cartão de crédito", color: "#D6493B", icon: "CreditCard" },
  { id: "default-debt-emprestimo", scope: "debt", name: "Empréstimo", color: "#7A5AF8", icon: "HandCoins" },
  { id: "default-debt-financiamento", scope: "debt", name: "Financiamento", color: "#1098AD", icon: "FileText" },
  { id: "default-debt-atrasada", scope: "debt", name: "Conta atrasada", color: "#E8873C", icon: "AlertTriangle" },
  { id: "default-debt-outros", scope: "debt", name: "Outros", color: "#64748B", icon: "Tag" },
];

/* Categoria sugerida para o gasto da nota fiscal e do "Finalizar compra",
   pelo id (vale mesmo renomeada). A primeira ativa da lista ganha: Mercado vai
   para Alimentação e, se ela estiver arquivada, para Casa / Utilidades. */
export const CHECKOUT_CATEGORY_IDS = { mercado: ["default-alimentacao", "default-casa"], farmacia: ["default-saude"] };

export const roleOf = (id) => (id === CARDS_CATEGORY_ID ? "cards" : null);

export const validCategoryName = (v) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= 60;
export const validColor = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
export const validIcon = (v) => typeof v === "string" && CATEGORY_ICONS.includes(v);

/* Os nomes ativos de um escopo, na ordem do cadastro: o que os seletores e a
   assistente oferecem. */
export const activeNames = (registry, scope = "expense") =>
  registry.filter((c) => c.scope === scope && !c.archived).map((c) => c.name);
