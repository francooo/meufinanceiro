/* Nota fiscal por foto (fase 2): regras puras. Sem banco e sem rede.
 *
 * A IA (modelo de visão da Groq) lê a foto e devolve JSON. Nada do que ela
 * devolve é gravado direto: passa por `sanitizeReceipt`, que só deixa os
 * campos esperados, com tipo certo, e confere a soma dos itens com o total
 * impresso. A pessoa revisa tudo numa tela antes de gravar.
 *
 * Privacidade: a foto não é guardada, e o CPF do consumidor que vem impresso
 * na nota é descartado aqui (`stripCpf`) — nunca chega ao banco. */

export const MAX_RECEIPT_ITEMS = 150;
export const MAX_RECEIPT_IMAGES = 3;
export const RECEIPT_KINDS = ["mercado", "farmacia"];
const UNITS = new Set(["un", "kg", "g", "l", "ml", "pct"]);

export const RECEIPT_SYSTEM = [
  "Você lê fotos de cupons e notas fiscais brasileiras (NFC-e, SAT, cupom fiscal) de mercado e farmácia.",
  "Pode haver até 3 fotos da MESMA nota (partes de uma nota comprida), em ordem. Junte tudo numa nota só, sem repetir itens que aparecem em duas fotos.",
  "Responda SOMENTE com um objeto JSON, sem texto fora dele, neste formato:",
  '{"store":{"name":"","cnpj":""},"date":"AAAA-MM-DD","time":"HH:MM","accessKey":"","items":[{"description":"","name":"","qty":1,"unit":"un","unitPrice":0,"total":0,"doubtful":false}],"discount":0,"total":0,"paymentMethod":""}',
  "Regras:",
  "- store.name: o nome do estabelecimento exatamente como está impresso (nome fantasia ou razão social), sem corrigir. store.cnpj: só os 14 dígitos; se algum dígito estiver ilegível, deixe vazio em vez de adivinhar.",
  "- date/time: data e hora de emissão. accessKey: a chave de acesso de 44 dígitos, só dígitos, se estiver legível; senão vazio.",
  "- items: um por linha de produto. description: o texto como está na nota (ex.: \"LTE INTEG ITALAC 1L\"). name: um nome legível (ex.: \"Leite integral Italac 1 L\"). Só expanda uma abreviação quando tiver certeza do que ela é; sem certeza, mantenha as palavras da descrição e marque doubtful: true. Nunca invente marca ou produto.",
  "- qty: quantidade; unit: un, kg, g, l, ml ou pct (produto pesado em kg). unitPrice: preço unitário; total: valor total da linha.",
  "- doubtful: true se algum número da linha estiver ilegível ou você não tiver certeza.",
  "- discount: soma dos descontos da nota (positivo), 0 se não houver. total: o valor total pago impresso na nota.",
  "- paymentMethod: a forma de pagamento impressa (ex.: \"Cartão de crédito\", \"Pix\", \"Dinheiro\"), ou vazio.",
  "- Valores com ponto decimal (12.90), nunca vírgula.",
  "- NÃO inclua CPF, nome ou qualquer dado do consumidor.",
  "- Se a imagem não for uma nota fiscal, responda {\"items\":[]}.",
].join("\n");

const round2 = (n) => Math.round(n * 100) / 100;
const round3 = (n) => Math.round(n * 1000) / 1000;

/* "12,90" (pt-BR), "1.234,56" e 12.9 viram número; o resto, null. */
export const toNumber = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/^R\$\s*/i, "");
  if (!t) return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
};
const money = (v) => {
  const n = toNumber(v);
  return n != null && n >= 0 ? round2(n) : null;
};
const positive = (v) => {
  const n = toNumber(v);
  return n != null && n > 0 ? round3(n) : null;
};

/* CPF impresso ("CPF: 123.456.789-09" ou 11 dígitos soltos) some de qualquer texto. */
export const stripCpf = (s) =>
  String(s ?? "")
    .replace(/CPF[:\s]*[\d.\-\s]{11,14}/gi, "")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "")
    .trim();

const text = (v, max) => {
  const s = stripCpf(typeof v === "string" ? v : "").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};
const digits = (v) => String(v ?? "").replace(/\D/g, "");

const validDate = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
};
const validTime = (s) => (typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null);

const normalizeUnit = (u) => {
  const k = String(u ?? "").trim().toLowerCase().replace(/\.$/, "");
  const alias = { und: "un", unid: "un", u: "un", kgs: "kg", lt: "l", litro: "l", cx: "pct", pc: "pct", pct: "pct" };
  const v = alias[k] || k;
  return UNITS.has(v) ? v : "un";
};

/* Nome para agrupar o mesmo produto no histórico de preços: sem acento, sem
   pontuação, minúsculo, espaços simples. */
export const normalizeProductName = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);

/* Extrai o objeto JSON da resposta do modelo (ele às vezes embrulha em ```
   ou põe raciocínio antes). JSON quebrado → null (a rota responde 422). */
export function extractJson(content) {
  if (typeof content !== "string") return null;
  const cleaned = content.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    /* não é escrita: nada se perde, a pessoa tira outra foto */
    return null;
  }
}

/* Item: o total da linha manda (é o que foi cobrado). Faltando o total,
   calcula de qty × preço; faltando o preço, de total ÷ qty. Linha cuja conta
   não fecha fica marcada como duvidosa para a pessoa conferir. */
function sanitizeItem(raw) {
  const description = text(raw?.description, 200);
  const name = text(raw?.name, 200) || description;
  if (!name) return null;
  const unit = normalizeUnit(raw?.unit);
  const qty = positive(raw?.qty) ?? 1;
  let unitPrice = money(raw?.unitPrice);
  let total = money(raw?.total);
  if (total == null && unitPrice != null) total = round2(unitPrice * qty);
  if (unitPrice == null && total != null) unitPrice = round2(total / qty);
  if (total == null) return null;
  const mismatch = unitPrice != null && Math.abs(round2(unitPrice * qty) - total) > 0.05;
  return {
    description: description || name,
    name,
    qty,
    unit,
    unitPrice: unitPrice ?? total,
    total,
    doubtful: raw?.doubtful === true || mismatch,
  };
}

/* Conferência que a tela mostra: soma dos itens − desconto contra o total. */
export function checkTotals(items, discount, total) {
  const itemsSum = round2((items || []).reduce((s, i) => s + (Number(i.total) || 0), 0));
  const expected = round2(itemsSum - (Number(discount) || 0));
  const diff = total == null ? null : round2(expected - total);
  return { itemsSum, expected, diff, matches: diff != null && Math.abs(diff) <= 0.05 };
}

/* Resposta da IA → proposta para a tela de conferência. `today` (AAAA-MM-DD)
   serve para avisar de data no futuro. */
export function sanitizeReceipt(raw, today) {
  const items = [];
  for (const it of Array.isArray(raw?.items) ? raw.items : []) {
    const s = sanitizeItem(it);
    if (s) items.push(s);
    if (items.length >= MAX_RECEIPT_ITEMS) break;
  }
  const discount = money(raw?.discount) ?? 0;
  const total = money(raw?.total);
  const key = digits(raw?.accessKey);
  const date = validDate(raw?.date);
  const ids = checkReceiptIds({ cnpj: raw?.store?.cnpj, accessKey: key, date }, today);
  return {
    store: { name: text(raw?.store?.name, 120), cnpj: ids.cnpj },
    warnings: ids.warnings,
    suggestedMonth: ids.suggestedMonth,
    date,
    time: validTime(raw?.time),
    accessKey: key.length === 44 ? key : null,
    items,
    discount,
    total,
    paymentMethod: text(raw?.paymentMethod, 60),
    check: checkTotals(items, discount, total),
  };
}

/* ---------- gravação (depois da conferência) ---------- */

/* Corpo do POST /api/receipts, já editado pela pessoa. Devolve o problema que
   impede gravar, ou null. */
export function receiptProblem(b) {
  if (!b || typeof b !== "object") return "Payload inválido.";
  if (!text(b.store?.name, 120)) return "Nome da loja obrigatório.";
  if (!validDate(b.date)) return "Data inválida. Use AAAA-MM-DD.";
  if (b.time != null && b.time !== "" && !validTime(b.time)) return "Hora inválida. Use HH:MM.";
  if (money(b.total) == null || money(b.total) <= 0) return "Total inválido.";
  if (b.discount != null && money(b.discount) == null) return "Desconto inválido.";
  if (!Array.isArray(b.items) || b.items.length === 0) return "A nota precisa de pelo menos um item.";
  if (b.items.length > MAX_RECEIPT_ITEMS) return "Itens demais.";
  for (const it of b.items) {
    if (!text(it?.name, 200)) return "Todo item precisa de nome.";
    if (money(it?.total) == null) return `Valor inválido em "${text(it?.name, 40)}".`;
    if (it.qty != null && positive(it.qty) == null) return `Quantidade inválida em "${text(it?.name, 40)}".`;
  }
  if (b.kind != null && !RECEIPT_KINDS.includes(b.kind)) return "Tipo inválido.";
  return null;
}

/* Corpo validado → linhas para o banco. */
export function receiptRows(b) {
  const items = b.items.map((it, idx) => {
    const qty = positive(it.qty) ?? 1;
    const total = money(it.total);
    const unitPrice = money(it.unitPrice) ?? round2(total / qty);
    const name = text(it.name, 200);
    return {
      idx,
      description: text(it.description, 200) || name,
      name,
      normName: normalizeProductName(name),
      qty,
      unit: normalizeUnit(it.unit),
      unitPrice,
      total,
    };
  });
  const key = digits(b.accessKey);
  const cnpj = validCnpj(b.store?.cnpj) || validCnpj(parseAccessKey(key)?.cnpj);
  return {
    storeName: text(b.store.name, 120),
    cnpj,
    storeKey: storeKeyOf(cnpj, b.store.name),
    date: b.date,
    time: validTime(b.time),
    accessKey: key.length === 44 ? key : null,
    discount: money(b.discount) ?? 0,
    total: money(b.total),
    paymentMethod: text(b.paymentMethod, 60),
    kind: RECEIPT_KINDS.includes(b.kind) ? b.kind : "mercado",
    items,
  };
}

/* ---------- histórico de preços ---------- */

/* Chave automática de "mesmo produto": cada loja escreve o nome de um jeito.
   Sem acento e caixa, sem conectivos nem palavras de embalagem (lata, pet,
   pacote), com o tamanho normalizado (1,5 L e
   1500 ml viram 1500ml; 1 kg vira 1000g) e com as palavras em ordem
   alfabética. "Água Mineral Pedra Sem Gás 1,5L" e "Agua mineral s/ gás Pedra
   1500ml" chegam à mesma chave. O que ela não pega, a pessoa junta à mão
   (product_links). */
const KEY_STOP = new Set(["de", "da", "do", "das", "dos", "e", "lata", "lt", "ln", "garrafa", "gf", "pet", "un", "und", "pct", "pacote", "cx", "caixa"]);
const KEY_ABBR = { s: "sem", c: "com", min: "mineral", integ: "integral", trad: "tradicional" };
const SIZE_RE = /(\d+(?:[.,]\d+)?)\s*(kg|g|gr|mg|ml|l|lt|litros?)(?![a-z])/g;
export function productMatchKey(name) {
  const base = String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(SIZE_RE, (_, n, u) => {
      const v = Number(n.replace(",", "."));
      if (!Number.isFinite(v)) return " ";
      if (u === "kg") return ` sz${Math.round(v * 1000)}g `;
      if (u === "g" || u === "gr") return ` sz${Math.round(v)}g `;
      if (u === "mg") return ` sz${Math.round(v)}mg `;
      if (u === "ml") return ` sz${Math.round(v)}ml `;
      return ` sz${Math.round(v * 1000)}ml `;
    });
  const words = normalizeProductName(base)
    .split(" ")
    .filter(Boolean)
    .map((w) => (w.startsWith("sz") && /^sz\d/.test(w) ? w.slice(2) : KEY_ABBR[w] || w))
    .filter((w) => !KEY_STOP.has(w));
  return [...new Set(words)].sort().join(" ").slice(0, 200);
}

/* Junções feitas à mão: alias → alvo. Pode haver cadeia (A → B e depois B →
   C): desfazer A → B devolve A com tudo que já estava juntado nele. O laço é
   barrado ao gravar; o limite de saltos é só uma proteção. */
export function linkMap(links) {
  const m = new Map();
  for (const l of links || []) if (l?.aliasKey && l?.targetKey) m.set(l.aliasKey, l.targetKey);
  return m;
}
export function resolveKey(key, map) {
  let k = key;
  for (let i = 0; i < 20 && map?.has(k); i++) k = map.get(k);
  return k;
}

const num = (v) => (v == null || v === "" ? null : Number(v));

/* Linhas de receipt_items (com loja e data) → produtos. Cada compra traz o
   valor pago (total da linha), a quantidade e a unidade da nota e, quando a
   pessoa informou, as peças e o preço por peça. Cada produto traz o último
   preço em cada loja (só com a unidade da compra mais recente, para não
   comparar kg com un) e a loja mais barata. Mais recentes primeiro. */
export function buildPriceHistory(rows, links) {
  const map = linkMap(links);
  const byProduct = new Map();
  for (const r of rows || []) {
    const raw = r.name ? productMatchKey(r.name) : r.normName;
    if (!raw) continue;
    const key = resolveKey(raw, map);
    if (!byProduct.has(key)) byProduct.set(key, { key, points: [], rawNames: new Map() });
    const p = byProduct.get(key);
    if (!p.rawNames.has(raw)) p.rawNames.set(raw, r.name);
    const total = num(r.total);
    const pieces = num(r.pieces);
    p.points.push({
      date: r.date,
      store: r.store,
      kind: r.kind || "mercado",
      name: r.name,
      unitPrice: Number(r.unitPrice),
      unit: r.unit,
      qty: num(r.qty),
      total,
      pieces,
      piecePrice: pieces && total != null ? round2(total / pieces) : null,
      receiptId: r.receiptId ?? null,
      idx: r.idx == null ? null : Number(r.idx),
      normName: r.normName || normalizeProductName(r.name),
    });
  }
  /* Alias direto de cada produto, para o "Separar". */
  const directAliases = new Map();
  for (const [alias, target] of map) {
    if (!directAliases.has(target)) directAliases.set(target, []);
    directAliases.get(target).push(alias);
  }
  const out = [];
  for (const p of byProduct.values()) {
    p.points.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const last = p.points[0];
    const first = p.points[p.points.length - 1];
    const prices = p.points.map((x) => x.unitPrice);
    const latestByStore = new Map();
    for (const pt of p.points) if (pt.unit === last.unit && !latestByStore.has(pt.store)) latestByStore.set(pt.store, pt);
    const byStore = [...latestByStore.values()]
      .map((pt) => ({ store: pt.store, unitPrice: pt.unitPrice, date: pt.date }))
      .sort((a, b) => a.unitPrice - b.unitPrice || a.store.localeCompare(b.store));
    let cheapest = null;
    if (byStore.length >= 2) {
      const lo = byStore[0].unitPrice;
      const hi = byStore[byStore.length - 1].unitPrice;
      if (hi > lo && hi > 0) cheapest = { store: byStore[0].store, unitPrice: lo, savingPct: round2(((hi - lo) / hi) * 100) };
    }
    const aliases = (directAliases.get(p.key) || []).map((k) => ({ key: k, name: p.rawNames.get(k) || k }));
    out.push({
      key: p.key,
      name: last.name,
      unit: last.unit,
      last,
      min: Math.min(...prices),
      max: Math.max(...prices),
      count: p.points.length,
      stores: latestByStore.size,
      storeNames: [...new Set(p.points.map((x) => x.store))],
      byStore,
      cheapest,
      aliases,
      change: p.points.length > 1 && first.unitPrice > 0 ? round2(((last.unitPrice - first.unitPrice) / first.unitPrice) * 100) : null,
      history: p.points,
    });
  }
  return out.sort((a, b) => (a.last.date < b.last.date ? 1 : a.last.date > b.last.date ? -1 : a.name.localeCompare(b.name)));
}

/* Para cada loja: em quantos produtos comprados em 2+ lojas ela foi a mais
   barata. Lojas sem vitória também entram (0 de N). */
export function storeRanking(products) {
  const by = new Map();
  for (const p of products || []) {
    if (!p.byStore || p.byStore.length < 2) continue;
    for (const s of p.byStore) {
      if (!by.has(s.store)) by.set(s.store, { store: s.store, wins: 0, common: 0 });
      const r = by.get(s.store);
      r.common += 1;
      if (p.cheapest && p.cheapest.store === s.store) r.wins += 1;
    }
  }
  return [...by.values()].sort((a, b) => b.wins - a.wins || b.common - a.common || a.store.localeCompare(b.store));
}

/* Tela de preços: produtos filtrados, as lojas para os chips (com quantos
   produtos cada uma tem) e o ranking. Loja e "só com comparação" filtram a
   lista, mas a comparação sempre usa todas as lojas. */
export function priceReport(rows, links, { q = "", store = "", compared = false } = {}) {
  let products = buildPriceHistory(rows, links);
  if (q) products = products.filter((p) => p.history.some((h) => h.normName.includes(q)));
  const storeCount = new Map();
  for (const p of products) for (const s of p.storeNames) storeCount.set(s, (storeCount.get(s) || 0) + 1);
  const stores = [...storeCount].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const ranking = storeRanking(products);
  if (store) products = products.filter((p) => p.storeNames.includes(store));
  if (compared) products = products.filter((p) => p.cheapest);
  return { products, stores, ranking };
}

/* Itens pendentes da lista que aparecem na nota: todas as palavras do item da
   lista (com 3+ letras) estão no nome ou na descrição de alguma linha.
   "Leite" casa com "Leite integral Italac 1 L". É só sugestão: a tela mostra
   com caixinha e a pessoa confirma. */
export function matchListItems(receiptItems, listItems) {
  const lines = (receiptItems || []).map((i) => ` ${normalizeProductName(`${i.name} ${i.description || ""}`)} `);
  const out = [];
  for (const li of listItems || []) {
    if (li.doneAt) continue;
    const words = normalizeProductName(li.title).split(" ").filter((w) => w.length >= 3);
    if (!words.length) continue;
    if (lines.some((line) => words.every((w) => line.includes(` ${w}`)))) out.push(li.id);
  }
  return out;
}

/* ---------- inflação da sua cesta (fase 4) ----------
   Para cada mês com notas: cada produto comprado nele que já tinha preço num
   mês anterior entra com o peso do que foi gasto nele no mês. A variação do
   mês é a média ponderada de (preço médio do mês ÷ último preço médio antes).
   Produto comprado pela primeira vez não entra: não há com o que comparar.
   `rows`: { normName, name, unitPrice, total, date }. O produto é reconhecido
   pela mesma chave do histórico (com as junções feitas à mão). */
export function basketInflation(rows, links) {
  const map = linkMap(links);
  const byMonth = new Map(); // month -> Map(normName -> {spend, qtyWeighted, priceSum, n, name})
  for (const r of rows || []) {
    const raw = r.name ? productMatchKey(r.name) : r.normName;
    if (!raw || !r.date) continue;
    const key = resolveKey(raw, map);
    const m = String(r.date).slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, new Map());
    const prods = byMonth.get(m);
    if (!prods.has(key)) prods.set(key, { name: r.name, spend: 0, priceSum: 0, n: 0 });
    const p = prods.get(key);
    p.spend += Number(r.total) || 0;
    p.priceSum += Number(r.unitPrice) || 0;
    p.n += 1;
  }
  const months = [...byMonth.keys()].sort();
  const lastPrice = new Map(); // normName -> preço médio no último mês em que apareceu
  const out = [];
  let movers = [];
  for (const m of months) {
    let weighted = 0;
    let spend = 0;
    let matched = 0;
    const monthMovers = [];
    for (const [key, p] of byMonth.get(m)) {
      const avg = p.priceSum / p.n;
      const prev = lastPrice.get(key);
      if (prev && prev > 0 && p.spend > 0) {
        weighted += p.spend * (avg / prev);
        spend += p.spend;
        matched++;
        monthMovers.push({ key, name: p.name, before: round2(prev), now: round2(avg), change: round2(((avg - prev) / prev) * 100) });
      }
    }
    for (const [key, p] of byMonth.get(m)) lastPrice.set(key, p.priceSum / p.n);
    out.push({
      month: m,
      change: spend > 0 ? round2((weighted / spend - 1) * 100) : null,
      matched,
      products: byMonth.get(m).size,
    });
    movers = monthMovers;
  }
  movers.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  return { months: out, movers: movers.slice(0, 10) };
}

/* ---------- raio-X do mês (fase 5) ----------
   `receipts`: { storeName, kind, total, date } das notas do mês e do anterior. */
export function marketSummary(receipts, month, prevMonth) {
  const sum = (list) => round2(list.reduce((s, r) => s + (Number(r.total) || 0), 0));
  const cur = (receipts || []).filter((r) => String(r.date).startsWith(month));
  const prev = (receipts || []).filter((r) => String(r.date).startsWith(prevMonth));
  const stores = new Map();
  for (const r of cur) {
    const k = r.storeName;
    if (!stores.has(k)) stores.set(k, { store: k, total: 0, count: 0 });
    const s = stores.get(k);
    s.total = round2(s.total + Number(r.total));
    s.count += 1;
  }
  const total = sum(cur);
  const prevTotal = sum(prev);
  return {
    month,
    total,
    count: cur.length,
    byKind: { mercado: sum(cur.filter((r) => r.kind !== "farmacia")), farmacia: sum(cur.filter((r) => r.kind === "farmacia")) },
    byStore: [...stores.values()].sort((a, b) => b.total - a.total),
    previous: { month: prevMonth, total: prevTotal, count: prev.length },
    change: prevTotal > 0 ? round2(((total - prevTotal) / prevTotal) * 100) : null,
  };
}

/* ---------- foto da etiqueta (Modo Mercado) ---------- */
export const TAG_SYSTEM = [
  "Você lê a foto de uma etiqueta de preço de gôndola de mercado ou farmácia no Brasil.",
  "Responda SOMENTE com um objeto JSON:",
  '{"name":"","price":0,"unit":"un","sizeValue":null,"sizeUnit":null,"promo":false}',
  "- name: o produto como está escrito. price: o preço que a pessoa paga (se houver preço promocional, use ele e promo=true).",
  "- unit: \"kg\" se o preço for por quilo (produto pesado), senão \"un\".",
  "- sizeValue/sizeUnit: tamanho da embalagem se estiver escrito (ex.: 5 e \"kg\", 500 e \"g\", 1 e \"l\", 350 e \"ml\").",
  "- Valores com ponto decimal. Se não for uma etiqueta de preço, responda {\"price\":null}.",
].join("\n");

export function sanitizeTag(raw) {
  const price = money(raw?.price);
  if (price == null || price <= 0) return null;
  const sizeValue = positive(raw?.sizeValue);
  const sizeUnit = sizeValue != null ? normalizeUnit(raw?.sizeUnit) : null;
  return {
    name: text(raw?.name, 120),
    price,
    unit: normalizeUnit(raw?.unit) === "kg" ? "kg" : "un",
    sizeValue,
    sizeUnit: sizeValue != null && sizeUnit !== "un" ? sizeUnit : sizeValue != null ? "un" : null,
    promo: raw?.promo === true,
  };
}

/* Mês anterior de "AAAA-MM". */
export const prevMonthOf = (m) => {
  const [y, mm] = m.split("-").map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, "0")}`;
};

/* ---------- conferência da leitura: CNPJ, chave de acesso e data ----------
   A IA lê a foto e erra dígitos. O CNPJ e a chave de acesso têm dígitos
   verificadores, e a chave traz o CNPJ do emitente e o ano/mês da emissão:
   dá para conferir sem rede. Nada aqui impede gravar; vira aviso na tela. */

const mod11 = (base, weights) => {
  const s = [...base].reduce((acc, c, i) => acc + Number(c) * weights[i], 0);
  const r = s % 11;
  return r < 2 ? 0 : 11 - r;
};
const CNPJ_W1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const CNPJ_W2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

/* 14 dígitos, não todos iguais, verificadores certos → o CNPJ; senão null. */
export function validCnpj(v) {
  const d = digits(v);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return null;
  const d1 = mod11(d.slice(0, 12), CNPJ_W1);
  const d2 = mod11(d.slice(0, 12) + d1, CNPJ_W2);
  return d.endsWith(`${d1}${d2}`) ? d : null;
}

/* Chave de acesso da NF-e/NFC-e (44 dígitos): UF, AAMM, CNPJ, modelo, série,
   número... e o verificador (módulo 11, pesos 2 a 9 da direita). */
export function parseAccessKey(v) {
  const k = digits(v);
  if (k.length !== 44) return null;
  let s = 0;
  let w = 2;
  for (let i = 42; i >= 0; i--) {
    s += Number(k[i]) * w;
    w = w === 9 ? 2 : w + 1;
  }
  const r = s % 11;
  if ((r < 2 ? 0 : 11 - r) !== Number(k[43])) return null;
  return { key: k, uf: k.slice(0, 2), yymm: k.slice(2, 6), cnpj: k.slice(6, 20), model: k.slice(20, 22), serie: k.slice(22, 25), number: k.slice(25, 34) };
}

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const mmyyyy = (ym) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;

/* CNPJ final da nota (o da chave vence) e os avisos para a conferência.
   A chave que não confere continua sendo guardada (serve para achar nota
   repetida), mas não é usada para corrigir nada. */
export function checkReceiptIds({ cnpj, accessKey, date }, today) {
  const warnings = [];
  const rawCnpj = digits(cnpj);
  const rawKey = digits(accessKey);
  let out = validCnpj(rawCnpj);
  if (rawCnpj && !out) warnings.push({ field: "cnpj", message: "O CNPJ lido não é válido. Confira na nota." });
  const key = parseAccessKey(rawKey);
  if (rawKey.length === 44 && !key) warnings.push({ field: "accessKey", message: "A chave de acesso lida não confere. Pode haver erro de leitura." });
  let suggestedMonth = null;
  if (key) {
    const fromKey = validCnpj(key.cnpj);
    if (fromKey) {
      if (out && out !== fromKey) warnings.push({ field: "cnpj", message: "O CNPJ lido era diferente do que está na chave de acesso. Usamos o da chave." });
      out = fromKey;
    }
    const ym = `20${key.yymm.slice(0, 2)}-${key.yymm.slice(2)}`;
    if (date && date.slice(0, 7) !== ym) {
      suggestedMonth = ym;
      warnings.push({ field: "date", message: `A chave de acesso indica ${mmyyyy(ym)}. Confira a data.` });
    }
  }
  if (date && today && date > addDays(today, 1)) warnings.push({ field: "date", message: "A data está no futuro. Confira na nota." });
  return { cnpj: out, warnings, suggestedMonth };
}

/* ---------- lojas (por filial) ----------
   A loja é o CNPJ completo; sem CNPJ válido, o nome lido normalizado. */
export const storeKeyOf = (cnpj, name) => validCnpj(cnpj) || `nome:${normalizeProductName(name).slice(0, 100)}`;

const SMALL_WORDS = new Set(["de", "da", "do", "das", "dos", "e", "em", "a", "o"]);
export const titleCase = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");

/* Nome exibido de cada loja: o dado pela pessoa; senão o oficial (nome
   fantasia ou razão social), com o bairro quando duas filiais têm o mesmo
   nome; senão o lido na nota. `stores`: { key, customName, fantasia, razao,
   bairro, readName }. */
export function storeLabels(stores) {
  const official = (s) => titleCase(s.fantasia || s.razao || "");
  const count = new Map();
  for (const s of stores || []) {
    const o = official(s);
    if (o && !s.customName) count.set(o, (count.get(o) || 0) + 1);
  }
  const out = new Map();
  for (const s of stores || []) {
    if (s.customName) out.set(s.key, s.customName);
    else {
      const o = official(s);
      if (o) out.set(s.key, count.get(o) > 1 && s.bairro ? `${o} · ${titleCase(s.bairro)}` : o);
      else out.set(s.key, s.readName || "Loja");
    }
  }
  return out;
}

/* ---------- nomes parecidos ----------
   Trigramas de letras pegam erro de leitura ("Leitis" × "Leittiss"); palavra
   que é começo da outra pega abreviação ("int" × "integral"). Tamanho
   diferente (1 L × 2 L) nunca é o mesmo produto. */
const trigrams = (s) => {
  const t = `  ${s} `;
  const out = new Map();
  for (let i = 0; i < t.length - 2; i++) {
    const g = t.slice(i, i + 3);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
};
export function textSimilarity(a, b) {
  const x = normalizeProductName(a);
  const y = normalizeProductName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = trigrams(x);
  const B = trigrams(y);
  let inter = 0;
  let total = 0;
  for (const [g, n] of A) {
    inter += Math.min(n, B.get(g) || 0);
    total += n;
  }
  for (const n of B.values()) total += n;
  return round2((2 * inter) / total);
}

const SIZE_TOKEN = /^\d+(g|mg|ml)$/;
const NOISE = new Set(["uht", "trad", "tradicional", "orig", "original", "un", "und", "unid"]);
const wordMatch = (a, b) => {
  if (a === b) return 1;
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) return 0.9;
  const t = textSimilarity(a, b);
  return t >= 0.5 ? t : 0;
};
export function productSimilarity(a, b) {
  const ta = productMatchKey(a).split(" ").filter(Boolean);
  const tb = productMatchKey(b).split(" ").filter(Boolean);
  const sa = ta.filter((w) => SIZE_TOKEN.test(w));
  const sb = tb.filter((w) => SIZE_TOKEN.test(w));
  if (sa.length && sb.length && sa.join() !== sb.join()) return 0;
  const words = (t) => t.filter((w) => !SIZE_TOKEN.test(w) && !NOISE.has(w) && !/\d/.test(w) && w.length > 1);
  const wa = words(ta);
  const wb = words(tb);
  if (!wa.length || !wb.length) return 0;
  const [small, big] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  let matched = 0;
  const used = new Set();
  for (const w of small) {
    let best = 0;
    let bi = -1;
    big.forEach((v, i) => {
      if (used.has(i)) return;
      const m = wordMatch(w, v);
      if (m > best) {
        best = m;
        bi = i;
      }
    });
    if (bi >= 0) used.add(bi);
    matched += best;
  }
  const coverage = matched / big.length;
  return round2(0.7 * coverage + 0.3 * textSimilarity(wa.join(" "), wb.join(" ")));
}

export const SAME_CODE_MIN = 0.9;
export const SUGGEST_MIN = 0.72;
export const DUPLICATE_MIN = 0.6;

/* Sugestão de nome para cada item lido, com o que a pessoa já gravou.
   `history`: { storeKey, description, name }. Mesma loja e descrição da nota
   quase igual → o nome usado antes (sameCode). Senão, o nome mais parecido. */
export function suggestNames(items, history, storeKey) {
  const hist = history || [];
  return (items || []).map((it) => {
    let best = null;
    if (storeKey && it.description) {
      for (const h of hist) {
        if (h.storeKey !== storeKey || !h.description) continue;
        const s = textSimilarity(it.description, h.description);
        if (s >= SAME_CODE_MIN && (!best || s > best.score)) best = { name: h.name, score: s, sameCode: true };
      }
    }
    if (!best && it.name) {
      for (const h of hist) {
        if (!h.name || normalizeProductName(h.name) === normalizeProductName(it.name)) continue;
        const s = productSimilarity(it.name, h.name);
        if (s >= SUGGEST_MIN && (!best || s > best.score)) best = { name: h.name, score: s, sameCode: false };
      }
    }
    if (best && normalizeProductName(best.name) === normalizeProductName(it.name)) return null;
    return best;
  });
}

/* Loja parecida com o nome lido (nota sem CNPJ válido). `stores`: { key,
   label, readName }. */
export const STORE_SUGGEST_MIN = 0.7;
export function suggestStore(name, stores) {
  let best = null;
  for (const s of stores || []) {
    const score = Math.max(textSimilarity(name, s.label), textSimilarity(name, s.readName || ""));
    if (score >= STORE_SUGGEST_MIN && (!best || score > best.score)) best = { key: s.key, label: s.label, score };
  }
  return best;
}

/* Pares de produtos que parecem o mesmo, para o "Possíveis repetidos".
   `products`: do buildPriceHistory (key, name, unit). `dismissed`: Set de
   "keyA|keyB" (ordenadas). */
export const pairId = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export function duplicatePairs(products, dismissed, limit = 20) {
  const list = (products || []).slice(0, 400);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (a.unit !== b.unit || dismissed?.has(pairId(a.key, b.key))) continue;
      const score = productSimilarity(a.name, b.name);
      if (score >= DUPLICATE_MIN) out.push({ a: { key: a.key, name: a.name }, b: { key: b.key, name: b.name }, score });
    }
  }
  return out.sort((x, y) => y.score - x.score).slice(0, limit);
}
