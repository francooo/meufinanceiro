// Regras puras das listas de compras (sem banco).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseQuantityText, normalizeUnit, itemTotal, sumItems, sanitizeParsedItems, parsedItemsFromMessage, itemProblem,
  sanitizeItemFields, MAX_PARSED_ITEMS,
} from "../shopping-core.js";

test("parseQuantityText: número e unidade simples; o resto fica como texto", () => {
  assert.deepEqual(parseQuantityText("5 kg"), { qty: 5, unit: "kg" });
  assert.deepEqual(parseQuantityText("1,5L"), { qty: 1.5, unit: "l" });
  assert.deepEqual(parseQuantityText("2"), { qty: 2, unit: "un" });
  assert.deepEqual(parseQuantityText("2.5 kg"), { qty: 2.5, unit: "kg" });
  assert.equal(parseQuantityText("pacote grande"), null);
  assert.equal(parseQuantityText(""), null);
});

test("normalizeUnit aceita apelidos comuns", () => {
  assert.equal(normalizeUnit("KG"), "kg");
  assert.equal(normalizeUnit("litros"), "l");
  assert.equal(normalizeUnit("unidades"), "un");
  assert.equal(normalizeUnit("metro"), null);
});

test("total: unidade multiplica; peso usa o preço como total", () => {
  assert.equal(itemTotal({ qty: 3, unit: "un", shelfPrice: 2.5 }), 7.5);
  assert.equal(itemTotal({ qty: 1.2, unit: "kg", shelfPrice: 95.5 }), 95.5);
  assert.equal(itemTotal({ qty: null, value: 12 }), 12);
  assert.equal(itemTotal({ qty: 2 }), 0);
  assert.equal(sumItems([{ qty: 2, unit: "un", shelfPrice: 5 }, { qty: 1.2, unit: "kg", shelfPrice: 95.5 }]), 105.5);
});

test("itens da IA: só passa o que a ferramenta declara, com tipo certo", () => {
  const out = sanitizeParsedItems([
    { title: " Picanha ", qty: 2, unit: "kg" },
    { title: "Carvão" },
    { title: "Cerveja (lata)", qty: 12, unit: "lata" },
    { title: "", qty: 1 },
    { title: "Arroz", brand: "Tio João", sizeValue: 5, sizeUnit: "kg", extra: "x" },
  ]);
  assert.deepEqual(out, [
    { title: "Picanha", qty: 2, unit: "kg", brand: null, sizeValue: null, sizeUnit: null },
    { title: "Carvão", qty: null, unit: null, brand: null, sizeValue: null, sizeUnit: null },
    { title: "Cerveja (lata)", qty: 12, unit: "un", brand: null, sizeValue: null, sizeUnit: null },
    { title: "Arroz", qty: null, unit: null, brand: "Tio João", sizeValue: 5, sizeUnit: "kg" },
  ]);
  const many = Array.from({ length: 60 }, (_, i) => ({ title: `Item ${i}` }));
  assert.equal(sanitizeParsedItems(many).length, MAX_PARSED_ITEMS);
});

test("resposta do modelo: chamada de ferramenta, JSON no texto, ou nada", () => {
  const call = { tool_calls: [{ function: { name: "propose_list_items", arguments: JSON.stringify({ items: [{ title: "Leite" }] }) } }] };
  assert.equal(parsedItemsFromMessage(call)[0].title, "Leite");
  assert.equal(parsedItemsFromMessage({ content: '{"items":[{"title":"Pão"}]}' })[0].title, "Pão");
  assert.deepEqual(parsedItemsFromMessage({ tool_calls: [{ function: { name: "propose_list_items", arguments: "{quebrado" } }] }), []);
  assert.deepEqual(parsedItemsFromMessage(null), []);
});

test("validação de item vindo do app", () => {
  assert.equal(itemProblem({ title: "A" }, true), null);
  assert.equal(itemProblem({}, true), "Nome obrigatório.");
  assert.equal(itemProblem({ title: " " }, false), "Nome obrigatório.");
  assert.equal(itemProblem({ value: -1 }, false), "Valor inválido.");
  assert.equal(itemProblem({ shelfPrice: "x" }, false), "Preço inválido.");
  assert.equal(itemProblem({ qty: 0 }, false), "Quantidade inválida.");
  assert.equal(itemProblem({ unit: "metro" }, false), "Unidade inválida.");
  assert.deepEqual(sanitizeItemFields({ title: " Leite ", qty: null }), { title: "Leite", qty: null });
});
