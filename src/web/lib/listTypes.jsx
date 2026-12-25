/* Tipos de lista no site. Espelho de mobile/src/core/listTypes.js — mudou
   aqui, muda lá; a regra está em server/list-types-core.js. Só este arquivo
   traduz os ícones dos tipos: o mapa de categorias (catalog.jsx) deriva dele a
   lista de ícones que o servidor aceita para categoria, e misturar os dois
   deixaria escolher um ícone que ele recusa. */
import {
  ShoppingCart, Store, PawPrint, Hammer, Wrench, BookOpen, Shirt, Baby, Gift, Sparkles, Leaf,
  Dumbbell, Car, Home, Laptop, Package, Utensils, Heart, PartyPopper, Pill,
} from "lucide-react";

const LIST_TYPE_ICON_MAP = {
  ShoppingCart, Store, PawPrint, Hammer, Wrench, BookOpen, Shirt, Baby, Gift, Sparkles, Leaf,
  Dumbbell, Car, Home, Laptop, Package, Utensils, Heart, PartyPopper, Pill,
};
export const listTypeIconFor = (name) => LIST_TYPE_ICON_MAP[name] || Package;

export const BUILTIN_KINDS = ["mercado", "farmacia"];
export const isBuiltinKind = (k) => BUILTIN_KINDS.includes(k);

/* Espelho de server/list-types-core.js. */
export const LIST_TYPE_ICONS = [
  "ShoppingCart", "Store", "PawPrint", "Hammer", "Wrench", "BookOpen", "Shirt", "Baby", "Gift",
  "Sparkles", "Leaf", "Dumbbell", "Car", "Home", "Laptop", "Package", "Utensils", "Heart",
  "PartyPopper", "Pill",
];
export const LIST_TYPE_COLORS = [
  "#2E7D6B", "#3B6EA5", "#E8873C", "#7A5AF8", "#2F9E44", "#C65D7B", "#1098AD",
  "#B5892E", "#D6493B", "#64748B",
];
export const LIST_TYPE_FALLBACK = { color: "#64748B", icon: "Package" };
const RESERVED = new Set(["mercado", "farmácia", "farmacia"]);
export const reservedListTypeName = (v) => RESERVED.has(String(v || "").trim().toLowerCase());

const BUILTIN_META = {
  mercado: { id: "mercado", name: "Mercado", subtitle: "Suas listas de compras", icon: "ShoppingCart", builtin: true },
  farmacia: { id: "farmacia", name: "Farmácia", subtitle: "Remédios e itens de cuidado", icon: "Pill", builtin: true },
};

/* Cadastro vindo de GET /api/shopping/lists (`types`). Fica no módulo, como o
   das carteiras, para a sugestão de categoria do "Finalizar compra" achar o
   tipo sem passar por cinco componentes. */
let registry = [];
export const setListTypeRegistry = (types) => {
  registry = Array.isArray(types) ? types : [];
};
export const allListTypes = () => registry;

export const TAB_PREFIX = "lista:";
export const tabOfKind = (kind) => (isBuiltinKind(kind) ? kind : TAB_PREFIX + kind);
export const isListTab = (tab) => isBuiltinKind(tab) || String(tab || "").startsWith(TAB_PREFIX);
export const kindOfTab = (tab) => (isBuiltinKind(tab) ? tab : String(tab || "").slice(TAB_PREFIX.length));

/* Nome, ícone e cor de um tipo (embutido ou cadastrado). Tipo que não está no
   cadastro (removido) ainda mostra as listas, com nome genérico. */
export function kindMeta(kind, types = registry) {
  if (BUILTIN_META[kind]) return BUILTIN_META[kind];
  const t = (types || []).find((x) => x.id === kind);
  return {
    id: kind,
    name: t?.name || "Outras listas",
    subtitle: t && !t.mine ? "Listas compartilhadas da casa" : "Suas listas",
    icon: t?.icon || LIST_TYPE_FALLBACK.icon,
    color: t?.color || LIST_TYPE_FALLBACK.color,
    categoryId: t?.categoryId || null,
    archived: !!t?.archived,
    mine: t ? t.mine !== false : false,
    builtin: false,
  };
}

/* As abas dos tipos cadastrados: os ativos da pessoa e os de outro morador
   que têm lista visível. Arquivar tira a aba; as listas ficam guardadas e
   voltam ao reativar. */
export function customTabs(types = registry, lists = []) {
  const used = new Set((lists || []).filter((l) => !l.archivedAt).map((l) => l.kind));
  return (types || []).filter((t) => (t.mine === false ? used.has(t.id) : !t.archived));
}
