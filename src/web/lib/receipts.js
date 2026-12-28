/* Nota fiscal por foto (fase 2) e histórico de preços (fase 4), no site.
   A IA só propõe (POST /api/receipts/read); a pessoa confere e grava
   (POST /api/receipts). As contas daqui são de EXIBIÇÃO: espelho de
   server/receipt-core.js (checkTotals, matchListItems, normalizeProductName). */

import { fmt } from "./format.js";

export const MAX_PHOTOS = 3;

/* Filtros da tela de Preços → query string (só os preenchidos). */
const priceQuery = ({ q, kind, period, store, compared } = {}) => {
  const p = new URLSearchParams();
  if (q && q.trim()) p.set("q", q.trim());
  if (kind) p.set("kind", kind);
  if (period && period !== "all") p.set("period", period);
  if (store) p.set("store", store);
  if (compared) p.set("compared", "1");
  return p.toString();
};

async function api(path, { method = "GET", body, form } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: form || (body ? JSON.stringify(body) : undefined),
  });
  if (res.status === 401) window.dispatchEvent(new Event("mf:unauthorized"));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* Foto do celular tem 3–8 MB; a Vercel aceita ~4,5 MB no corpo inteiro e a
   leitura não melhora acima de ~1600 px. Reduz para JPEG até caber em ~1 MB. */
export async function compressImage(file, { maxSide = 1600, maxBytes = 1_000_000 } = {}) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`Não consegui abrir a imagem "${file.name}". Use JPG ou PNG.`);
  let side = maxSide;
  for (let attempt = 0; attempt < 5; attempt++) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", attempt < 2 ? 0.82 : 0.7));
    if (!blob) throw new Error("Não consegui preparar a foto.");
    if (blob.size <= maxBytes || attempt === 4) return blob;
    side = Math.round(side * 0.8);
  }
  throw new Error("Não consegui preparar a foto.");
}

export const receiptsApi = {
  read: async (files) => {
    const form = new FormData();
    for (const [i, f] of files.entries()) form.append("photos", await compressImage(f), `nota-${i + 1}.jpg`);
    const { receipt } = await api("/api/receipts/read", { method: "POST", form });
    return receipt;
  },
  save: (body) => api("/api/receipts", { method: "POST", body }),
  list: async (month) => (await api(`/api/receipts?month=${encodeURIComponent(month)}`)).receipts || [],
  remove: (id) => api(`/api/receipts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /* { products, stores, ranking }. Filtros: q, kind, period, store, compared. */
  prices: (f = {}) => api(`/api/prices?${priceQuery(f)}`),
  /* Corrigir nota salva (loja, CNPJ, nomes dos itens), lojas e repetidos. */
  updateReceipt: (id, patch) => api(`/api/receipts/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }),
  receiptSuggestions: (id) => api(`/api/receipts/${encodeURIComponent(id)}/suggestions`),
  stores: async () => (await api("/api/stores")).stores || [],
  renameStore: (key, name) => api(`/api/stores/${encodeURIComponent(key)}`, { method: "PUT", body: { name } }),
  cnpjLookup: (cnpj) => api(`/api/cnpj/${encodeURIComponent(String(cnpj).replace(/\D/g, ""))}`),
  duplicates: async () => (await api("/api/prices/duplicates")).pairs || [],
  dismissDuplicate: (a, b) => api("/api/prices/duplicates/dismiss", { method: "POST", body: { a, b } }),
  setPieces: (receiptId, idx, pieces) => api(`/api/receipts/${encodeURIComponent(receiptId)}/items/${idx}`, { method: "PATCH", body: { pieces } }),
  linkProducts: (aliasKey, targetKey) => api("/api/prices/links", { method: "POST", body: { aliasKey, targetKey } }),
  unlinkProduct: (aliasKey) => api(`/api/prices/links/${encodeURIComponent(aliasKey)}`, { method: "DELETE" }),
  inflation: () => api("/api/prices/inflation"),
  summary: (month) => api(`/api/receipts/summary?month=${encodeURIComponent(month)}`),
  /* Foto da etiqueta no Modo Mercado: devolve { name, price, unit, ... }.
     Só lê; o preço vai para o campo e a pessoa confirma. */
  readTag: async (file) => {
    const form = new FormData();
    form.append("photo", await compressImage(file, { maxSide: 1280, maxBytes: 600_000 }), "etiqueta.jpg");
    const { tag } = await api("/api/prices/tag", { method: "POST", form });
    return tag;
  },
};

const round2 = (n) => Math.round(n * 100) / 100;

/* ---------- Preços: exibição (espelho de mobile/src/core/receipts.js) ----------
   0,098 kg vira "98 g"; 1,5 kg fica "1,5 kg"; 3 un vira "3 un". */
const qtyNum = (n) => String(Math.round(n * 1000) / 1000).replace(".", ",");
export function receiptQty(qty, unit) {
  const q = Number(qty);
  if (!Number.isFinite(q) || q <= 0) return "";
  if (unit === "kg" && q < 1) return `${Math.round(q * 1000)} g`;
  if (unit === "l" && q < 1) return `${Math.round(q * 1000)} ml`;
  return `${qtyNum(q)} ${unit === "l" ? "L" : unit || "un"}`;
}

/* Uma compra no histórico: "Pago R$ 7,54 · 98 g a R$ 76,94/kg · 6 peças
   (R$ 1,26/peça)". Peças só existem quando a pessoa informou. */
export function purchaseLine(h) {
  const parts = [];
  if (h.total != null) parts.push(`Pago ${fmt(h.total)}`);
  const q = receiptQty(h.qty, h.unit);
  parts.push(q ? `${q} a ${fmt(h.unitPrice)}/${h.unit === "l" ? "L" : h.unit || "un"}` : `${fmt(h.unitPrice)}/${h.unit || "un"}`);
  if (h.pieces) parts.push(`${h.pieces} ${h.pieces === 1 ? "peça" : "peças"} (${fmt(h.piecePrice)}/peça)`);
  return parts.join(" · ");
}

/* Tag de comparação na linha do produto. Com loja filtrada, fala dela. */
export function cheapestTag(p, store) {
  const c = p?.cheapest;
  if (!c) return null;
  if (store) {
    if (c.store === store) return { good: true, text: "Mais barato aqui" };
    const here = (p.byStore || []).find((s) => s.store === store);
    if (here && here.unitPrice > c.unitPrice) return { good: false, text: `${fmt(here.unitPrice - c.unitPrice)} mais caro que em ${c.store}` };
    return null;
  }
  return { good: true, text: `Mais barato: ${c.store} · −${String(c.savingPct).replace(".", ",")}%` };
}

export function checkTotals(items, discount, total) {
  const itemsSum = round2((items || []).reduce((s, i) => s + (Number(i.total) || 0), 0));
  const expected = round2(itemsSum - (Number(discount) || 0));
  const diff = total == null || Number.isNaN(total) ? null : round2(expected - total);
  return { itemsSum, expected, diff, matches: diff != null && Math.abs(diff) <= 0.05 };
}

export const normalizeProductName = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);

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

/* CNPJ digitado: só os dígitos, e a máscara 00.000.000/0000-00 enquanto digita. */
export const cnpjDigits = (s) => String(s || "").replace(/\D/g, "").slice(0, 14);
export function formatCnpj(s) {
  const d = cnpjDigits(s);
  return [d.slice(0, 2), d.slice(2, 5), d.slice(5, 8)].filter(Boolean).join(".") + (d.length > 8 ? "/" + d.slice(8, 12) : "") + (d.length > 12 ? "-" + d.slice(12) : "");
}

/* Itens cujo nome mudou na correção de uma nota salva: [{ idx, name }].
   blank = algum item ficou sem nome (a correção não pode ser salva). */
export function renamedItems(items, names) {
  const out = [];
  let blank = false;
  for (const it of items || []) {
    const now = String(names[it.idx] ?? "").trim();
    if (!now) blank = true;
    else if (now !== (it.name || it.description || "")) out.push({ idx: it.idx, name: now });
  }
  return { items: out, blank };
}
