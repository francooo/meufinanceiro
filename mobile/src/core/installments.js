/* Compras parceladas (visão "Parcelados" e "esta e as próximas").
   Espelho em src/web/lib/installments.js: mudou aqui, muda lá.

   Uma compra vem do servidor (GET /api/installments) como
   { group, description, category, paymentMethod, total, purchaseTotal,
     parcels: [{ id, month, number, value, paidAt, dueDate }] }
   Só existem as parcelas dos meses já criados; as outras são calculadas a partir
   da primeira conhecida, com o número seguindo o calendário. */

const pad = (n) => String(n).padStart(2, "0");

export function addMonthsKey(month, k) {
  const [y, m] = String(month).split("-").map(Number);
  const d = new Date(y, m - 1 + k, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function monthDiff(a, b) {
  const [ya, ma] = String(a).split("-").map(Number);
  const [yb, mb] = String(b).split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

export const monthKeyOf = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;

/* As parcelas 1..total da compra, cada uma com mês, valor e se está paga.
   As que ainda não existem (mês não criado) usam o valor da última conhecida. */
export function expandParcels(purchase) {
  const known = [...(purchase.parcels || [])].sort((a, b) => a.number - b.number);
  if (known.length === 0 || !purchase.total) return [];
  const base = known[0];
  const lastValue = known[known.length - 1].value;
  const byNumber = new Map(known.map((p) => [p.number, p]));
  const out = [];
  for (let n = 1; n <= purchase.total; n++) {
    const p = byNumber.get(n);
    out.push({
      number: n,
      month: p ? p.month : addMonthsKey(base.month, n - base.number),
      value: p ? Number(p.value) || 0 : Number(lastValue) || 0,
      paid: !!p?.paidAt,
      exists: !!p,
      id: p?.id || null,
      dueDate: p?.dueDate || null,
    });
  }
  return out;
}

/* Resumo de uma compra para a lista: "4 de 10", falta pagar, termina em.
   `month` é o mês ABERTO na tela: o que falta conta só as parcelas dele em
   diante — parcela de mês anterior, paga ou não, já ficou para trás. */
export function summarizePurchase(purchase, month = monthKeyOf()) {
  const all = expandParcels(purchase);
  const total = purchase.total || all.length;
  const paidCount = all.filter((p) => p.paid).length;
  const open = all.filter((p) => !p.paid && p.month >= month);
  const current = all.find((p) => p.month === month) || null;
  const nextOpen = open[0] || null;
  const value = all.length ? all[all.length - 1].value : 0;
  return {
    group: purchase.group,
    description: purchase.description,
    category: purchase.category,
    paymentMethod: purchase.paymentMethod,
    total,
    value,
    purchaseTotal: purchase.purchaseTotal ?? value * total,
    paidCount,
    remainingCount: open.length,
    remainingAmount: open.reduce((s, p) => s + p.value, 0),
    currentNumber: current ? current.number : null,
    /* Parcela do mes aberto, para a calculadora: ela E a linha de gasto. */
    currentId: current?.id || null,
    currentValue: current ? current.value : 0,
    currentPaid: current ? current.paid : false,
    firstMonth: all[0]?.month || null,
    endMonth: all[all.length - 1]?.month || null,
    nextOpen,
    done: open.length === 0,
  };
}

/* Quanto as parcelas em aberto pesam em cada um dos próximos `count` meses. */
export function projectInstallments(purchases, fromMonth = monthKeyOf(), count = 6) {
  const months = Array.from({ length: count }, (_, i) => addMonthsKey(fromMonth, i));
  const totals = new Map(months.map((m) => [m, 0]));
  for (const purchase of purchases) {
    for (const p of expandParcels(purchase)) {
      if (!p.paid && totals.has(p.month)) totals.set(p.month, totals.get(p.month) + p.value);
    }
  }
  return months.map((month) => ({ month, total: totals.get(month) }));
}

/* Lista da visão Parcelados a partir do mês ABERTO: só entram as compras com
   parcela desse mês em diante (a que terminou antes não aparece). Em andamento
   (as que terminam antes primeiro) e quitadas (tudo pago do mês em diante). */
export function buildInstallmentsView(purchases, { month = monthKeyOf(), paymentMethod = "" } = {}) {
  const filtered = paymentMethod ? purchases.filter((p) => (p.paymentMethod || "") === paymentMethod) : purchases;
  const summaries = filtered.map((p) => summarizePurchase(p, month)).filter((s) => s.endMonth && s.endMonth >= month);
  const active = summaries.filter((s) => !s.done).sort((a, b) => (a.endMonth < b.endMonth ? -1 : a.endMonth > b.endMonth ? 1 : 0));
  const done = summaries.filter((s) => s.done).sort((a, b) => (a.endMonth < b.endMonth ? 1 : -1));
  return {
    active,
    done,
    committed: active.reduce((s, p) => s + p.remainingAmount, 0),
    projection: projectInstallments(filtered, month),
    paymentMethods: [...new Set(purchases.map((p) => p.paymentMethod).filter(Boolean))].sort(),
  };
}

const SCOPED_FIELDS = ["description", "value", "category", "paymentMethod", "note"];

/* Editar uma parcela que tem próximas: o que mudou entre o gasto e o formulário
   (só os campos que "esta e as próximas" aplica), ou null quando nada disso mudou
   ou não há próximas — aí o app salva direto, sem perguntar. */
export function installmentChanges(current, data) {
  if (!current?.installmentGroup || !current.installmentTotal || !data?.installmentTotal) return null;
  if (!(current.installmentNumber < current.installmentTotal)) return null;
  const changes = {};
  for (const key of SCOPED_FIELDS) {
    const before = key === "value" ? Number(current[key]) || 0 : current[key] || "";
    const after = key === "value" ? Number(data[key]) || 0 : data[key] || "";
    if (before !== after) changes[key] = data[key] ?? null;
  }
  return Object.keys(changes).length ? changes : null;
}
