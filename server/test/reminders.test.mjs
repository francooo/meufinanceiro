// Lembretes do celular: dia de fechamento do cartão e GET /api/reminders.
// Só as contas não pagas da própria conta entram.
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

test("lembretes: contas não pagas, fechamento do cartão e isolamento", async () => {
  const DEC = "2026-12";
  await db.replaceMonthData(A, DEC, [], []);
  await db.replaceMonthData(A, DEC, [
    { id: "luz", description: "Luz", category: "Casa", value: 120, dueDate: "2026-12-28" },
    { id: "agua", description: "Água", category: "Casa", value: 50, dueDate: "2026-12-28", paidAt: "2026-12-20" },
  ], []);
  await db.replaceMonthData(B, DEC, [{ id: "luz", description: "Luz do Bruno", category: "Casa", value: 99, dueDate: "2026-12-28" }], []);

  // dia de fechamento: validado e devolvido no cadastro
  assert.equal((await call("POST", "/api/payment-methods", { name: "Nubank", kind: "card", closingDay: 32 })).status, 400);
  const created = await (await call("POST", "/api/payment-methods", { name: "Nubank", kind: "card", closingDay: 5 })).json();
  const { registry } = await (await call("GET", "/api/payment-methods")).json();
  assert.equal(registry.find((r) => r.id === created.id).closingDay, 5);

  assert.equal((await call("GET", "/api/reminders?from=ontem")).status, 400);
  const { reminders } = await (await call("GET", "/api/reminders?from=2026-12-22")).json();
  const due = reminders.filter((r) => r.kind === "due");
  assert.deepEqual(due.map((r) => r.title), ["Vence amanhã: Luz", "Vence hoje: Luz"]);
  assert.ok(!reminders.some((r) => /Bruno|Água/.test(r.title + r.body)));
  assert.deepEqual(reminders.filter((r) => r.kind === "closing").map((r) => r.date), ["2027-01-03", "2027-02-03"]);

  // limpar o dia tira o lembrete do cartão
  await call("PUT", `/api/payment-methods/${created.id}`, { closingDay: null });
  const after = await (await call("GET", "/api/reminders?from=2026-12-22")).json();
  assert.equal(after.reminders.filter((r) => r.kind === "closing").length, 0);
});
