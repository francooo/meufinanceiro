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
  "- store.name: nome fantasia ou razão social do estabelecimento. store.cnpj: só os 14 dígitos.",
  "- date/time: data e hora de emissão. accessKey: a chave de acesso de 44 dígitos, só dígitos, se estiver legível; senão vazio.",
  "- items: um por linha de produto. description: o texto como está na nota (ex.: \"LTE INTEG ITALAC 1L\"). name: um nome legível (ex.: \"Leite integral Italac 1 L\").",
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

/* Resposta da IA → proposta para a tela de conferência. */
export function sanitizeReceipt(raw) {
  const items = [];
  for (const it of Array.isArray(raw?.items) ? raw.items : []) {
    const s = sanitizeItem(it);
    if (s) items.push(s);
    if (items.length >= MAX_RECEIPT_ITEMS) break;
  }
  const discount = money(raw?.discount) ?? 0;
  const total = money(raw?.total);
  const cnpj = digits(raw?.store?.cnpj);
  const key = digits(raw?.accessKey);
  return {
    store: { name: text(raw?.store?.name, 120), cnpj: cnpj.length === 14 ? cnpj : null },
    date: validDate(raw?.date),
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
  const cnpj = digits(b.store?.cnpj);
  const key = digits(b.accessKey);
  return {
    storeName: text(b.store.name, 120),
    cnpj: cnpj.length === 14 ? cnpj : null,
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

/* Linhas de receipt_items (com loja e data) → produtos com o último preço,
   mínimo, máximo e a série por data. Mais recentes primeiro. */
export function buildPriceHistory(rows) {
  const byProduct = new Map();
  for (const r of rows || []) {
    const key = r.normName;
    if (!key) continue;
    if (!byProduct.has(key)) byProduct.set(key, { key, name: r.name, unit: r.unit, points: [] });
    byProduct.get(key).points.push({ date: r.date, store: r.store, unitPrice: Number(r.unitPrice), unit: r.unit });
  }
  const out = [];
  for (const p of byProduct.values()) {
    p.points.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const prices = p.points.map((x) => x.unitPrice);
    const last = p.points[0];
    const first = p.points[p.points.length - 1];
    out.push({
      key: p.key,
      name: p.name,
      unit: last.unit,
      last,
      min: Math.min(...prices),
      max: Math.max(...prices),
      count: p.points.length,
      stores: [...new Set(p.points.map((x) => x.store))].length,
      change: p.points.length > 1 && first.unitPrice > 0 ? round2(((last.unitPrice - first.unitPrice) / first.unitPrice) * 100) : null,
      history: p.points,
    });
  }
  return out.sort((a, b) => (a.last.date < b.last.date ? 1 : a.last.date > b.last.date ? -1 : a.name.localeCompare(b.name)));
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
   `rows`: { normName, name, unitPrice, total, date }. */
export function basketInflation(rows) {
  const byMonth = new Map(); // month -> Map(normName -> {spend, qtyWeighted, priceSum, n, name})
  for (const r of rows || []) {
    if (!r.normName || !r.date) continue;
    const m = String(r.date).slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, new Map());
    const prods = byMonth.get(m);
    if (!prods.has(r.normName)) prods.set(r.normName, { name: r.name, spend: 0, priceSum: 0, n: 0 });
    const p = prods.get(r.normName);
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
