/* Despensa com previsão (fase 6). Puro (sem banco).

   Não há controle de quantidade: o app aprende o RITMO de compra de cada
   produto. Compras com menos de 2 dias entre si contam como uma
   ida só; o ciclo é a mediana dos últimos intervalos. "Acaba em ~N dias" =
   última compra + ciclo − hoje.

   A pessoa corrige com duas marcas, que valem até a próxima compra:
   - "acabou": acaba hoje (vira sugestão para a lista);
   - "ainda tenho": empurra o fim para pelo menos alguns dias à frente.

   Fontes: itens das notas fiscais (nome legível) e itens comprados nas
   listas. Um item de lista ("leite") se junta ao produto da nota cujo nome
   contém todas as palavras dele ("leite integral 1 l"). */
import { normalizeProductName } from "./receipt-core.js";

export const MIN_GAP_DAYS = 2;
export const SOON_DAYS = 3;
export const HIDE_AFTER_DAYS = 120;
const RECENT_GAPS = 5;

const dayNum = (s) => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000);
const words = (key) => key.split(" ").filter((w) => w.length >= 3);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export const productKey = (name) => normalizeProductName(name);

/* Chave da nota que contém todas as palavras da chave da lista (a mais curta). */
function receiptKeyFor(listKey, receiptKeys) {
  const ws = words(listKey);
  if (!ws.length) return null;
  let best = null;
  for (const k of receiptKeys) {
    const padded = ` ${k} `;
    if (ws.every((w) => padded.includes(` ${w}`)) && (!best || k.length < best.length)) best = k;
  }
  return best;
}

/* purchases: [{ name, date, source: "receipt"|"list" }]
   marks: [{ key, kind: "out"|"have", date }]
   pending: títulos dos itens ainda não comprados nas listas do mesmo dono
   today: AAAA-MM-DD do aparelho */
export function buildPantry({ today, purchases = [], marks = [], pending = [] }) {
  const t = dayNum(today);
  const receiptKeys = new Set(purchases.filter((p) => p.source === "receipt").map((p) => productKey(p.name)).filter(Boolean));
  const resolve = (name, source) => {
    const k = productKey(name);
    if (!k) return null;
    if (source === "receipt" || receiptKeys.has(k)) return k;
    return receiptKeyFor(k, receiptKeys) || k;
  };

  const byKey = new Map();
  for (const p of purchases) {
    if (!p.date || !/^\d{4}-\d{2}-\d{2}$/.test(p.date) || dayNum(p.date) > t) continue;
    const key = resolve(p.name, p.source);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, { key, days: new Set(), name: null, nameDate: "" });
    const g = byKey.get(key);
    g.days.add(dayNum(p.date));
    /* Nome mostrado: o da nota mais recente; sem nota, o da lista. */
    const rank = (p.source === "receipt" ? "1" : "0") + p.date;
    if (rank > g.nameDate) {
      g.name = String(p.name).trim();
      g.nameDate = rank;
    }
  }
  const markOf = new Map(marks.map((m) => [m.key, m]));
  const onList = new Set(pending.map((title) => resolve(title, "list")).filter(Boolean));

  const items = [];
  for (const g of byKey.values()) {
    const days = [...g.days].sort((a, b) => a - b);
    const trips = [];
    for (const d of days) if (!trips.length || d - trips[trips.length - 1] >= MIN_GAP_DAYS) trips.push(d);
    else trips[trips.length - 1] = d;
    const last = trips[trips.length - 1];
    const gaps = trips.slice(1).map((d, i) => d - trips[i]).slice(-RECENT_GAPS);
    const cycle = gaps.length ? Math.max(MIN_GAP_DAYS, Math.round(median(gaps))) : null;

    let end = cycle ? last + cycle : null;
    const mark = markOf.get(g.key);
    const markDay = mark ? dayNum(mark.date) : null;
    const markLive = mark && markDay >= last;
    if (markLive && mark.kind === "out") end = markDay;
    if (markLive && mark.kind === "have") end = Math.max(end ?? markDay, markDay + Math.max(SOON_DAYS, Math.round((cycle || 0) / 4)));

    /* Produto que deixou de ser comprado some da despensa. */
    const idle = t - last;
    if (!markLive && idle > Math.max(HIDE_AFTER_DAYS, 3 * (cycle || 0))) continue;

    const daysLeft = end == null ? null : end - t;
    const status = daysLeft == null ? "new" : daysLeft <= 0 ? "out" : daysLeft <= SOON_DAYS ? "soon" : "ok";
    const lastBought = new Date(last * 86400000).toISOString().slice(0, 10);
    items.push({
      key: g.key, name: g.name, lastBought, trips: trips.length, cycleDays: cycle, daysLeft, status,
      mark: markLive ? mark.kind : null, onList: onList.has(g.key),
    });
  }
  const order = { out: 0, soon: 1, ok: 2, new: 3 };
  return items.sort((a, b) =>
    order[a.status] - order[b.status] ||
    (a.daysLeft ?? 0) - (b.daysLeft ?? 0) ||
    b.lastBought.localeCompare(a.lastBought) ||
    a.name.localeCompare(b.name)
  );
}
