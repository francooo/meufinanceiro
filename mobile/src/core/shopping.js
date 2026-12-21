/* Listas de compras: contas de EXIBIÇÃO (total do carrinho, orçamento,
   comparador de embalagens). O valor que vira gasto no "Finalizar compra" é
   calculado no servidor (server/shopping-core.js); as contas de total aqui são
   um espelho dele, para o número na tela bater com o gasto lançado.
   Espelho em src/web/lib/shopping.js: mudou aqui, muda lá. */

export const UNITS = [
  { value: "un", label: "un" },
  { value: "kg", label: "kg" },
  { value: "g", label: "g" },
  { value: "l", label: "L" },
  { value: "ml", label: "ml" },
  { value: "pct", label: "pct" },
];
const UNIT_LABEL = Object.fromEntries(UNITS.map((u) => [u.value, u.label]));

export const defaultListId = (kind) => `default-${kind}`;
export const isDefaultList = (id) => String(id || "").startsWith("default-");

const num = (v) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const round2 = (n) => Math.round(n * 100) / 100;

/* Preço de uma unidade: a etiqueta vista no mercado, senão o valor estimado. */
export const unitPriceOf = (it) => {
  const shelf = num(it?.shelfPrice);
  if (shelf != null && shelf >= 0) return shelf;
  const est = num(it?.value);
  return est != null && est >= 0 ? est : 0;
};

/* Só "un" e "pct" multiplicam: em kg, g, L e ml a etiqueta da balança já é o
   total do item. */
export const multiplierOf = (it) => {
  const q = num(it?.qty);
  if (q == null || q <= 0) return 1;
  return !it?.unit || it.unit === "un" || it.unit === "pct" ? q : 1;
};

export const itemTotal = (it) => round2(unitPriceOf(it) * multiplierOf(it));

/* Pendentes da lista, divididos entre o carrinho e o que falta pegar.
   `missingEstimate` usa o valor anotado; item sem valor não entra na conta e é
   contado em `unpriced`. */
export function cartTotals(items) {
  let inCart = 0;
  let inCartCount = 0;
  let missingEstimate = 0;
  let missingCount = 0;
  let unpriced = 0;
  for (const it of items || []) {
    if (it.doneAt) continue;
    if (it.inCartAt) {
      inCart += itemTotal(it);
      inCartCount++;
    } else {
      missingCount++;
      const t = itemTotal(it);
      if (t > 0) missingEstimate += t;
      else unpriced++;
    }
  }
  return {
    inCart: round2(inCart),
    inCartCount,
    missingEstimate: round2(missingEstimate),
    missingCount,
    unpriced,
    projected: round2(inCart + missingEstimate),
  };
}

/* "ok" | "alerta" (90% ou mais) | "estourou" | null (sem orçamento). */
export function budgetState(total, budget) {
  const b = num(budget);
  if (b == null || b <= 0) return null;
  const t = num(total) || 0;
  if (t > b) return "estourou";
  if (t >= b * 0.9) return "alerta";
  return "ok";
}

/* Comparador de embalagens: preço por kg, L ou unidade. g vira kg e ml vira L,
   para "500 g a R$ 10" e "1 kg a R$ 18" serem comparáveis. */
export function unitPrice(price, sizeValue, sizeUnit) {
  const p = num(price);
  const s = num(sizeValue);
  if (p == null || p < 0 || s == null || s <= 0) return null;
  const base = { kg: ["kg", 1], g: ["kg", 1000], l: ["L", 1], ml: ["L", 1000], un: ["un", 1], pct: ["un", 1] }[sizeUnit];
  if (!base) return null;
  return { value: round2((p / s) * base[1]), per: base[0] };
}

const qtyNumber = (q) => String(Math.round(q * 1000) / 1000).replace(".", ",");

/* 2 → "2 un", 1.5 kg → "1,5 kg", sem quantidade → o texto antigo ou "". */
export function formatQty(qty, unit, fallback) {
  const q = num(qty);
  if (q == null || q <= 0) return fallback || "";
  return `${qtyNumber(q)} ${UNIT_LABEL[unit] || "un"}`;
}

export const formatSize = (sizeValue, sizeUnit) => {
  const s = num(sizeValue);
  return s == null || s <= 0 ? "" : `${qtyNumber(s)} ${UNIT_LABEL[sizeUnit] || ""}`.trim();
};

/* Listas visíveis no seletor: as do tipo, sem arquivadas, padrão primeiro. */
export function listsOfKind(lists, kind) {
  return (lists || [])
    .filter((l) => l.kind === kind && !l.archivedAt)
    .sort((a, b) => {
      if (isDefaultList(a.id) !== isDefaultList(b.id)) return isDefaultList(a.id) ? -1 : 1;
      if (a.order != null && b.order != null && a.order !== b.order) return a.order - b.order;
      return String(a.name).localeCompare(String(b.name));
    });
}
