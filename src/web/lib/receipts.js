/* Nota fiscal por foto (fase 2) e histórico de preços (fase 4), no site.
   A IA só propõe (POST /api/receipts/read); a pessoa confere e grava
   (POST /api/receipts). As contas daqui são de EXIBIÇÃO: espelho de
   server/receipt-core.js (checkTotals, matchListItems, normalizeProductName). */

export const MAX_PHOTOS = 3;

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
  prices: async (q) => (await api(`/api/prices?q=${encodeURIComponent(q || "")}`)).products || [],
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
