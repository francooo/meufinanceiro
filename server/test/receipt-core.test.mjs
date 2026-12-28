// Nota fiscal por foto: regras puras (sem banco, sem IA).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeReceipt, extractJson, stripCpf, checkTotals, receiptProblem, receiptRows, buildPriceHistory, validCnpj, parseAccessKey, checkReceiptIds, storeKeyOf, storeLabels, productSimilarity, suggestNames, suggestStore, duplicatePairs, productMatchKey, resolveKey, linkMap, storeRanking, priceReport,
  matchListItems, normalizeProductName,
} from "../receipt-core.js";

const KEY = "35241212345678000195650010000123451000123458";

test("extrai o JSON mesmo embrulhado em texto ou raciocínio", () => {
  assert.deepEqual(extractJson('```json\n{"total": 10}\n```'), { total: 10 });
  assert.deepEqual(extractJson('<think>pensando {x}</think> {"a":1}'), { a: 1 });
  assert.equal(extractJson("não é json"), null);
  assert.equal(extractJson('{"quebrado": '), null);
  assert.equal(extractJson(null), null);
});

test("nota lida: campos limpos, soma confere com o total", () => {
  const r = sanitizeReceipt({
    store: { name: "Supermercado Bom Preço", cnpj: "12.345.678/0001-95" },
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
  assert.equal(r.store.cnpj, "12345678000195");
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
  assert.deepEqual(out.map((p) => p.key), ["integral leite", "arroz"]);
  const leite = out[0];
  assert.equal(leite.last.unitPrice, 5.99);
  assert.equal(leite.last.store, "B");
  assert.equal(leite.min, 4.99);
  assert.equal(leite.max, 5.99);
  assert.equal(leite.stores, 2);
  assert.equal(leite.change, 20.04);
  assert.equal(out[1].change, null);
});

test("chave de produto: acento, conectivos, embalagem, tamanho e ordem", () => {
  const k = productMatchKey;
  assert.equal(k("Água Mineral Pedra Sem Gás 1,5L"), k("Agua mineral s/ gás Pedra 1500ml"));
  assert.equal(k("Cerveja Heineken Ultimate 350ml"), k("CERVEJA HEINEKEN ULTIMATE LATA 350 ML"));
  assert.equal(k("Arroz 5kg"), "5000g arroz");
  assert.equal(k("Leite 1 L"), k("Leite 1000 ml"));
  assert.equal(k("Pão de Queijo"), "pao queijo");
  assert.notEqual(k("Leite 1 L"), k("Leite 2 L"));
  assert.notEqual(k("Arroz Tio João 5 kg"), k("Arroz Camil 5 kg"));
});

test("junções: cadeia resolvida até o fim e sem laço infinito", () => {
  const m = linkMap([{ aliasKey: "a", targetKey: "b" }, { aliasKey: "b", targetKey: "c" }]);
  assert.equal(resolveKey("a", m), "c");
  assert.equal(resolveKey("x", m), "x");
  const loop = linkMap([{ aliasKey: "a", targetKey: "b" }, { aliasKey: "b", targetKey: "a" }]);
  assert.ok(["a", "b"].includes(resolveKey("a", loop)));
});

const row = (o) => ({ unit: "un", qty: 1, receiptId: "r", idx: 0, ...o, total: o.total ?? o.unitPrice });
test("histórico: valor pago, peças e a loja mais barata sem misturar kg com un", () => {
  const rows = [
    row({ name: "Biscoito 3 Queijos", unit: "kg", qty: "0.098", unitPrice: "76.94", total: "7.54", pieces: 6, store: "Z", date: "2026-12-24" }),
    row({ name: "Leite integral 1 L", unitPrice: "5.5", store: "A", date: "2026-12-20" }),
    row({ name: "Leite Integral 1L", unitPrice: "5", store: "B", date: "2026-12-10" }),
    row({ name: "Leite integral 1 L", unitPrice: "6", store: "A", date: "2026-11-01" }),
    row({ name: "Banana", unit: "kg", unitPrice: "6", store: "A", date: "2026-12-20" }),
    row({ name: "Banana", unit: "un", unitPrice: "1", store: "B", date: "2026-12-01" }),
  ];
  const out = buildPriceHistory(rows);
  const bisc = out.find((p) => p.name.startsWith("Biscoito"));
  assert.equal(bisc.last.total, 7.54);
  assert.equal(bisc.last.qty, 0.098);
  assert.equal(bisc.last.piecePrice, 1.26);
  const leite = out.find((p) => p.name.startsWith("Leite"));
  assert.equal(leite.count, 3);
  assert.deepEqual(leite.byStore.map((s) => [s.store, s.unitPrice]), [["B", 5], ["A", 5.5]], "último preço de cada loja");
  assert.deepEqual(leite.cheapest, { store: "B", unitPrice: 5, savingPct: 9.09 });
  const banana = out.find((p) => p.name === "Banana");
  assert.equal(banana.cheapest, null, "kg e un não se comparam");
  assert.equal(banana.byStore.length, 1);
  assert.deepEqual(storeRanking(out), [{ store: "B", wins: 1, common: 1 }, { store: "A", wins: 0, common: 1 }]);
});

test("histórico: junção à mão e o relatório com filtros", () => {
  const rows = [
    row({ name: "Arroz Tio João 5 kg", unitPrice: "30", store: "A", date: "2026-12-20" }),
    row({ name: "Arroz Camil 5 kg", unitPrice: "25", store: "B", date: "2026-12-10" }),
    row({ name: "Feijão", unitPrice: "8", store: "B", date: "2026-12-10" }),
  ];
  const tio = productMatchKey("Arroz Tio João 5 kg");
  const camil = productMatchKey("Arroz Camil 5 kg");
  const links = [{ aliasKey: camil, targetKey: tio }];
  const all = priceReport(rows, links);
  assert.equal(all.products.length, 2);
  const arroz = all.products.find((p) => p.key === tio);
  assert.equal(arroz.cheapest.store, "B");
  assert.deepEqual(arroz.aliases, [{ key: camil, name: "Arroz Camil 5 kg" }]);
  assert.deepEqual(all.stores, [{ name: "B", count: 2 }, { name: "A", count: 1 }]);
  assert.deepEqual(priceReport(rows, links, { store: "A" }).products.map((p) => p.key), [tio], "a loja filtra, a comparação continua");
  assert.equal(priceReport(rows, links, { store: "A" }).products[0].cheapest.store, "B");
  assert.deepEqual(priceReport(rows, links, { compared: true }).products.map((p) => p.key), [tio]);
  assert.deepEqual(priceReport(rows, links, { q: "camil" }).products.map((p) => p.key), [tio], "a busca acha pelo nome juntado");
  assert.equal(priceReport(rows, []).products.length, 3);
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

import { basketInflation, marketSummary, sanitizeTag, prevMonthOf } from "../receipt-core.js";

test("inflação da cesta: ponderada pelo gasto, só produtos que já tinham preço", () => {
  const rows = [
    { normName: "leite", name: "Leite", unitPrice: 5, total: 10, date: "2026-10-05" },
    { normName: "arroz", name: "Arroz", unitPrice: 20, total: 20, date: "2026-10-05" },
    // novembro: leite +10% (gasto 11), arroz −5% (gasto 19), café é novo (fora)
    { normName: "leite", name: "Leite", unitPrice: 5.5, total: 11, date: "2026-11-02" },
    { normName: "arroz", name: "Arroz", unitPrice: 19, total: 19, date: "2026-11-02" },
    { normName: "cafe", name: "Café", unitPrice: 30, total: 30, date: "2026-11-02" },
  ];
  const { months, movers } = basketInflation(rows);
  assert.equal(months[0].change, null, "primeiro mês não tem base");
  assert.equal(months[1].matched, 2);
  assert.equal(months[1].products, 3);
  // (11×1,10 + 19×0,95) ÷ 30 − 1 = +0,5%
  assert.equal(months[1].change, 0.5);
  assert.deepEqual(movers.map((m) => [m.name, m.change]), [["Leite", 10], ["Arroz", -5]]);
});

test("raio-X: total por loja e tipo, comparação com o mês anterior", () => {
  const s = marketSummary([
    { storeName: "Atacadão", kind: "mercado", total: "300", date: "2026-12-03" },
    { storeName: "Atacadão", kind: "mercado", total: "100", date: "2026-12-20" },
    { storeName: "Drogasil", kind: "farmacia", total: "50", date: "2026-12-10" },
    { storeName: "Assaí", kind: "mercado", total: "500", date: "2026-11-15" },
  ], "2026-12", "2026-11");
  assert.equal(s.total, 450);
  assert.equal(s.count, 3);
  assert.deepEqual(s.byKind, { mercado: 400, farmacia: 50 });
  assert.deepEqual(s.byStore[0], { store: "Atacadão", total: 400, count: 2 });
  assert.equal(s.previous.total, 500);
  assert.equal(s.change, -10);
  assert.equal(marketSummary([], "2026-12", "2026-11").change, null);
  assert.equal(prevMonthOf("2026-01"), "2025-12");
});

test("etiqueta: preço obrigatório, kg para pesados, embalagem opcional", () => {
  assert.deepEqual(sanitizeTag({ name: "Arroz Tio João 5kg", price: "27,90", unit: "un", sizeValue: 5, sizeUnit: "kg", promo: true }), {
    name: "Arroz Tio João 5kg", price: 27.9, unit: "un", sizeValue: 5, sizeUnit: "kg", promo: true,
  });
  assert.equal(sanitizeTag({ name: "Picanha", price: 79.9, unit: "KG" }).unit, "kg");
  assert.equal(sanitizeTag({ price: null }), null);
  assert.equal(sanitizeTag({ price: 0 }), null);
});

test("CNPJ e chave de acesso: dígitos verificadores, CNPJ e mês da chave", () => {
  assert.equal(validCnpj("93.015.006/0001-13"), "93015006000113");
  assert.equal(validCnpj("00000000000000"), null);
  assert.equal(validCnpj("93015006000114"), null);
  assert.equal(validCnpj("123"), null);
  const k = parseAccessKey(KEY);
  assert.equal(k.cnpj, "12345678000195");
  assert.equal(k.yymm, "2412");
  assert.equal(parseAccessKey(KEY.slice(0, 43) + "0"), null);
});

test("conferência: CNPJ da chave vence, mês diferente e data no futuro viram aviso", () => {
  const ok = checkReceiptIds({ cnpj: "12345678000195", accessKey: KEY, date: "2024-12-20" }, "2026-12-27");
  assert.equal(ok.cnpj, "12345678000195");
  assert.deepEqual(ok.warnings, []);
  const fixed = checkReceiptIds({ cnpj: "12345678000100", accessKey: KEY, date: "2027-01-20" }, "2026-12-27");
  assert.equal(fixed.cnpj, "12345678000195", "CNPJ lido errado, o da chave entra");
  assert.deepEqual(fixed.warnings.map((w) => w.field), ["cnpj", "date", "date"]);
  assert.equal(fixed.suggestedMonth, "2024-12");
  const noKey = checkReceiptIds({ cnpj: "00000000000000", accessKey: "", date: "2026-12-24" }, "2026-12-27");
  assert.equal(noKey.cnpj, null);
  assert.deepEqual(noKey.warnings.map((w) => w.field), ["cnpj"]);
});

test("lojas: chave por CNPJ ou nome, nome exibido com bairro quando repete", () => {
  assert.equal(storeKeyOf("93015006000113", "x"), "93015006000113");
  assert.equal(storeKeyOf("00000000000000", "Zafferi Comércio"), "nome:zafferi comercio");
  const labels = storeLabels([
    { key: "a", fantasia: "ZAFFARI", bairro: "BELA VISTA" },
    { key: "b", fantasia: "ZAFFARI", bairro: "CENTRO" },
    { key: "c", razao: "CASA LANG COMERCIO DE ALIMENTOS LTDA" },
    { key: "d", customName: "Mercadinho", fantasia: "X" },
    { key: "e", readName: "MERCADO Y" },
  ]);
  assert.deepEqual([...labels.values()], ["Zaffari · Bela Vista", "Zaffari · Centro", "Casa Lang Comercio de Alimentos Ltda", "Mercadinho", "MERCADO Y"]);
});

test("nomes parecidos: erro de leitura e abreviação sim; tamanho diferente nunca", () => {
  assert.ok(productSimilarity("Leite Integral Leittiss 1L", "Leite Uht Leitis Int 2.1ac 1l") >= 0.72);
  assert.equal(productSimilarity("Leite 1 L", "Leite 2 L"), 0);
  assert.ok(productSimilarity("Leite Integral Italac 1L", "Leite Desnatado Italac 1L") < 0.72);
  assert.ok(productSimilarity("Leite", "Leite Condensado") < 0.6);
  const hist = [
    { storeKey: "s1", description: "LEITE INT LEITISS INT 2 LAC 1L", name: "Leite Integral Leittiss 1L" },
    { storeKey: "s1", description: "CAFE PILAO 500G", name: "Café Pilão 500g" },
  ];
  const [same, similar, none] = suggestNames([
    { description: "LEITE INT LEITISS INT 2 LAC 1L", name: "Leite Int Leitiss" },
    { description: "XYZ", name: "Leite Uht Leitis Int 2.1ac 1l" },
    { description: "ARROZ", name: "Arroz" },
  ], hist, "s1");
  assert.deepEqual(same, { name: "Leite Integral Leittiss 1L", score: 1, sameCode: true });
  assert.equal(similar.sameCode, false);
  assert.equal(similar.name, "Leite Integral Leittiss 1L");
  assert.equal(none, null);
  assert.equal(suggestNames([{ description: "LEITE INT LEITISS INT 2 LAC 1L", name: "Leite Integral Leittiss 1L" }], hist, "s1")[0], null, "já é o mesmo nome");
});

test("loja parecida e pares de repetidos", () => {
  const s = suggestStore("ZAFFERI COMERCIO E INDUSTRIA", [
    { key: "93015006000113", label: "Zaffari", readName: "COMPANHIA ZAFFARI COMERCIO E INDUSTRIA" },
    { key: "nome:casa lang", label: "Casa Lang", readName: "CASA LANG" },
  ]);
  assert.equal(s.key, "93015006000113");
  assert.equal(suggestStore("Padaria Nova", [{ key: "x", label: "Zaffari", readName: "ZAFFARI" }]), null);
  const products = [
    { key: "a", name: "Leite Integral Leittiss 1L", unit: "un" },
    { key: "b", name: "Leite Uht Leitis Int 2.1ac 1l", unit: "un" },
    { key: "c", name: "Banana", unit: "kg" },
  ];
  const pairs = duplicatePairs(products, new Set());
  assert.equal(pairs.length, 1);
  assert.deepEqual([pairs[0].a.key, pairs[0].b.key], ["a", "b"]);
  assert.equal(duplicatePairs(products, new Set(["a|b"])).length, 0);
});
