// Lojas por filial (CNPJ, nome oficial pela BrasilAPI falsa local), corrigir
// nota salva e "possíveis repetidos".
// Mesmo Postgres local dos outros testes — nunca aponte para o Neon:
//   docker run -d --name mf-test-pg -e POSTGRES_PASSWORD=teste -e POSTGRES_DB=mf -p 127.0.0.1:55432:5432 postgres:16-alpine
//   npm run test:server
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const URL_ = process.env.TEST_DATABASE_URL || "postgresql://postgres:teste@127.0.0.1:55432/mf";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(URL_)) {
  throw new Error("Os testes apagam o banco: TEST_DATABASE_URL precisa ser um Postgres local.");
}
process.env.DOTENV_CONFIG_PATH = new URL("./.env.nao-existe", import.meta.url).pathname;
process.env.DATABASE_URL = URL_;
process.env.SESSION_SECRET = "segredo-de-teste";
import http from "node:http";
process.env.GOOGLE_CLIENT_IDS = "teste.apps.googleusercontent.com";
delete process.env.ALLOWED_EMAIL;
delete process.env.ALLOWED_EMAILS;
delete process.env.LEGACY_OWNER_EMAIL;

const db = await import("../db.js");
const { signSession } = await import("../auth.js");
const { app } = await import("../app.js");

const A = "ana@exemplo.com";
const B = "bruno@exemplo.com";
const MONTH = "2025-03";

let server;
let base;
let tokenA;
let tokenB;

before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  await db.pool.end();
});

beforeEach(async () => {
  await db.pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.migrate();
  await db.ensureUser(A, "Ana");
  await db.ensureUser(B, "Bruno");
  await db.replaceMonthData(A, MONTH, [], []);
  tokenA = signSession(A).token;
  tokenB = signSession(B).token;
});

const call = (method, path, body, token = tokenA) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ZAF = "93015006000113"; // CNPJ válido (Companhia Zaffari)
const nota = (id, extra = {}) => ({
  id, store: { name: "ZAFFERI COMERCIO E INDUSTRIA", cnpj: ZAF }, date: "2025-03-14", kind: "mercado",
  discount: 0, total: 20,
  items: [
    { description: "LEITE INT LEITISS INT 2 LAC 1L", name: "Leite Integral Leittiss 1L", qty: 2, unit: "un", unitPrice: 5, total: 10 },
    { description: "OORLIZ LUXCAR NEI", name: "Oorliz Luxcar Nei", qty: 1, unit: "un", unitPrice: 10, total: 10 },
  ],
  ...extra,
});

/* BrasilAPI falsa: conta as chamadas; "falhar" faz responder 500. */
let fake;
let hits = 0;
let fail = false;
before(async () => {
  fake = http.createServer((req, res) => {
    hits++;
    const cnpj = req.url.split("/").pop();
    if (fail) { res.writeHead(500); return res.end(); }
    if (cnpj !== ZAF) { res.writeHead(404, { "Content-Type": "application/json" }); return res.end("{}"); }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ cnpj, nome_fantasia: "ZAFFARI", razao_social: "COMPANHIA ZAFFARI COMERCIO E INDUSTRIA", bairro: "BELA VISTA", municipio: "PORTO ALEGRE", uf: "RS" }));
  });
  fake.listen(0);
  await new Promise((r) => fake.once("listening", r));
  process.env.CNPJ_LOOKUP_URL = `http://127.0.0.1:${fake.address().port}/cnpj/`;
});
after(() => fake?.close());
beforeEach(() => {
  hits = 0;
  fail = false;
});

test("loja pelo CNPJ: nome oficial em cache, usado em Preços e na lista de notas", async () => {
  assert.equal((await call("POST", "/api/receipts", nota("n1"))).status, 201);
  assert.equal(hits, 1);
  assert.equal((await call("POST", "/api/receipts", nota("n2", { date: "2025-03-20", total: 20.01, items: [{ name: "Arroz", qty: 1, unit: "un", unitPrice: 20.01, total: 20.01 }] }))).status, 201);
  assert.equal(hits, 1, "segunda nota da mesma loja usa o cache");
  const { stores } = await (await call("GET", "/api/stores")).json();
  assert.equal(stores.length, 1);
  assert.equal(stores[0].label, "Zaffari");
  assert.equal(stores[0].official, "Zaffari");
  const prices = await (await call("GET", "/api/prices")).json();
  assert.deepEqual(prices.stores.map((s) => s.name), ["Zaffari"]);
  const { receipts } = await (await call("GET", "/api/receipts?month=2025-03")).json();
  assert.equal(receipts[0].storeLabel, "Zaffari");
  assert.equal(receipts[0].storeName, "ZAFFERI COMERCIO E INDUSTRIA", "o lido fica guardado");
  // dar nome à loja vale em tudo; vazio volta ao oficial
  assert.equal((await call("PUT", `/api/stores/${ZAF}`, { name: "Zaffari do bairro" })).status, 200);
  assert.deepEqual((await (await call("GET", "/api/prices")).json()).stores.map((s) => s.name), ["Zaffari do bairro"]);
  assert.equal((await call("PUT", `/api/stores/${ZAF}`, { name: "" })).status, 200);
  assert.equal((await (await call("GET", "/api/stores")).json()).stores[0].label, "Zaffari");
  assert.equal((await call("PUT", `/api/stores/${ZAF}`, { name: "x" }, tokenB)).status, 404);
});

test("consulta falhou: a nota é gravada com o nome lido; CNPJ inválido nem consulta", async () => {
  fail = true;
  assert.equal((await call("POST", "/api/receipts", nota("n1"))).status, 201);
  assert.equal((await (await call("GET", "/api/stores")).json()).stores[0].label, "ZAFFERI COMERCIO E INDUSTRIA");
  hits = 0;
  assert.equal((await call("POST", "/api/receipts", nota("n2", { store: { name: "Mercado Y", cnpj: "00000000000000" }, total: 20.02, items: [{ name: "Arroz", qty: 1, unit: "un", unitPrice: 20.02, total: 20.02 }] }))).status, 201);
  assert.equal(hits, 0);
  const keys = (await (await call("GET", "/api/stores")).json()).stores.map((s) => s.key).sort();
  assert.deepEqual(keys, [ZAF, "nome:mercado y"]);
  assert.equal((await call("GET", "/api/cnpj/00000000000000")).status, 400);
  assert.equal((await call("GET", `/api/cnpj/${ZAF}`)).status, 503);
  fail = false;
  const ok = await (await call("GET", `/api/cnpj/${ZAF}`)).json();
  assert.equal(ok.label, "Zaffari");
});

test("corrigir nota: loja, CNPJ e nomes dos itens; valores e gasto não mudam; isolamento", async () => {
  assert.equal((await call("POST", "/api/receipts", nota("n1", { store: { name: "ZAFERI", cnpj: "" }, createExpense: true, expenseId: "g-1" }))).status, 201);
  assert.deepEqual((await (await call("GET", "/api/stores")).json()).stores.map((s) => s.key), ["nome:zaferi"]);
  const r = await call("PATCH", "/api/receipts/n1", { storeName: "Zaffari", cnpj: "93.015.006/0001-13", items: [{ idx: 1, name: "Odorizador Lavanda" }] });
  assert.equal(r.status, 200);
  const { receipts } = await (await call("GET", "/api/receipts?month=2025-03")).json();
  assert.equal(receipts[0].storeKey, ZAF);
  assert.equal(receipts[0].storeLabel, "Zaffari");
  assert.equal(receipts[0].items[1].name, "Odorizador Lavanda");
  assert.equal(receipts[0].total, 20);
  const { expenses } = await db.getData(A, "2025-03");
  assert.equal(expenses[0].value, 20);
  assert.ok((await (await call("GET", "/api/prices?q=odorizador")).json()).products.length === 1);
  assert.equal((await call("PATCH", "/api/receipts/n1", { cnpj: "12345678000190" })).status, 400);
  assert.equal((await call("PATCH", "/api/receipts/n1", { items: [{ idx: 9, name: "X" }] })).status, 404);
  assert.equal((await call("PATCH", "/api/receipts/n1", { storeName: "  " })).status, 400);
  assert.equal((await call("PATCH", "/api/receipts/n1", { storeName: "Outra" }, tokenB)).status, 404);
});

test("corrigir nota: sugestões de nome vêm das outras notas, nunca da própria; isolamento", async () => {
  assert.equal((await call("POST", "/api/receipts", nota("n1"))).status, 201);
  const n2 = nota("n2", { date: "2025-03-20" });
  n2.items = [
    { ...n2.items[0], name: "Leite Uht Leitis Int 1l" },
    { ...n2.items[1] },
  ];
  assert.equal((await call("POST", "/api/receipts", n2)).status, 201);

  const r = await call("GET", "/api/receipts/n2/suggestions");
  assert.equal(r.status, 200);
  const { items } = await r.json();
  // Mesma loja e mesma descrição: o nome usado na outra nota. O item com o
  // mesmo nome nas duas não ganha sugestão.
  assert.deepEqual(items.map((s) => [s.idx, s.name, s.sameCode]), [[0, "Leite Integral Leittiss 1L", true]]);

  // A nota n1 não sugere o próprio nome (só o da n2).
  const own = (await (await call("GET", "/api/receipts/n1/suggestions")).json()).items;
  assert.deepEqual(own.map((s) => [s.idx, s.name]), [[0, "Leite Uht Leitis Int 1l"]]);

  assert.equal((await call("GET", "/api/receipts/nao-existe/suggestions")).status, 404);
  assert.equal((await call("GET", "/api/receipts/n2/suggestions", undefined, tokenB)).status, 404);
});

test("possíveis repetidos: acha os leites, juntar some o par, \"não são iguais\" também", async () => {
  await call("POST", "/api/receipts", nota("n1"));
  await call("POST", "/api/receipts", nota("n2", {
    store: { name: "Outro", cnpj: "" }, date: "2025-03-20", total: 11,
    items: [{ description: "LEITE UHT LEITIS INT 2.1AC 1L", name: "Leite Uht Leitis Int 2.1ac 1l", qty: 2, unit: "un", unitPrice: 5.5, total: 11 }],
  }));
  let { pairs } = await (await call("GET", "/api/prices/duplicates")).json();
  assert.equal(pairs.length, 1);
  const { a, b } = pairs[0];
  assert.deepEqual([a.name, b.name].sort(), ["Leite Integral Leittiss 1L", "Leite Uht Leitis Int 2.1ac 1l"]);
  assert.equal((await call("POST", "/api/prices/duplicates/dismiss", { a: a.key, b: b.key })).status, 200);
  assert.equal((await (await call("GET", "/api/prices/duplicates")).json()).pairs.length, 0);
  assert.equal((await (await call("GET", "/api/prices/duplicates", undefined, tokenB)).json()).pairs.length, 0);
  await db.pool.query("DELETE FROM product_dismissals");
  assert.equal((await call("POST", "/api/prices/links", { aliasKey: b.key, targetKey: a.key })).status, 200);
  ({ pairs } = await (await call("GET", "/api/prices/duplicates")).json());
  assert.equal(pairs.length, 0, "juntados não aparecem mais");
});
