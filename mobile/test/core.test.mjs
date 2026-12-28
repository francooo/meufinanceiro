// Testes da logica pura de src/core (sem React Native): node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAmount } from "../src/core/amount.js";
import { amountToInput, fmt, formatDayMonth, monthName, setHideValues } from "../src/core/format.js";
import { buildDonut, buildUpcoming, sobraSummary, topCreditors } from "../src/core/home.js";

const nb = (s) => s.replace(/ /g, " ");

test("parseAmount le pt-BR, milhar sem virgula e decimal com ponto", () => {
  assert.equal(parseAmount("1.234,56"), 1234.56);
  assert.equal(parseAmount("7.000"), 7000);
  assert.equal(parseAmount("1.234.567"), 1234567);
  assert.equal(parseAmount("12.5"), 12.5);
  assert.equal(parseAmount("1234.56"), 1234.56);
  assert.equal(parseAmount("0,5"), 0.5);
  assert.ok(Number.isNaN(parseAmount("")));
  assert.ok(Number.isNaN(parseAmount("abc")));
});

test("amountToInput reabre o valor salvo sem ambiguidade", () => {
  assert.equal(amountToInput(1234.5), "1234,50");
  assert.equal(parseAmount(amountToInput(7.125)), 7.13);
  assert.equal(amountToInput(null), "");
  // ida e volta: o que o campo mostra volta ao mesmo numero
  for (const v of [0, 1.5, 7000, 1234.56]) assert.equal(parseAmount(amountToInput(v)), v);
});

test("fmt oculta valores com a flag e volta ao normal", () => {
  assert.equal(nb(fmt(1234.5)), "R$ 1.234,50");
  setHideValues(true);
  assert.equal(fmt(1234.5), "R$ ••••");
  setHideValues(false);
  assert.equal(nb(fmt(0)), "R$ 0,00");
});

test("datas curtas e nome do mes", () => {
  assert.equal(formatDayMonth("2026-10-05"), "05 out");
  assert.equal(formatDayMonth(null), "");
  assert.equal(monthName("2026-11-20"), "novembro");
  assert.equal(monthName("2026-03"), "março");
});

test("proximos 7 dias: vencidos no topo, pagos e distantes fora", () => {
  const today = "2026-10-20";
  const expenses = [
    { id: "a", description: "Luz", category: "Casa", value: 100, dueDate: "2026-10-18" },
    { id: "b", description: "Pago", category: "Casa", value: 50, dueDate: "2026-10-21", paidAt: "2026-10-19" },
    { id: "c", description: "Aluguel", category: "Moradia", value: 1800, dueDate: "2026-10-25" },
    { id: "d", description: "Longe", category: "Moradia", value: 10, dueDate: "2026-11-30" },
  ];
  const incomes = [
    { id: "i", source: "Salário", value: 9000, receiptDate: "2026-10-22", cltPjIncome: true },
    { id: "j", source: "Passado", value: 1, receiptDate: "2026-10-01" },
  ];
  const list = buildUpcoming(expenses, incomes, today);
  assert.deepEqual(list.map((x) => x.id), ["a", "i", "c"]);
  assert.equal(list[0].overdue, true);
  assert.equal(list[1].subtitle, "Recebimento · CLT/PJ");
});

test("rosca: 3 maiores + Outros, porcentagens somando 100", () => {
  const byCat = [
    { name: "A", value: 500 },
    { name: "B", value: 300 },
    { name: "C", value: 100 },
    { name: "D", value: 66 },
    { name: "E", value: 34 },
  ];
  const s = buildDonut(byCat, 1000);
  assert.deepEqual(s.map((x) => x.name), ["A", "B", "C", "Outros"]);
  assert.equal(s.reduce((a, x) => a + x.pct, 0), 100);
  assert.equal(s[3].value, 100);
  assert.deepEqual(buildDonut([], 0), []);
});

test("maiores credores somam por descricao", () => {
  const r = topCreditors([
    { description: "Banco", value: 100 },
    { description: "Loja", value: 300 },
    { description: "Banco", value: 250 },
  ]);
  assert.deepEqual(r, [
    { name: "Banco", value: 350 },
    { name: "Loja", value: 300 },
  ]);
});

test("sobra: porcentagem, barra limitada e frase", () => {
  assert.equal(sobraSummary(1000, 720).pct, 72);
  assert.equal(sobraSummary(1000, 720).tone, "ok");
  assert.equal(sobraSummary(1000, 1500).bar, 100);
  assert.equal(sobraSummary(1000, 1500).tone, "over");
  assert.equal(sobraSummary(0, 0).message, "Nenhum lançamento nesta carteira neste mês.");
  assert.equal(sobraSummary(0, 50).pct, 100);
});

/* ---------- compras parceladas (src/core/installments.js) ---------- */
import { buildInstallmentsView, expandParcels, installmentChanges, projectInstallments, summarizePurchase } from "../src/core/installments.js";

const tv = {
  group: "tv", description: "Televisão", paymentMethod: "Cartão X", total: 4, purchaseTotal: 1200,
  parcels: [
    { id: "a", month: "2030-12", number: 1, value: 300, paidAt: "2030-12-10" },
    { id: "b", month: "2031-01", number: 2, value: 300, paidAt: null },
  ],
};

test("parcelas: completa as que ainda não existem pelo calendário", () => {
  const all = expandParcels(tv);
  assert.deepEqual(all.map((p) => [p.number, p.month, p.exists]), [
    [1, "2030-12", true], [2, "2031-01", true], [3, "2031-02", false], [4, "2031-03", false],
  ]);
});

test("parcelas: resumo com falta pagar, parcela do mês e fim", () => {
  const s = summarizePurchase(tv, "2031-01");
  assert.equal(s.paidCount, 1);
  assert.equal(s.remainingCount, 3);
  assert.equal(s.remainingAmount, 900);
  assert.equal(s.currentNumber, 2);
  assert.equal(s.endMonth, "2031-03");
  assert.equal(s.nextOpen.month, "2031-01");
  assert.equal(s.done, false);
});

test("parcelas: projeção soma só o que está em aberto, por mês", () => {
  const p = projectInstallments([tv], "2030-12", 4);
  assert.deepEqual(p.map((m) => m.total), [0, 300, 300, 300]);
});

test("parcelas: visão separa quitadas e filtra por forma", () => {
  const paidJan = { ...tv, group: "x", total: 1, paymentMethod: "Pix", parcels: [{ id: "c", month: "2031-01", number: 1, value: 50, paidAt: "2031-01-01" }] };
  const v = buildInstallmentsView([tv, paidJan], { month: "2031-01" });
  assert.equal(v.active.length, 1);
  assert.equal(v.done.length, 1);
  assert.equal(v.committed, 900);
  assert.deepEqual(v.paymentMethods, ["Cartão X", "Pix"]);
  assert.equal(buildInstallmentsView([tv, paidJan], { month: "2031-01", paymentMethod: "Pix" }).active.length, 0);
});

test("parcelas: o mês aberto manda — só aparecem parcelas dele em diante", () => {
  /* Aberto dezembro: a compra que terminou em setembro não aparece, nem como
     quitada, mesmo com parcela antiga sem marcar como paga. */
  const sept = { group: "s", description: "Fone", total: 3, parcels: [
    { id: "s1", month: "2026-07", number: 1, value: 100, paidAt: "2026-07-05" },
    { id: "s2", month: "2026-08", number: 2, value: 100, paidAt: null },
    { id: "s3", month: "2026-09", number: 3, value: 100, paidAt: null },
  ] };
  /* Atravessa dezembro: a parcela de outubro esquecida sem pagar não entra no que falta. */
  const long = { group: "l", description: "Sofá", total: 6, parcels: [
    { id: "l1", month: "2026-10", number: 1, value: 200, paidAt: null },
    { id: "l2", month: "2026-11", number: 2, value: 200, paidAt: "2026-11-10" },
    { id: "l3", month: "2026-12", number: 3, value: 200, paidAt: null },
  ] };
  const dec = buildInstallmentsView([sept, long], { month: "2026-12" });
  assert.deepEqual(dec.active.map((p) => p.group), ["l"]);
  assert.equal(dec.done.length, 0);
  assert.equal(dec.active[0].currentNumber, 3);
  assert.equal(dec.active[0].remainingCount, 4);
  assert.equal(dec.committed, 800);
  assert.equal(dec.active[0].nextOpen.month, "2026-12");
  assert.equal(dec.projection[0].month, "2026-12");
  /* Aberto setembro: as duas aparecem, cada uma do seu jeito. */
  const set = buildInstallmentsView([sept, long], { month: "2026-09" });
  assert.deepEqual(set.active.map((p) => p.group).sort(), ["l", "s"]);
  assert.equal(set.active.find((p) => p.group === "s").remainingCount, 1);
});

test("parcelas: só pergunta o escopo quando há próximas e algo do escopo mudou", () => {
  const cur = { installmentGroup: "tv", installmentNumber: 2, installmentTotal: 4, description: "TV", value: 300, category: "Casa", paymentMethod: "Cartão X", note: "" };
  const data = { ...cur };
  assert.equal(installmentChanges(cur, data), null);
  assert.deepEqual(installmentChanges(cur, { ...data, value: 280 }), { value: 280 });
  assert.equal(installmentChanges({ ...cur, installmentNumber: 4 }, { ...data, value: 280 }), null);
  assert.equal(installmentChanges({ ...cur, installmentGroup: null }, { ...data, value: 280 }), null);
});

/* ---------- prioridade (src/core/gastos.js) ---------- */
import { byOrderThenValue } from "../src/core/gastos.js";

test("prioridade: pendente vem primeiro no grupo; paga volta à ordem normal", () => {
  const items = [
    { id: "a", value: 500, order: 0 },
    { id: "b", value: 100, order: 1, priority: true },
    { id: "c", value: 900, order: 2, priority: true, paidAt: "2030-12-01" },
  ];
  assert.deepEqual([...items].sort(byOrderThenValue).map((e) => e.id), ["b", "a", "c"]);
});

/* ---------- desejos por mês (src/core/checklist.js) ---------- */
import { doneDateForMonth, wishesForMonth } from "../src/core/checklist.js";

test("desejos: realizado aparece só no mês em que foi realizado", () => {
  const items = [
    { id: "a", title: "Bicicleta", value: 1900 },
    { id: "b", title: "Fone", value: 349, doneAt: "2030-11-20" },
    { id: "c", title: "Mala", value: 200, doneAt: "2030-10-02" },
  ];
  const nov = wishesForMonth(items, "2030-11");
  assert.deepEqual(nov.pending.map((w) => w.id), ["a"]);
  assert.deepEqual(nov.done.map((w) => w.id), ["b"]);
  assert.equal(nov.totalPending, 1900);
  const dec = wishesForMonth(items, "2030-12");
  assert.deepEqual(dec.pending.map((w) => w.id), ["a"]);
  assert.deepEqual(dec.done, []);
  assert.deepEqual(dec.history.map((h) => h.month), ["2030-11", "2030-10"]);
});

test("desejos: a data de realizado cai dentro do mês aberto", () => {
  assert.equal(doneDateForMonth("2030-11", "2030-11-15"), "2030-11-15");
  assert.equal(doneDateForMonth("2030-10", "2030-11-15"), "2030-10-31");
  assert.equal(doneDateForMonth("2031-02", "2030-11-15"), "2031-02-01");
});

/* ---------- lançamento novo e escopo de parcela (src/core/entry.js) ---------- */
import { buildNewEntry, hasNextParcels } from "../src/core/entry.js";

test("compra parcelada nova leva installmentGroup igual ao próprio id", () => {
  const e = buildNewEntry("expense", { description: "TV", value: 200, installmentTotal: 10, installmentNumber: 1 }, "g-1", "2030-01-01T00:00:00Z");
  assert.equal(e.id, "g-1");
  assert.equal(e.installmentGroup, "g-1");
  assert.equal(e.createdAt, "2030-01-01T00:00:00Z");
  assert.equal(buildNewEntry("expense", { description: "Luz", value: 90 }, "g-2").installmentGroup, undefined, "sem parcelas, sem grupo");
  assert.equal(buildNewEntry("income", { source: "X", value: 1, installmentTotal: 3 }, "g-3").installmentGroup, undefined, "só gasto");
});

test("escopo: só pergunta quando há parcelas seguintes", () => {
  assert.equal(hasNextParcels({ installmentGroup: "g", installmentNumber: 4, installmentTotal: 10 }), true);
  assert.equal(hasNextParcels({ installmentGroup: "g", installmentNumber: 10, installmentTotal: 10 }), false, "última parcela");
  assert.equal(hasNextParcels({ installmentNumber: 1, installmentTotal: 10 }), false, "sem grupo (app antigo)");
  assert.equal(hasNextParcels(null), false);
});

/* ---------- prioridade: filtro e "Próximos 7 dias" ---------- */
import { applyGastosFilters as applyF, buildGastosGrouped as groupG } from "../src/core/gastos.js";
import { buildUpcoming as upcoming } from "../src/core/home.js";

test("só prioridades é uma lente: não muda o total e inclui as já pagas", () => {
  const exp = [
    { id: "a", description: "Luz", category: "Moradia", value: 100, priority: true },
    { id: "b", description: "Água", category: "Moradia", value: 50 },
    { id: "c", description: "IPVA", category: "Impostos", value: 300, priority: true, paidAt: "2030-01-02" },
  ];
  const r = applyF(groupG(exp), { onlyPriority: true });
  const ids = r.grouped.flatMap((g) => g.items.map((e) => e.id)).sort();
  assert.deepEqual(ids, ["a", "c"]);
  assert.equal(r.visibleTotal, 450, "total do mês intacto");
  assert.equal(r.otherFiltersActive, false, "não troca o rótulo do total");
  const both = applyF(groupG(exp), { onlyPriority: true, hidePaid: true });
  assert.deepEqual(both.grouped.flatMap((g) => g.items.map((e) => e.id)), ["a"]);
});

test("próximos 7 dias: prioridade entra sem vencimento ou fora da semana, e vem primeiro", () => {
  const today = "2030-01-10";
  const exp = [
    { id: "venc", description: "Vencida", category: "Moradia", value: 1, dueDate: "2030-01-05" },
    { id: "semana", description: "Na semana", category: "Moradia", value: 1, dueDate: "2030-01-12" },
    { id: "pSemData", description: "Prioridade sem data", category: "Moradia", value: 1, priority: true },
    { id: "pLonge", description: "Prioridade longe", category: "Moradia", value: 1, priority: true, dueDate: "2030-02-20" },
    { id: "longe", description: "Longe", category: "Moradia", value: 1, dueDate: "2030-02-20" },
    { id: "pPaga", description: "Prioridade paga", category: "Moradia", value: 1, priority: true, paidAt: "2030-01-01" },
  ];
  const list = upcoming(exp, [], today, 10);
  assert.deepEqual(list.map((x) => x.id), ["pSemData", "pLonge", "venc", "semana"]);
  assert.equal(list[0].date, "", "sem vencimento: data vazia (a tela mostra —)");
  assert.equal(list[0].priority, true);
  assert.equal(list.find((x) => x.id === "venc").overdue, true);
});

/* ---------- formas de pagamento: ícone pela marca no nome ---------- */
import { paymentMethodMeta, PAYMENT_KIND_LABELS } from "../src/core/catalog.js";

test("forma de pagamento: ícone pela marca no nome, não por nome pessoal", () => {
  assert.equal(paymentMethodMeta("Pix").icon, "pix");
  assert.equal(paymentMethodMeta("PIX Itaú").icon, "pix");
  assert.equal(paymentMethodMeta("Apixaban").icon, "CreditCard", "pix só como palavra");
  assert.equal(paymentMethodMeta("Cartão Nubank da Ana").icon, "nubank");
  assert.equal(paymentMethodMeta("Sam's Club").icon, "samsclub");
  assert.equal(paymentMethodMeta("Cartão Sams").icon, "samsclub");
  assert.equal(paymentMethodMeta("Renner").icon, "Shirt");
  assert.equal(paymentMethodMeta("Cartão Inter").icon, "CreditCard");
  assert.equal(paymentMethodMeta(null).icon, "CreditCard");
  assert.deepEqual(Object.keys(PAYMENT_KIND_LABELS).sort(), ["card", "cash", "debit", "other", "pix"]);
});

/* ---------- assistente: proposta → objeto do formulário ---------- */
import { isActionable, toEntry } from "../src/core/proposal.js";

test("assistente: gasto proposto vira o mesmo objeto do formulário", () => {
  const e = toEntry({ action: "create_expense", data: { description: " Mercado ", value: 80, category: "Casa / Utilidades", paidWithCltPj: true, repeat: "installments", installmentTotal: 3, month: "2030-02" } });
  assert.equal(e.kind, "expense");
  assert.equal(e.month, "2030-02");
  assert.equal(e.data.description, "Mercado");
  assert.equal(e.data.paidWithCltPj, true);
  assert.equal(e.data.installmentTotal, 3);
  assert.equal(e.data.installmentNumber, 1);
  assert.equal(e.data.recurrent, false);
  assert.equal(e.data.priority, false);
});

test("assistente: ganho, desejo e listas", () => {
  assert.equal(toEntry({ action: "create_income", data: { source: "Freela", value: 300, cltPjIncome: true } }).data.cltPjIncome, true);
  const w = toEntry({ action: "create_list_item", data: { list: "wishlist", title: "Bike", value: 900 } });
  assert.deepEqual([w.kind, w.data.targetDate], ["wish", null]);
  assert.equal(toEntry({ action: "create_list_item", data: { list: "farmacia", title: "Dipirona" } }).kind, "farmacia");
  assert.equal(toEntry({ action: "create_list_item", data: { list: "mercado", title: "Leite" } }).data.quantity, null);
  assert.throws(() => toEntry({ action: "apagar_tudo", data: {} }));
});

test("assistente: só vira cartão sem pendências e com ação conhecida", () => {
  assert.equal(isActionable({ action: "create_expense", missing: [] }), true);
  assert.equal(isActionable({ action: "create_expense", missing: ["valor"] }), false);
  assert.equal(isActionable({ action: "outra", missing: [] }), false);
  assert.equal(isActionable(null), false);
});

/* ---------- mercado e farmácia também seguem o mês aberto ---------- */
test("lista de compras: comprado num mês não se repete no seguinte; não comprado continua", () => {
  const items = [
    { id: "leite", title: "Leite", value: 6 },
    { id: "pao", title: "Pão", value: 9, doneAt: "2030-11-20" },
    { id: "cafe", title: "Café", value: 25, doneAt: "2030-12-03" },
  ];
  const nov = wishesForMonth(items, "2030-11");
  assert.deepEqual(nov.pending.map((i) => i.id), ["leite"]);
  assert.deepEqual(nov.done.map((i) => i.id), ["pao"]);
  const dez = wishesForMonth(items, "2030-12");
  assert.deepEqual(dez.pending.map((i) => i.id), ["leite"], "o não comprado aparece de novo");
  assert.deepEqual(dez.done.map((i) => i.id), ["cafe"], "o pão de novembro não se repete");
  assert.deepEqual(dez.history.map((h) => h.month), ["2030-12", "2030-11"], "nada é apagado: fica no histórico");
  assert.equal(dez.totalPending, 6);
});

/* ---------- formas de pagamento no gasto ---------- */
import { expensePaymentMethods } from "../src/core/catalog.js";

test("formas: a seleção do gasto esconde as 'PAGO - ...' (só do fechamento do cartão)", () => {
  const extra = ["Cartão Zaffari", "PAGO - Cartão Sams", "PAGO - Fatura Shoppe", "Pagamento boleto"];
  assert.deepEqual(expensePaymentMethods(extra), ["Pix", "Cartão Zaffari", "Pagamento boleto"]);
  /* Editando um gasto que já usa uma delas, ela continua no campo. */
  assert.ok(expensePaymentMethods(extra, "PAGO - Cartão Sams").includes("PAGO - Cartão Sams"));
});

/* ---------- fechamento de cartão pago ---------- */
import { closingTotals } from "../src/core/group.js";

test("fechamento: o topo mostra o que falta; o pago fica à parte", () => {
  const items = [
    { id: "a", cardName: "Nubank", value: 1100, paidAt: "2026-12-09" },
    { id: "b", cardName: "Sams", value: 960, paidAt: null },
  ];
  assert.deepEqual(closingTotals(items), { total: 2060, paid: 1100, remaining: 960, paidCount: 1 });
  assert.equal(closingTotals(items.map((i) => ({ ...i, paidAt: "2026-12-09" }))).remaining, 0);
  assert.deepEqual(closingTotals([]), { total: 0, paid: 0, remaining: 0, paidCount: 0 });
});

/* ---------- calculadora que acompanha a navegacao ---------- */
import { selKey, selectionLabel, selectionStats, toggleKey } from "../src/core/selection.js";

test("calculadora: item de outro mes continua somado pelo valor do retrato", () => {
  let sel = new Map();
  sel = toggleKey(sel, "expense", "e1", "2026-12", 100);
  sel = toggleKey(sel, "closing", "c1", "2026-12", 1100);
  // trocou para janeiro: dezembro nao esta carregado
  sel = toggleKey(sel, "income", "i1", "2027-01", 500);
  const st = selectionStats(sel, [["expense", []], ["income", [{ id: "i1", value: 500 }]], ["closing", []]], "2027-01");
  assert.equal(st.count, 3);
  assert.equal(st.outflow, 1200);
  assert.equal(st.inflow, 500);
  assert.equal(st.months, 2);
  assert.ok(st.mixed);
  assert.equal(selectionLabel(st), "3 itens · 1 gasto · 1 ganho · 1 fechamento · 2 meses");
});

test("calculadora: no mes aberto vale o valor vivo; item excluido sai da conta", () => {
  let sel = toggleKey(new Map(), "expense", "e1", "2026-12", 100);
  sel = toggleKey(sel, "expense", "e2", "2026-12", 50);
  const st = selectionStats(sel, [["expense", [{ id: "e1", value: 130 }]]], "2026-12");
  assert.equal(st.count, 1);
  assert.equal(st.outflow, 130);
  assert.equal(st.months, 1);
  assert.equal(selectionLabel(st), "1 gasto");
});

test("calculadora: parcela marcada em Parcelados e em Gastos e o mesmo item", () => {
  // Parcelados usa a chave do gasto da parcela; marcar de novo desmarca
  let sel = toggleKey(new Map(), "expense", "p3", "2026-12", 200);
  assert.ok(sel.has(selKey("expense", "p3", "2026-12")));
  sel = toggleKey(sel, "expense", "p3", "2026-12", 200);
  assert.equal(sel.size, 0);
  // o mesmo id em outro mes e outra chave
  assert.notEqual(selKey("expense", "p3", "2026-12"), selKey("expense", "p3", "2027-01"));
});

test("calculadora: cartao e fechamento somam como saida; globais ignoram o mes", () => {
  let sel = toggleKey(new Map(), "card", "k1", "2026-12", 800);
  sel = toggleKey(sel, "serasa", "s1", "2026-12", 300);
  assert.ok(sel.has("serasa:s1")); // global: sem mes na chave
  const st = selectionStats(sel, [["card", [{ id: "k1", value: 800 }]], ["serasa", [{ id: "s1", value: 300 }]]], "2027-01");
  // cartao de dezembro vem do retrato; a divida e global, valor vivo
  assert.equal(st.outflow, 1100);
  assert.equal(st.inflow, 0);
  assert.equal(st.months, 1);
  assert.equal(selectionLabel(st), "2 itens · 1 cartão · 1 dívida");
});

import { budgetState, cartTotals, formatQty, formatSize, itemTotal, listsOfKind, unitPrice } from "../src/core/shopping.js";

test("compras: total do carrinho, o que falta e item sem preço", () => {
  const t = cartTotals([
    { id: "a", qty: 2, unit: "un", shelfPrice: 5, inCartAt: "2025-03-01" },
    { id: "b", qty: 1.2, unit: "kg", shelfPrice: 95.5, inCartAt: "2025-03-01" },
    { id: "c", qty: 3, value: 4 },
    { id: "d", title: "Sal" },
    { id: "e", value: 50, doneAt: "2025-02-01" },
  ]);
  assert.deepEqual(t, { inCart: 105.5, inCartCount: 2, missingEstimate: 12, missingCount: 2, unpriced: 1, projected: 117.5 });
  assert.equal(itemTotal({ qty: 3, unit: "pct", shelfPrice: 2.5 }), 7.5);
});

test("compras: orçamento avisa a partir de 90% e ao estourar", () => {
  assert.equal(budgetState(100, null), null);
  assert.equal(budgetState(179.99, 200), "ok");
  assert.equal(budgetState(180, 200), "alerta");
  assert.equal(budgetState(200, 200), "alerta");
  assert.equal(budgetState(200.01, 200), "estourou");
});

test("compras: comparador por kg, L e unidade", () => {
  assert.deepEqual(unitPrice(10, 500, "g"), { value: 20, per: "kg" });
  assert.deepEqual(unitPrice(8, 1, "kg"), { value: 8, per: "kg" });
  assert.deepEqual(unitPrice(4.5, 500, "g"), { value: 9, per: "kg" });
  assert.deepEqual(unitPrice(9, 2, "l"), { value: 4.5, per: "L" });
  assert.deepEqual(unitPrice(3, 350, "ml"), { value: 8.57, per: "L" });
  assert.deepEqual(unitPrice(12, 6, "un"), { value: 2, per: "un" });
  assert.equal(unitPrice(10, 0, "kg"), null);
  assert.equal(unitPrice(null, 1, "kg"), null);
});

test("compras: quantidade e tamanho por extenso", () => {
  assert.equal(formatQty(2, "un"), "2 un");
  assert.equal(formatQty(1.5, "kg"), "1,5 kg");
  assert.equal(formatQty(2, "l"), "2 L");
  assert.equal(formatQty(null, null, "pacote grande"), "pacote grande");
  assert.equal(formatQty(null, null), "");
  assert.equal(formatSize(500, "g"), "500 g");
});

test("compras: seletor mostra a padrão primeiro e esconde arquivadas", () => {
  const lists = [
    { id: "l-2", kind: "mercado", name: "Churrasco" },
    { id: "default-mercado", kind: "mercado", name: "Mercado" },
    { id: "l-3", kind: "mercado", name: "Antiga", archivedAt: "2025-01-01" },
    { id: "default-farmacia", kind: "farmacia", name: "Farmácia" },
  ];
  assert.deepEqual(listsOfKind(lists, "mercado").map((l) => l.id), ["default-mercado", "l-2"]);
});

import { checkTotals as rcCheck, matchListItems as rcMatch, guessPayment, pctLabel, receiptProblems, savedMessage } from "../src/core/receipts.js";

test("nota fiscal: soma × total, itens da lista e forma de pagamento", () => {
  assert.deepEqual(rcCheck([{ total: 11 }, { total: 29.9 }], 0.9, 40), { itemsSum: 40.9, expected: 40, diff: 0, matches: true });
  assert.equal(rcCheck([{ total: 10 }], 0, 12).matches, false);
  assert.equal(rcCheck([{ total: 10 }], 0, NaN).diff, null);
  assert.deepEqual(
    rcMatch([{ name: "Leite integral 1 L", description: "LTE INTEG 1L" }], [{ id: "a", title: "leite" }, { id: "b", title: "Café" }, { id: "c", title: "Leite", doneAt: "2025-01-01" }]),
    ["a"]
  );
  assert.equal(guessPayment("PIX", ["Dinheiro", "Pix"]), "Pix");
  assert.equal(guessPayment("", ["Pix"]), "");
  assert.equal(pctLabel(2.5), "+2,5%");
  assert.equal(pctLabel(-1), "-1%");
});

test("despensa: textos do status e lista de destino", async () => {
  const { pantryStatusLabel, pantryDetail, pantryTargetList } = await import("../src/core/pantry.js");
  assert.equal(pantryStatusLabel({ status: "soon", daysLeft: 1 }), "Acaba em ~1 dia");
  assert.equal(pantryStatusLabel({ status: "ok", daysLeft: 9 }), "Acaba em ~9 dias");
  assert.equal(pantryStatusLabel({ status: "out", mark: null }), "Deve ter acabado");
  assert.equal(pantryStatusLabel({ status: "out", mark: "out" }), "Acabou");
  assert.equal(pantryStatusLabel({ status: "new" }), "Comprado 1 vez");
  assert.match(pantryDetail({ cycleDays: 30, lastBought: "2026-12-01" }, (d) => d), /a cada ~30 dias · última compra em 2026-12-01/);
  const lists = [
    { id: "x", kind: "farmacia", householdId: "h1" },
    { id: "y", kind: "mercado", householdId: "h1", archivedAt: "2026-12-01" },
    { id: "z", kind: "mercado", householdId: "h1" },
  ];
  assert.equal(pantryTargetList(lists, null), "default-mercado");
  assert.equal(pantryTargetList(lists, "h1"), "z");
  assert.equal(pantryTargetList(lists, "h2"), null);
});

import { catMeta, serasaCatMeta, categoryOptions, allCategories, isCardsCategory, checkoutCategoryFor, knownCategoryNames, setCategoryRegistry } from "../src/core/catalog.js";

test("categorias: sem cadastro valem as fixas; com cadastro, cor, ordem, arquivadas e papel do cartão", () => {
  setCategoryRegistry(null);
  assert.equal(catMeta("Moradia").icon, "Home");
  assert.equal(isCardsCategory("Cartões / Financeiro"), true);
  assert.equal(checkoutCategoryFor("farmacia"), "Saúde");
  assert.equal(allCategories(["Pet"]).at(-1), "Pet");

  setCategoryRegistry([
    { id: "c1", scope: "expense", name: "Pet", color: "#2F9E44", icon: "PawPrint", archived: false },
    { id: "default-moradia", scope: "expense", name: "Casa própria", color: "#2E7D6B", icon: "Home", archived: false },
    { id: "default-cartoes", scope: "expense", name: "Cartões", color: "#D6493B", icon: "CreditCard", archived: false, role: "cards" },
    { id: "default-casa", scope: "expense", name: "Utilidades", color: "#E8873C", icon: "Lightbulb", archived: false },
    { id: "default-saude", scope: "expense", name: "Saúde", color: "#C65D7B", icon: "HeartPulse", archived: true },
    { id: "d1", scope: "debt", name: "Crediário", color: "#7A5AF8", icon: "FileText", archived: false },
  ]);
  try {
    assert.equal(catMeta("Pet").icon, "PawPrint");
    assert.equal(catMeta("Inexistente").icon, "Tag");
    assert.equal(serasaCatMeta("Crediário").color, "#7A5AF8");
    // arquivada fica fora; solta de extra entra; o valor atual entra mesmo arquivado
    assert.deepEqual(allCategories(["Saúde", "Viagem"]), ["Pet", "Casa própria", "Cartões", "Utilidades", "Viagem"]);
    assert.ok(categoryOptions("expense", [], "Saúde").some((c) => c.name === "Saúde"));
    assert.deepEqual(categoryOptions("debt").map((c) => c.name), ["Crediário"]);
    assert.ok(knownCategoryNames("expense").has("Saúde"));
    // o cartão segue o papel, não o nome
    assert.equal(isCardsCategory("Cartões"), true);
    assert.equal(isCardsCategory("Cartões / Financeiro"), false);
    // renomeada segue pelo id; arquivada cai na primeira ativa
    assert.equal(checkoutCategoryFor("mercado"), "Utilidades");
    assert.equal(checkoutCategoryFor("farmacia"), "Pet");
  } finally {
    setCategoryRegistry(null);
  }
});

test("nota fiscal: o Salvar diz o que falta em vez de ficar mudo", () => {
  const ok = { store: "Zafferi", iso: "2026-12-24", totalN: 10, discountN: 0, rows: [{ name: "Leite", qtyN: 1, totalN: 10 }] };
  assert.deepEqual(receiptProblems(ok), []);
  const bad = receiptProblems({ store: " ", iso: null, totalN: NaN, discountN: -1, rows: [{ name: "", qtyN: 1, totalN: 1 }, { name: "Pão", qtyN: 0, totalN: 1 }, { name: "Café", qtyN: 1, totalN: NaN }] });
  assert.deepEqual(bad, [
    "Informe o nome da loja.",
    "Informe a data da compra (dd/mm/aaaa).",
    "Informe o total pago.",
    "Corrija o desconto.",
    "Item 1: falta o nome.",
    '"Pão": quantidade inválida.',
    '"Café": valor inválido.',
  ]);
  assert.deepEqual(receiptProblems({ ...ok, rows: [] }), ["A nota precisa de pelo menos um item."]);
});

test("nota fiscal: a confirmação diz o mês quando a compra é de outro mês", () => {
  const body = { store: { name: "Zafferi" }, total: 351.39, date: "2026-11-30" };
  const other = savedMessage(body, { month: "2026-11", expenseCreated: true }, "2026-12");
  assert.match(other, /Zafferi/);
  assert.match(other, /lançada como gasto/);
  assert.match(other, /aparece nas notas desse mês/);
  const same = savedMessage({ ...body, date: "2026-12-24" }, { month: "2026-12", expenseCreated: false }, "2026-12");
  assert.doesNotMatch(same, /gasto|desse mês/);
});

import * as W from "../src/core/wallets.js";

test("carteiras: lançamento antigo cai nas padrão; walletFields espelha as booleanas", () => {
  W.setWalletRegistry(null);
  assert.deepEqual(W.walletIdsOf({ paidWithCltPj: true, paidWithVoucher: true }, "expense"), ["default-cltpj", "default-va"]);
  assert.deepEqual(W.walletIdsOf({ voucherIncome: true }, "income"), ["default-va"]);
  assert.deepEqual(W.walletIdsOf({ walletIds: ["w1"], paidWithCltPj: true }, "expense"), ["w1"]);
  assert.deepEqual(W.walletFields(["w1", "default-va"], "expense"), { walletIds: ["w1", "default-va"], paidWithCltPj: false, paidWithVoucher: true });
  assert.deepEqual(W.walletFields([], "income"), { walletIds: [], cltPjIncome: false, voucherIncome: false });
});

test("carteiras: totais por carteira ativa, nomes na ordem do cadastro, arquivada some da Sobra", () => {
  W.setWalletRegistry([
    { id: "default-cltpj", name: "CLT/PJ", color: "#000000", icon: "Briefcase", archived: false },
    { id: "w-freela", name: "Freela", color: "#000000", icon: "Laptop", archived: false },
    { id: "default-va", name: "Vale-alimentação", color: "#000000", icon: "Utensils", archived: true },
  ]);
  const incomes = [{ value: 5000, cltPjIncome: true }, { value: 800, walletIds: ["w-freela"] }, { value: 600, voucherIncome: true }];
  const expenses = [{ value: 100, walletIds: ["w-freela", "default-cltpj"] }, { value: 50, paidWithCltPj: true }];
  assert.deepEqual(W.walletTotals(incomes, expenses).map((w) => [w.id, w.recebido, w.gasto]), [
    ["default-cltpj", 5000, 150],
    ["w-freela", 800, 100],
  ]);
  assert.deepEqual(W.walletNames({ walletIds: ["w-freela", "default-cltpj"] }, "expense"), ["CLT/PJ", "Freela"]);
  assert.deepEqual(W.walletNames({ walletIds: ["sumiu"] }, "expense"), ["Carteira removida"]);
  // seletor: ativas + a arquivada que o lançamento já usa
  assert.deepEqual(W.walletOptions(["default-va"]).map((w) => w.id), ["default-cltpj", "w-freela", "default-va"]);
  assert.equal(W.walletPrefId("va"), "default-va");
  assert.equal(W.walletPrefId("cltPj"), "default-cltpj");
  assert.equal(W.walletPrefId("w-freela"), "w-freela");
  W.setWalletRegistry(null);
});

test("tipos de lista: abas, nome e ícone, e a categoria sugerida ao finalizar", async () => {
  const L = await import("../src/core/listTypes.js");
  const C = await import("../src/core/catalog.js");
  const types = [
    { id: "t-pet", name: "Pet shop", color: "#2F9E44", icon: "PawPrint", categoryId: "default-lazer", archived: false, mine: true },
    { id: "t-old", name: "Antigo", color: "#000000", icon: "Gift", categoryId: null, archived: true, mine: true },
    { id: "t-casa", name: "Obra da Ana", color: "#000000", icon: "Hammer", categoryId: null, archived: false, mine: false },
    { id: "t-sem", name: "Sem lista", color: "#000000", icon: "Gift", categoryId: null, archived: false, mine: false },
  ];
  const lists = [{ id: "l1", kind: "t-casa", archivedAt: null }, { id: "l2", kind: "t-sem", archivedAt: "2025-01-01" }];
  // ativos da pessoa + os da casa que têm lista visível
  assert.deepEqual(L.customTabs(types, lists).map((t) => t.id), ["t-pet", "t-casa"]);
  assert.equal(L.tabOfKind("mercado"), "mercado");
  assert.equal(L.tabOfKind("t-pet"), "lista:t-pet");
  assert.equal(L.kindOfTab("lista:t-pet"), "t-pet");
  assert.equal(L.isListTab("farmacia"), true);
  assert.equal(L.isListTab("desejos"), false);
  assert.equal(L.kindMeta("t-pet", types).name, "Pet shop");
  assert.equal(L.kindMeta("farmacia", types).name, "Farmácia");
  assert.equal(L.kindMeta("sumiu", types).name, "Outras listas");
  assert.equal(L.reservedListTypeName(" farmácia "), true);

  L.setListTypeRegistry(types);
  C.setCategoryRegistry([
    { id: "default-casa", scope: "expense", name: "Casa / Utilidades", archived: false },
    { id: "default-saude", scope: "expense", name: "Saúde", archived: false },
    { id: "default-lazer", scope: "expense", name: "Lazer / Hobbies", archived: false },
  ]);
  assert.equal(C.checkoutCategoryFor("t-pet"), "Lazer / Hobbies");
  assert.equal(C.checkoutCategoryFor("t-casa"), "Casa / Utilidades"); // sem sugestão: a do Mercado
  assert.equal(C.checkoutCategoryFor("farmacia"), "Saúde");
  L.setListTypeRegistry([]);
  C.setCategoryRegistry(null);
});

import { receiptQty, purchaseLine, cheapestTag } from "../src/core/receipts.js";
import { fmt as fmtBRL } from "../src/core/format.js";

test("preços: quantidade, linha da compra e tag de mais barato", () => {
  assert.equal(receiptQty(0.098, "kg"), "98 g");
  assert.equal(receiptQty(1.5, "kg"), "1,5 kg");
  assert.equal(receiptQty(3, "un"), "3 un");
  assert.equal(receiptQty(0.35, "l"), "350 ml");
  assert.equal(receiptQty(null, "un"), "");
  assert.equal(
    purchaseLine({ total: 7.54, qty: 0.098, unit: "kg", unitPrice: 76.94, pieces: 6, piecePrice: 1.26 }),
    `Pago ${fmtBRL(7.54)} · 98 g a ${fmtBRL(76.94)}/kg · 6 peças (${fmtBRL(1.26)}/peça)`
  );
  assert.equal(purchaseLine({ total: 30.95, qty: 3, unit: "un", unitPrice: 10.32 }), `Pago ${fmtBRL(30.95)} · 3 un a ${fmtBRL(10.32)}/un`);
  const p = { cheapest: { store: "B", unitPrice: 5, savingPct: 9.09 }, byStore: [{ store: "B", unitPrice: 5 }, { store: "A", unitPrice: 5.5 }] };
  assert.deepEqual(cheapestTag(p, ""), { good: true, text: "Mais barato: B · −9,09%" });
  assert.deepEqual(cheapestTag(p, "B"), { good: true, text: "Mais barato aqui" });
  assert.deepEqual(cheapestTag(p, "A"), { good: false, text: `${fmtBRL(0.5)} mais caro que em B` });
  assert.equal(cheapestTag({ cheapest: null }, ""), null);
});

test("categoria da nota e do Finalizar compra: Mercado em Alimentação, pelo id", () => {
  setCategoryRegistry(null);
  assert.equal(checkoutCategoryFor("mercado"), "Alimentação");
  const base = [
    { id: "default-casa", scope: "expense", name: "Casa / Utilidades", archived: false },
    { id: "default-saude", scope: "expense", name: "Saúde", archived: false },
  ];
  try {
    setCategoryRegistry([...base, { id: "default-alimentacao", scope: "expense", name: "Comida", archived: false }]);
    assert.equal(checkoutCategoryFor("mercado"), "Comida", "renomeada segue o id");
    assert.equal(checkoutCategoryFor("farmacia"), "Saúde");
    setCategoryRegistry([...base, { id: "default-alimentacao", scope: "expense", name: "Alimentação", archived: true }]);
    assert.equal(checkoutCategoryFor("mercado"), "Casa / Utilidades", "arquivada cai em Casa");
  } finally {
    setCategoryRegistry(null);
  }
});

import { cnpjDigits, formatCnpj, renamedItems } from "../src/core/receipts.js";

test("formatCnpj aplica a máscara enquanto digita e cnpjDigits limpa", () => {
  assert.equal(formatCnpj("12"), "12");
  assert.equal(formatCnpj("12345"), "12.345");
  assert.equal(formatCnpj("123456789"), "12.345.678/9");
  assert.equal(formatCnpj("12345678000195"), "12.345.678/0001-95");
  assert.equal(formatCnpj("12.345.678/0001-95999"), "12.345.678/0001-95");
  assert.equal(cnpjDigits("12.345.678/0001-95"), "12345678000195");
  assert.equal(formatCnpj(""), "");
});

test("renamedItems manda só os nomes mudados e acusa nome vazio", () => {
  const items = [
    { idx: 0, name: "Leite Integral 1L", description: "LEITE INT 1L" },
    { idx: 1, name: "Arroz 5kg", description: "ARROZ" },
  ];
  assert.deepEqual(renamedItems(items, { 0: "Leite Integral 1L", 1: " Arroz Tipo 1 5kg " }), { items: [{ idx: 1, name: "Arroz Tipo 1 5kg" }], blank: false });
  assert.equal(renamedItems(items, { 0: "  ", 1: "Arroz 5kg" }).blank, true);
});
