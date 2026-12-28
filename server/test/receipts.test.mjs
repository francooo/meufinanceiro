// Notas fiscais (fase 2) e histórico de preços (fase 4).
// A leitura pela IA não é exercitada aqui (precisa da Groq); só a gravação.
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

test("grava a nota, lança UM gasto no mês da compra e lista com os itens", async () => {
  const r = await call("POST", "/api/receipts", nota());
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { ok: true, id: "n-1", created: true, expenseCreated: true, month: MONTH });

  const { expenses } = await db.getData(A, MONTH);
  assert.equal(expenses.length, 1);
  assert.equal(expenses[0].description, "Atacadão");
  assert.equal(expenses[0].value, 40);
  assert.equal(expenses[0].paymentMethod, "Pix");
  assert.equal(expenses[0].category, "Alimentação");

  const { receipts } = await (await call("GET", `/api/receipts?month=${MONTH}`)).json();
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].expenseId, "g-nota");
  assert.equal(receipts[0].items.length, 2);
  assert.equal(receipts[0].items[1].unitPrice, 29.9);
});

test("repetir o envio não duplica; a mesma nota com outro id é recusada", async () => {
  await call("POST", "/api/receipts", nota());
  const again = await call("POST", "/api/receipts", nota());
  assert.equal(again.status, 200);
  assert.equal((await again.json()).created, false);
  assert.equal((await db.getData(A, MONTH)).expenses.length, 1);

  const dup = await call("POST", "/api/receipts", nota({ id: "n-2", expenseId: "g-2" }));
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).receiptId, "n-1");

  // sem chave legível: mesma loja, data, hora e total também é repetida
  await call("POST", "/api/receipts", nota({ id: "s-1", accessKey: null, expenseId: "g-s1", total: 12, items: [{ name: "Pão", total: 12 }] }));
  const dup2 = await call("POST", "/api/receipts", nota({ id: "s-2", accessKey: null, expenseId: "g-s2", total: 12, items: [{ name: "Pão", total: 12 }] }));
  assert.equal(dup2.status, 409);
  // outra hora: é outra compra
  const other = await call("POST", "/api/receipts", nota({ id: "s-3", accessKey: null, time: "19:00", expenseId: "g-s3", total: 12, items: [{ name: "Pão", total: 12 }] }));
  assert.equal(other.status, 201);
});

test("mês da compra inexistente: 404 e nada gravado; sem gasto grava só a nota", async () => {
  const r = await call("POST", "/api/receipts", nota({ date: "2030-01-02" }));
  assert.equal(r.status, 404);
  assert.equal((await (await call("GET", "/api/receipts?month=2030-01")).json()).receipts.length, 0);

  const ok = await call("POST", "/api/receipts", nota({ date: "2030-01-02", createExpense: false, expenseId: undefined }));
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).expenseCreated, false);
});

test("validação do corpo", async () => {
  assert.equal((await call("POST", "/api/receipts", nota({ id: "" }))).status, 400);
  assert.equal((await call("POST", "/api/receipts", nota({ total: 0 }))).status, 400);
  assert.equal((await call("POST", "/api/receipts", nota({ items: [] }))).status, 400);
  assert.equal((await call("POST", "/api/receipts", nota({ expenseId: "" }))).status, 400);
  assert.equal((await call("GET", "/api/receipts?month=março")).status, 400);
});

test("itens da lista escolhidos viram comprados na data da nota", async () => {
  await call("GET", "/api/shopping/lists");
  await call("POST", "/api/shopping/items", { id: "li-1", listId: "default-mercado", title: "Leite" });
  await call("POST", "/api/shopping/items", { id: "li-2", listId: "default-mercado", title: "Feijão" });
  await call("POST", "/api/receipts", nota({ markDoneIds: ["li-1"] }));
  const { items } = await (await call("GET", "/api/shopping/lists")).json();
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId["li-1"].doneAt, "2025-03-14");
  assert.equal(byId["li-2"].doneAt, null);
});

test("desfazer: some a nota, os itens e o gasto lançado por ela", async () => {
  await call("POST", "/api/receipts", nota());
  const r = await call("DELETE", "/api/receipts/n-1");
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, expenseDeleted: true, month: MONTH });
  assert.equal((await db.getData(A, MONTH)).expenses.length, 0);
  assert.equal((await (await call("GET", `/api/receipts?month=${MONTH}`)).json()).receipts.length, 0);
  const { rowCount } = await db.pool.query("SELECT 1 FROM receipt_items WHERE user_email = $1", [A]);
  assert.equal(rowCount, 0);
  assert.equal((await call("DELETE", "/api/receipts/n-1")).status, 404);
  // a nota pode ser lançada de novo depois de desfeita
  assert.equal((await call("POST", "/api/receipts", nota({ id: "n-3", expenseId: "g-3" }))).status, 201);
});

test("histórico de preços por produto, com busca sem acento", async () => {
  await call("POST", "/api/receipts", nota());
  await call("POST", "/api/receipts", nota({
    id: "n-2", accessKey: null, date: "2025-03-28", expenseId: "g-2", store: { name: "Assaí" }, total: 12,
    items: [{ name: "Leite integral 1 L", qty: 2, unitPrice: 6, total: 12 }],
  }));
  const { products } = await (await call("GET", "/api/prices?q=LÉITE")).json();
  assert.equal(products.length, 1);
  assert.equal(products[0].last.unitPrice, 6);
  assert.equal(products[0].last.store, "Assaí");
  assert.equal(products[0].min, 5.5);
  assert.equal(products[0].stores, 2);
  assert.equal(products[0].change, 9.09);
  assert.equal((await (await call("GET", "/api/prices")).json()).products.length, 2);
});

test("isolamento: B não vê, não apaga e não colide com as notas de A", async () => {
  await call("POST", "/api/receipts", nota());
  assert.equal((await (await call("GET", `/api/receipts?month=${MONTH}`, undefined, tokenB)).json()).receipts.length, 0);
  assert.equal((await (await call("GET", "/api/prices", undefined, tokenB)).json()).products.length, 0);
  assert.equal((await call("DELETE", "/api/receipts/n-1", undefined, tokenB)).status, 404);
  await db.replaceMonthData(B, MONTH, [], []);
  // a mesma nota (mesma chave) na conta de B não é "repetida"
  assert.equal((await call("POST", "/api/receipts", nota(), tokenB)).status, 201);
  assert.equal((await db.getData(A, MONTH)).expenses.length, 1);
});

test("excluir a conta apaga as notas", async () => {
  await call("POST", "/api/receipts", nota());
  await db.deleteUserData(A);
  const { rowCount } = await db.pool.query("SELECT 1 FROM receipts WHERE user_email = $1", [A]);
  assert.equal(rowCount, 0);
});

test("leitura da foto: sem foto é 400; sem a chave da Groq, 503 (nada é gravado)", async () => {
  delete process.env.GROQ_API_KEY;
  const empty = await fetch(base + "/api/receipts/read", { method: "POST", headers: { Authorization: `Bearer ${tokenA}` }, body: new FormData() });
  assert.equal(empty.status, 400);
  const form = new FormData();
  form.append("photos", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" }), "nota.jpg");
  const r = await fetch(base + "/api/receipts/read", { method: "POST", headers: { Authorization: `Bearer ${tokenA}` }, body: form });
  assert.equal(r.status, 503);
  const pdf = new FormData();
  pdf.append("photos", new Blob([Buffer.from("x")], { type: "application/pdf" }), "nota.pdf");
  assert.equal((await fetch(base + "/api/receipts/read", { method: "POST", headers: { Authorization: `Bearer ${tokenA}` }, body: pdf })).status, 400);
});

test("inflação e raio-X a partir das notas salvas", async () => {
  await db.replaceMonthData(A, "2025-02", [], []);
  await call("POST", "/api/receipts", nota({
    id: "fev", accessKey: null, date: "2025-02-10", expenseId: "g-fev", total: 30.9,
    items: [{ name: "Leite integral 1 L", qty: 2, unitPrice: 5, total: 10 }, { name: "Arroz Tio João 5 kg", qty: 1, unitPrice: 20.9, total: 20.9 }],
  }));
  await call("POST", "/api/receipts", nota()); // março: leite 5,50 (+10%), arroz 29,90
  await call("POST", "/api/receipts", nota({ id: "far", accessKey: null, time: "09:00", expenseId: "g-far", kind: "farmacia", store: { name: "Drogasil" }, total: 20, items: [{ name: "Dipirona", total: 20 }] }));

  const inf = await (await call("GET", "/api/prices/inflation")).json();
  assert.deepEqual(inf.months.map((m) => m.month), ["2025-02", "2025-03"]);
  assert.equal(inf.months[1].matched, 2);
  assert.ok(inf.months[1].change > 0);
  assert.equal(inf.movers[0].name, "Arroz Tio João 5 kg");

  const s = await (await call("GET", `/api/receipts/summary?month=${MONTH}`)).json();
  assert.equal(s.total, 60);
  assert.deepEqual(s.byKind, { mercado: 40, farmacia: 20 });
  assert.equal(s.previous.total, 30.9);
  assert.equal((await call("GET", "/api/receipts/summary?month=x")).status, 400);
  assert.equal((await (await call("GET", `/api/receipts/summary?month=${MONTH}`, undefined, tokenB)).json()).total, 0);
});

test("foto da etiqueta: sem foto 400, sem a chave da Groq 503", async () => {
  delete process.env.GROQ_API_KEY;
  assert.equal((await fetch(base + "/api/prices/tag", { method: "POST", headers: { Authorization: `Bearer ${tokenA}` }, body: new FormData() })).status, 400);
  const form = new FormData();
  form.append("photo", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" }), "etiqueta.jpg");
  assert.equal((await fetch(base + "/api/prices/tag", { method: "POST", headers: { Authorization: `Bearer ${tokenA}` }, body: form })).status, 503);
});
