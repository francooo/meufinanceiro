/* Regras de conferência da nota fiscal. Espelho de src/web/lib/receipts.js
   (que espelha server/receipt-core.js): quem decide é o servidor; aqui é só
   para mostrar o aviso de soma × total e sugerir os itens da lista. */
import { fmt, monthLabel } from "./format.js";

const round2 = (n) => Math.round(n * 100) / 100;

/* Soma dos itens − desconto comparada com o total impresso (tolerância de 5
   centavos, arredondamento da própria nota). */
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

/* Itens pendentes da lista que aparecem na nota: todas as palavras (3+ letras)
   do título estão numa linha da nota. Só sugere; a pessoa confirma. */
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

/* Forma de pagamento impressa ("CARTAO CREDITO") → a mais parecida da lista. */
export function guessPayment(printed, methods) {
  const p = String(printed || "").toLowerCase();
  if (!p) return "";
  if (p.includes("pix")) return (methods || []).find((m) => /pix/i.test(m)) || "";
  return (methods || []).find((m) => p.includes(m.toLowerCase()) || m.toLowerCase().includes(p)) || "";
}

export const pctLabel = (n) => `${n > 0 ? "+" : ""}${String(n).replace(".", ",")}%`;
export const MAX_RECEIPT_PHOTOS = 3;

/* O que impede gravar, em frases curtas (mesmas regras do servidor). */
export function receiptProblems({ store, iso, totalN, discountN, rows }) {
  const out = [];
  if (!store.trim()) out.push("Informe o nome da loja.");
  if (!iso) out.push("Informe a data da compra (dd/mm/aaaa).");
  if (!(totalN > 0)) out.push("Informe o total pago.");
  if (Number.isNaN(discountN) || discountN < 0) out.push("Corrija o desconto.");
  if (!rows.length) out.push("A nota precisa de pelo menos um item.");
  rows.forEach((r, i) => {
    const name = r.name.trim();
    if (!name) out.push(`Item ${i + 1}: falta o nome.`);
    else if (!(r.qtyN > 0)) out.push(`"${name}": quantidade inválida.`);
    else if (!(r.totalN >= 0)) out.push(`"${name}": valor inválido.`);
  });
  return out;
}

/* Sem esta confirmação a folha só fechava: a pessoa não sabia se gravou nem
   onde a nota foi parar quando a compra é de outro mês. */
export function savedMessage(body, out, month) {
  const where = out?.month || String(body.date || "").slice(0, 7);
  let msg = `Nota de ${body.store.name} (${fmt(body.total)}) salva`;
  msg += out?.expenseCreated ? ` e lançada como gasto de ${monthLabel(where)}.` : ".";
  if (where && where !== month) msg += ` A compra é de ${monthLabel(where)}: a nota aparece nas notas desse mês.`;
  return msg;
}
