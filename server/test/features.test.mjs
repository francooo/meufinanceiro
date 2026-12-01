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
