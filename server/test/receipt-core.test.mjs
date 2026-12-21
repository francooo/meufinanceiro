// Nota fiscal por foto: regras puras (sem banco, sem IA).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeReceipt, extractJson, stripCpf, checkTotals, receiptProblem, receiptRows, buildPriceHistory,
  matchListItems, normalizeProductName,
} from "../receipt-core.js";

const KEY = "35241212345678000190650010000123451000123456";

test("extrai o JSON mesmo embrulhado em texto ou raciocínio", () => {
  assert.deepEqual(extractJson('```json\n{"total": 10}\n```'), { total: 10 });
  assert.deepEqual(extractJson('<think>pensando {x}</think> {"a":1}'), { a: 1 });
  assert.equal(extractJson("não é json"), null);
  assert.equal(extractJson('{"quebrado": '), null);
  assert.equal(extractJson(null), null);
});

test("nota lida: campos limpos, soma confere com o total", () => {
  const r = sanitizeReceipt({
    store: { name: "Supermercado Bom Preço", cnpj: "12.345.678/0001-90" },
    date: "2026-12-20",
    time: "18:42",
    accessKey: KEY.replace(/(\d{4})/g, "$1 "),
    items: [
      { description: "LTE INTEG ITALAC 1L", name: "Leite integral Italac 1 L", qty: 2, unit: "UN", unitPrice: "5,49", total: "10,98" },
      { description: "PICANHA BOV KG", name: "Picanha bovina", qty: 1.234, unit: "kg", unitPrice: 79.9, total: 98.6 },
      { description: "", name: "", total: 3 },
    ],
    discount: 1.58,
    total: 108,
    paymentMethod: "Cartão de crédito",
    extra: "ignorado",
  });
  assert.equal(r.store.name, "Supermercado Bom Preço");
  assert.equal(r.store.cnpj, "12345678000190");
  assert.equal(r.accessKey, KEY);
  assert.equal(r.items.length, 2, "linha sem nome cai fora");
  assert.equal(r.items[0].unit, "un");
  assert.equal(r.items[0].unitPrice, 5.49);
  assert.equal(r.items[1].doubtful, false, "1,234 × 79,90 = 98,60");
  assert.deepEqual(r.check, { itemsSum: 109.58, expected: 108, diff: 0, matches: true });
  assert.equal("extra" in r, false);
});

test("soma que não bate e linha que não fecha ficam marcadas", () => {
  const r = sanitizeReceipt({ items: [{ name: "Arroz", qty: 2, unitPrice: 10, total: 25 }], total: 30, date: "2026-13-01" });
  assert.equal(r.items[0].doubtful, true);
  assert.equal(r.check.matches, false);
  assert.equal(r.check.diff, -5);
  assert.equal(r.date, null, "data impossível vira nula");
  assert.equal(r.accessKey, null);
});

test("faltando preço ou total, um sai do outro", () => {
  const r = sanitizeReceipt({ items: [{ name: "Pão", qty: 4, unitPrice: 0.75 }, { name: "Café", qty: 2, total: 30 }] });
  assert.equal(r.items[0].total, 3);
  assert.equal(r.items[1].unitPrice, 15);
});

test("CPF do consumidor nunca passa", () => {
  assert.equal(stripCpf("CONSUMIDOR CPF: 123.456.789-09"), "CONSUMIDOR");
  assert.equal(stripCpf("Leite 12345678909 1L"), "Leite  1L");
  const r = sanitizeReceipt({ store: { name: "Mercado X CPF 123.456.789-09" }, items: [{ name: "Leite", total: 5 }] });
  assert.equal(r.store.name, "Mercado X");
});

test("checkTotals sem total impresso não confere", () => {
  assert.equal(checkTotals([{ total: 5 }], 0, null).matches, false);
});

test("validação do que a pessoa confirma", () => {
  const ok = { store: { name: "Loja" }, date: "2026-12-20", total: 10, items: [{ name: "A", total: 10 }] };
  assert.equal(receiptProblem(ok), null);
  assert.equal(receiptProblem({ ...ok, store: { name: " " } }), "Nome da loja obrigatório.");
  assert.equal(receiptProblem({ ...ok, date: "20/12/2026" }), "Data inválida. Use AAAA-MM-DD.");
  assert.equal(receiptProblem({ ...ok, total: 0 }), "Total inválido.");
  assert.equal(receiptProblem({ ...ok, items: [] }), "A nota precisa de pelo menos um item.");
  assert.equal(receiptProblem({ ...ok, items: [{ name: "A", total: -1 }] }), 'Valor inválido em "A".');
  assert.equal(receiptProblem({ ...ok, kind: "padaria" }), "Tipo inválido.");
  const rows = receiptRows({ ...ok, items: [{ name: "Leite Integral", qty: 2, total: 10 }] });
  assert.equal(rows.items[0].unitPrice, 5);
  assert.equal(rows.items[0].normName, "leite integral");
  assert.equal(rows.kind, "mercado");
});

test("histórico: agrupa por produto, último preço, mín/máx e variação", () => {
  const rows = [
    { normName: "leite integral", name: "Leite integral", unit: "un", unitPrice: "5.99", store: "B", date: "2026-12-20" },
    { normName: "leite integral", name: "Leite integral", unit: "un", unitPrice: "4.99", store: "A", date: "2026-10-01" },
    { normName: "arroz", name: "Arroz", unit: "un", unitPrice: "25", store: "A", date: "2026-11-15" },
  ];
  const out = buildPriceHistory(rows);
  assert.deepEqual(out.map((p) => p.key), ["leite integral", "arroz"]);
  const leite = out[0];
  assert.equal(leite.last.unitPrice, 5.99);
  assert.equal(leite.last.store, "B");
  assert.equal(leite.min, 4.99);
  assert.equal(leite.max, 5.99);
  assert.equal(leite.stores, 2);
  assert.equal(leite.change, 20.04);
  assert.equal(out[1].change, null);
});

test("itens da lista que aparecem na nota", () => {
  const receipt = [{ name: "Leite integral Italac 1 L", description: "LTE INTEG ITALAC 1L" }, { name: "Café Pilão 500 g", description: "CAFE PILAO" }];
  const list = [
    { id: "1", title: "Leite" },
    { id: "2", title: "Café" },
    { id: "3", title: "Arroz" },
    { id: "4", title: "Leite", doneAt: "2026-12-01" },
    { id: "5", title: "pão" },
  ];
  assert.deepEqual(matchListItems(receipt, list), ["1", "2"]);
  assert.equal(normalizeProductName("Café  Pilão-500g"), "cafe pilao 500g");
});
