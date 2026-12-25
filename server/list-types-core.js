/* Tipos de lista: a parte PURA (sem banco), testada sem Postgres.
 *
 * Mercado e Farmácia são os tipos embutidos (LIST_KINDS, shopping-core.js):
 * têm lista padrão, nota fiscal, Raio-X e despensa. Além deles, cada conta
 * cadastra os seus ("Pet shop", "Construção", "Papelaria"), e cada um vira uma
 * aba com listas, Modo Mercado, finalizar compra e casa compartilhada.
 *
 * Uma lista guarda o tipo em `shopping_lists.kind`: "mercado", "farmacia" ou o
 * id do tipo cadastrado. Renomear o tipo não mexe em lista nenhuma.
 */
import { LIST_KINDS } from "./shopping-core.js";

/* Nomes do lucide, iguais na web e no celular (cada lado só traduz o nome). */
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

/* Lista de casa cujo tipo sumiu (quem criou apagou a conta): continua
   aparecendo, numa aba com este nome. */
export const ORPHAN_TYPE_NAME = "Outras listas";

/* Os nomes dos embutidos não podem ser repetidos: duas abas "Mercado". */
const RESERVED = new Set(["mercado", "farmácia", "farmacia"]);

export const isBuiltinKind = (k) => LIST_KINDS.includes(k);

export const validListTypeName = (v) =>
  typeof v === "string" && v.trim().length > 0 && v.trim().length <= 40;
export const reservedListTypeName = (v) => RESERVED.has(String(v || "").trim().toLowerCase());
export const validListTypeColor = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
export const validListTypeIcon = (v) => typeof v === "string" && LIST_TYPE_ICONS.includes(v);
/* O id do tipo vira o `kind` da lista: não pode ser um embutido nem parecer o
   id de uma lista padrão. */
export const validListTypeId = (v) =>
  typeof v === "string" && v.length > 0 && v.length <= 100 && !isBuiltinKind(v) && !v.startsWith("default-");
