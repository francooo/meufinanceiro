// Prioridade do gasto, desejos e formas de pagamento.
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
process.env.GOOGLE_CLIENT_IDS = "teste.apps.googleusercontent.com";
delete process.env.ALLOWED_EMAIL;
delete process.env.ALLOWED_EMAILS;
delete process.env.LEGACY_OWNER_EMAIL;

const db = await import("../db.js");
const { signSession } = await import("../auth.js");
const { app } = await import("../app.js");

const A = "ana@exemplo.com";
const B = "bruno@exemplo.com";
// meses no futuro: a regra dos grupos antigos (só do mês corrente em diante) não interfere
const DEC = "2030-12";
const JAN = "2031-01";
const FEB = "2031-02";

let server;
let base;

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
});

const call = (path, { method = "GET", body, email = A } = {}) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signSession(email).token}` },
    body: body ? JSON.stringify(body) : undefined,
  });


/* ---------- prioridade ---------- */

const bill = (extra = {}) => ({ id: "luz", description: "Conta de luz", category: "Casa", value: 180, recurrent: true, ...extra });

test("prioridade: grava, lê e não passa para o mês novo", async () => {
  await db.replaceMonthData(A, DEC, [bill({ priority: true }), bill({ id: "net", description: "Internet" })], []);
  const { expenses } = await db.getData(A, DEC);
  assert.equal(expenses.find((e) => e.id === "luz").priority, true);
  assert.equal(expenses.find((e) => e.id === "net").priority, false);

  await db.createMonth(A, JAN);
  const jan = (await db.getData(A, JAN)).expenses;
  assert.equal(jan.length, 2);
  assert.ok(jan.every((e) => e.priority === false));
});

test("prioridade: app antigo regravando o mês sem o campo não a apaga", async () => {
  await db.replaceMonthData(A, DEC, [bill({ priority: true })], []);
  const [luz] = (await db.getData(A, DEC)).expenses;
  const { priority, ...semCampo } = luz;
  await db.replaceMonthData(A, DEC, [{ ...semCampo, note: "editado no celular velho" }], []);
  assert.equal((await db.getData(A, DEC)).expenses[0].priority, true);
  // e desmarcar de verdade funciona
  await db.replaceMonthData(A, DEC, [{ ...luz, priority: false }], []);
  assert.equal((await db.getData(A, DEC)).expenses[0].priority, false);
});

test("prioridade: parcela levada ao mês seguinte nasce sem a tag", async () => {
  await db.replaceMonthData(A, JAN, [], []);
  await db.replaceMonthData(A, DEC, [{ id: "tv", description: "TV", value: 300, installmentTotal: 3, installmentNumber: 1, priority: true }], []);
  const [jan] = (await db.getData(A, JAN)).expenses;
  assert.equal(jan.installmentNumber, 2);
  assert.equal(jan.priority, false);
});

test("prioridade: POST /api/expenses aceita o campo", async () => {
  await db.replaceMonthData(A, DEC, [], []);
  const r = await call("/api/expenses", { method: "POST", body: { ...bill({ priority: true }), month: DEC } });
  assert.equal(r.status, 201);
  assert.equal((await db.getData(A, DEC)).expenses[0].priority, true);
});

/* ---------- formas de pagamento ---------- */

test("formas: migração semeia o que cada conta já usava; conta nova começa vazia", async () => {
  await db.replaceMonthData(A, DEC, [bill({ paymentMethod: "Cartão Sams" }), bill({ id: "x", paymentMethod: "Pix" }), bill({ id: "y", paymentMethod: "Cartão Inter" })], []);
  await db.pool.query("DELETE FROM payment_methods");
  await db.pool.query("DELETE FROM app_migrations WHERE id = 'payment_methods_v1'");
  await db.migrate();
  const names = (await db.getPaymentMethodRegistry(A)).map((r) => r.name);
  // usou um dos cartões da antiga lista fixa: recebe os quatro; Pix continua fixo no app
  assert.deepEqual(names.sort(), ["Cartão Inter", "Cartão Nubank Andrews", "Cartão Nubank Fran", "Cartão Renner", "Cartão Sams"].sort());
  assert.deepEqual(await db.getPaymentMethodRegistry(B), []);
  const sams = (await db.getPaymentMethodRegistry(A)).find((r) => r.name === "Cartão Sams");
  assert.equal(sams.kind, "card");
});

test("formas: criar, nome repetido é recusado, arquivar some do seletor e reativar volta", async () => {
  let r = await call("/api/payment-methods", { method: "POST", body: { name: "Cartão Inter", kind: "card", lastDigits: "4821" } });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  r = await call("/api/payment-methods", { method: "POST", body: { name: "cartão inter" } });
  assert.equal(r.status, 409);

  let list = await (await call("/api/payment-methods")).json();
  assert.ok(list.methods.includes("Cartão Inter"));
  assert.equal(list.registry[0].lastDigits, "4821");

  r = await call(`/api/payment-methods/${id}`, { method: "PUT", body: { archived: true } });
  assert.equal(r.status, 200);
  list = await (await call("/api/payment-methods")).json();
  assert.ok(!list.methods.includes("Cartão Inter"));
  assert.equal(list.registry[0].archived, true);

  // criar de novo com o mesmo nome reativa a arquivada
  r = await call("/api/payment-methods", { method: "POST", body: { name: "Cartão Inter" } });
  assert.equal((await r.json()).id, id);
  list = await (await call("/api/payment-methods")).json();
  assert.ok(list.methods.includes("Cartão Inter"));
});

test("formas: renomear leva o nome para gastos, saldos e fechamentos, só da própria conta", async () => {
  await db.replaceMonthData(A, DEC, [bill({ paymentMethod: "Cartão Velho" })], []);
  await db.replaceMonthData(B, DEC, [bill({ paymentMethod: "Cartão Velho" })], []);
  await db.replaceCards(A, [{ id: "c1", paymentMethod: "Cartão Velho", balance: 100, referenceDate: "2030-12-01" }]);
  await db.replaceCardClosings(A, DEC, [{ id: "f1", cardName: "Cartão Velho", value: 50 }]);
  const id = await db.createPaymentMethod(A, { name: "Cartão Velho" });

  const r = await call(`/api/payment-methods/${id}`, { method: "PUT", body: { name: "Cartão Novo" } });
  assert.equal(r.status, 200);
  assert.equal((await db.getData(A, DEC)).expenses[0].paymentMethod, "Cartão Novo");
  assert.equal((await db.getCards(A))[0].paymentMethod, "Cartão Novo");
  assert.equal((await db.getCardClosings(A, DEC))[0].cardName, "Cartão Novo");
  assert.equal((await db.getData(B, DEC)).expenses[0].paymentMethod, "Cartão Velho");

  // outra conta não mexe no cadastro de A
  const rb = await call(`/api/payment-methods/${id}`, { method: "PUT", email: B, body: { name: "x" } });
  assert.equal(rb.status, 404);
});

test("formas: lista para os seletores junta o cadastro e nomes usados fora dele", async () => {
  await db.createPaymentMethod(A, { name: "Cartão B" });
  await db.createPaymentMethod(A, { name: "Cartão A" });
  await db.replaceMonthData(A, DEC, [bill({ paymentMethod: "Boleto avulso" })], []);
  assert.deepEqual(await db.getPaymentMethods(A), ["Cartão B", "Cartão A", "Boleto avulso"]);
});
