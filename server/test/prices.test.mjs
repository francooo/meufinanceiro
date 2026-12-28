// Preços: valor pago, peças, filtros, loja mais barata e junções à mão.
// Só a API e o banco; as regras puras estão em receipt-core.test.mjs.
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
process.env.CNPJ_LOOKUP_URL = "off"; // nunca consultar a BrasilAPI de verdade nos testes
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
const KEY = "35250312345678000195650010000123451000123450";
const nota = (extra = {}) => ({
  id: "n-1",
  store: { name: "Atacadão", cnpj: "12345678000195" },
  date: "2025-03-14",
  time: "18:42",
  accessKey: KEY,
  items: [
    { description: "LTE INTEG 1L", name: "Leite integral 1 L", qty: 2, unit: "un", unitPrice: 5.5, total: 11 },
    { description: "ARROZ TJ 5KG", name: "Arroz Tio João 5 kg", qty: 1, unit: "un", unitPrice: 29.9, total: 29.9 },
  ],
  discount: 0.9,
  total: 40,
  paymentMethod: "Pix",
  kind: "mercado",
  createExpense: true,
  expenseId: "g-nota",
  ...extra,
});

const lojaB = (extra = {}) =>
  nota({
    id: "n-2", accessKey: null, date: "2025-03-28", expenseId: "g-2", store: { name: "Assaí" }, discount: 0, total: 25.5,
    items: [
      { name: "Leite Integral 1L", qty: 2, unit: "un", unitPrice: 5, total: 10 },
      { name: "Biscoito 3 queijos", qty: 0.098, unit: "kg", unitPrice: 76.94, total: 7.54 },
      { name: "Arroz Camil 5 kg", qty: 1, unit: "un", unitPrice: 7.96, total: 7.96 },
    ],
    ...extra,
  });

test("valor pago, quantidade e a loja mais barata por produto", async () => {
  assert.equal((await call("POST", "/api/receipts", nota())).status, 201);
  assert.equal((await call("POST", "/api/receipts", lojaB())).status, 201);
  const out = await (await call("GET", "/api/prices")).json();
  const leite = out.products.find((p) => p.name.startsWith("Leite"));
  assert.equal(leite.count, 2, "\"Leite integral 1 L\" e \"Leite Integral 1L\" são o mesmo produto");
  assert.deepEqual(leite.cheapest, { store: "Assaí", unitPrice: 5, savingPct: 9.09 });
  const bisc = out.products.find((p) => p.name.startsWith("Biscoito"));
  assert.equal(bisc.last.total, 7.54);
  assert.equal(bisc.last.qty, 0.098);
  assert.equal(bisc.last.unit, "kg");
  assert.equal(bisc.cheapest, null);
  assert.deepEqual(out.stores.map((s) => s.name).sort(), ["Assaí", "Atacadão"]);
  assert.deepEqual(out.ranking[0], { store: "Assaí", wins: 1, common: 1 });
});

test("filtros: tipo, período, loja e só com comparação", async () => {
  await call("POST", "/api/receipts", nota());
  await call("POST", "/api/receipts", lojaB({ kind: "farmacia" }));
  const get = async (qs) => (await (await call("GET", "/api/prices" + qs)).json()).products.map((p) => p.name).sort();
  assert.deepEqual(await get("?kind=farmacia"), ["Arroz Camil 5 kg", "Biscoito 3 queijos", "Leite Integral 1L"]);
  assert.equal((await get("?kind=mercado")).length, 2);
  assert.equal((await get("?period=30d")).length, 0, "as notas são de 2025");
  assert.equal((await get("?period=all")).length, 4);
  assert.deepEqual(await get("?store=Atacad%C3%A3o"), ["Arroz Tio João 5 kg", "Leite Integral 1L"]);
  assert.deepEqual(await get("?compared=1"), ["Leite Integral 1L"]);
  assert.equal((await call("GET", "/api/prices?kind=padaria")).status, 400);
  assert.equal((await call("GET", "/api/prices?period=7d")).status, 400);
});

test("peças de um item pesado: grava, limpa, valida e isola", async () => {
  await call("POST", "/api/receipts", lojaB());
  assert.deepEqual(await (await call("PATCH", "/api/receipts/n-2/items/1", { pieces: 6 })).json(), { ok: true, pieces: 6 });
  let bisc = (await (await call("GET", "/api/prices?q=biscoito")).json()).products[0];
  assert.equal(bisc.last.pieces, 6);
  assert.equal(bisc.last.piecePrice, 1.26);
  assert.equal((await call("PATCH", "/api/receipts/n-2/items/1", { pieces: 0 })).status, 400);
  assert.equal((await call("PATCH", "/api/receipts/n-2/items/1", { pieces: 2.5 })).status, 400);
  assert.equal((await call("PATCH", "/api/receipts/n-2/items/9", { pieces: 2 })).status, 404);
  assert.equal((await call("PATCH", "/api/receipts/n-2/items/1", { pieces: 2 }, tokenB)).status, 404);
  assert.equal((await call("PATCH", "/api/receipts/n-2/items/1", { pieces: null })).status, 200);
  bisc = (await (await call("GET", "/api/prices?q=biscoito")).json()).products[0];
  assert.equal(bisc.last.pieces, null);
  assert.equal(bisc.last.piecePrice, null);
});

test("juntar à mão, em cadeia, recusar laço e desfazer", async () => {
  await call("POST", "/api/receipts", nota());
  await call("POST", "/api/receipts", lojaB());
  const list = async (token = tokenA) => (await (await call("GET", "/api/prices", undefined, token)).json()).products;
  const key = async (start) => (await list()).find((p) => p.name.startsWith(start)).key;
  const tio = await key("Arroz Tio");
  const camil = await key("Arroz Camil");
  const leite = await key("Leite");

  const r = await call("POST", "/api/prices/links", { aliasKey: camil, targetKey: tio });
  assert.equal(r.status, 200);
  let arroz = (await list()).filter((p) => p.name.startsWith("Arroz"));
  assert.equal(arroz.length, 1);
  assert.equal(arroz[0].key, tio);
  assert.equal(arroz[0].cheapest.store, "Assaí");
  assert.deepEqual(arroz[0].aliases, [{ key: camil, name: "Arroz Camil 5 kg" }]);

  // já juntos; laço; produto que não existe; o mesmo produto
  assert.equal((await call("POST", "/api/prices/links", { aliasKey: camil, targetKey: tio })).status, 409);
  assert.equal((await call("POST", "/api/prices/links", { aliasKey: tio, targetKey: camil })).status, 409);
  assert.equal((await call("POST", "/api/prices/links", { aliasKey: "nao existe", targetKey: tio })).status, 404);
  assert.equal((await call("POST", "/api/prices/links", { aliasKey: tio, targetKey: tio })).status, 400);

  // cadeia: arroz (com o Camil dentro) vai para o leite; desfazer devolve o arroz inteiro
  assert.equal((await call("POST", "/api/prices/links", { aliasKey: tio, targetKey: leite })).status, 200);
  assert.equal((await list()).length, 2);
  assert.equal((await call("DELETE", "/api/prices/links/" + encodeURIComponent(tio))).status, 200);
  arroz = (await list()).filter((p) => p.name.startsWith("Arroz"));
  assert.equal(arroz.length, 1);
  assert.equal(arroz[0].count, 2);
  assert.equal((await call("DELETE", "/api/prices/links/" + encodeURIComponent(tio))).status, 404);

  // B não vê nem desfaz as junções de A
  assert.equal((await call("DELETE", "/api/prices/links/" + encodeURIComponent(camil), undefined, tokenB)).status, 404);
  assert.equal((await call("POST", "/api/prices/links", { aliasKey: camil, targetKey: tio }, tokenB)).status, 404);
});
