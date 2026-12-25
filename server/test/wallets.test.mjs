// Carteiras: padrão por conta, criar/renomear/arquivar, lançamento em carteira
// nova, o app antigo (só booleanas) sem apagar a carteira, recorrência e isolamento.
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
const tok = {};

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
  for (const [e, n] of [[A, "Ana"], [B, "Bruno"]]) {
    await db.ensureUser(e, n);
    await db.replaceMonthData(e, MONTH, [], []);
    tok[e] = signSession(e).token;
  }
});

const call = (method, path, body, who = A) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok[who]}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const post = (path, body, who) => call("POST", path, body, who);
const put = (path, body, who) => call("PUT", path, body, who);
const get = async (path, who) => (await call("GET", path, undefined, who)).json();

const expense = (over = {}) => ({ id: "g1", description: "Mercado", category: "Casa / Utilidades", value: 100, ...over });
const income = (over = {}) => ({ id: "r1", source: "Salário", value: 5000, ...over });

test("carteiras: cada conta começa com CLT/PJ e Vale-alimentação", async () => {
  const { wallets } = await get("/api/wallets");
  assert.deepEqual(wallets.map((w) => [w.id, w.name, w.archived]), [
    ["default-cltpj", "CLT/PJ", false],
    ["default-va", "Vale-alimentação", false],
  ]);
});

test("carteiras: criar (retry devolve o mesmo id), nome repetido é 409, renomear e arquivar", async () => {
  let r = await post("/api/wallets", { id: "w-freela", name: "Freela", color: "#3B6EA5", icon: "Laptop" });
  assert.equal(r.status, 201);
  r = await post("/api/wallets", { id: "w-freela", name: "Freela", color: "#3B6EA5", icon: "Laptop" });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).id, "w-freela");
  r = await post("/api/wallets", { id: "outro", name: "freela" });
  assert.equal(r.status, 409);
  assert.equal((await post("/api/wallets", { name: "x", icon: "NaoExiste" })).status, 400);

  assert.equal((await put("/api/wallets/w-freela", { name: "Freelas" })).status, 200);
  assert.equal((await put("/api/wallets/default-va", { name: "Freelas" })).status, 409);
  assert.equal((await put("/api/wallets/nao-existe", { name: "X" })).status, 404);
  assert.equal((await put("/api/wallets/default-va", { archived: true })).status, 200);
  const { wallets } = await get("/api/wallets");
  assert.deepEqual(wallets.map((w) => [w.name, w.archived]), [["CLT/PJ", false], ["Freelas", false], ["Vale-alimentação", true]]);
  // criar com o nome arquivado reativa a mesma carteira
  r = await post("/api/wallets", { id: "novo-va", name: "vale-alimentação" });
  assert.equal((await r.json()).id, "default-va");
});

test("lançamentos: walletIds grava a carteira nova e espelha as padrão nas booleanas", async () => {
  await post("/api/wallets", { id: "w-conj", name: "Conta conjunta" });
  await db.replaceMonthData(A, MONTH, [expense({ walletIds: ["w-conj", "default-va"] })], [income({ walletIds: ["default-cltpj"] })]);
  const { expenses, incomes } = await db.getData(A, MONTH);
  assert.deepEqual(expenses[0].walletIds, ["w-conj", "default-va"]);
  assert.equal(expenses[0].paidWithVoucher, true);
  assert.equal(expenses[0].paidWithCltPj, false);
  assert.deepEqual(incomes[0].walletIds, ["default-cltpj"]);
  assert.equal(incomes[0].cltPjIncome, true);
});

test("app antigo: regrava o mês só com as booleanas e a carteira nova continua", async () => {
  await db.replaceMonthData(A, MONTH, [expense({ walletIds: ["w-conj"] })], [income({ walletIds: ["w-conj", "default-va"] })]);
  // o app antigo manda o mesmo item sem walletIds, e marca CLT/PJ no gasto
  await db.replaceMonthData(A, MONTH, [expense({ paidWithCltPj: true })], [income({ voucherIncome: false })]);
  const { expenses, incomes } = await db.getData(A, MONTH);
  assert.deepEqual(expenses[0].walletIds, ["default-cltpj", "w-conj"]);
  assert.deepEqual(incomes[0].walletIds, ["w-conj"], "desmarcar o vale no app antigo tira só o vale");
});

test("linhas de antes das carteiras: walletIds sai das booleanas", async () => {
  await db.pool.query(
    `INSERT INTO expenses (user_email, id, description, category, value, month, paid_with_clt_pj, paid_with_voucher)
     VALUES ($1, 'velho', 'Aluguel', 'Moradia', 1800, $2, true, true)`,
    [A, MONTH]
  );
  const { expenses } = await db.getData(A, MONTH);
  assert.deepEqual(expenses.find((e) => e.id === "velho").walletIds, ["default-cltpj", "default-va"]);
});

test("criação por item (POST) e recorrência levam as carteiras para o mês novo", async () => {
  assert.equal((await post("/api/expenses", { ...expense({ id: "g2", recurrent: true, walletIds: ["w-x"] }), month: MONTH })).status, 201);
  assert.equal((await post("/api/incomes", { ...income({ id: "r2", recurrent: true, voucherIncome: true }), month: MONTH })).status, 201);
  await db.createMonth(A, "2025-04");
  const { expenses, incomes } = await db.getData(A, "2025-04");
  assert.deepEqual(expenses.find((e) => e.description === "Mercado").walletIds, ["w-x"]);
  assert.deepEqual(incomes.find((i) => i.source === "Salário").walletIds, ["default-va"]);
});

test("parcelas seguintes herdam as carteiras", async () => {
  await db.createMonth(A, "2025-04");
  await db.replaceMonthData(A, MONTH, [expense({ id: "p1", installmentTotal: 3, installmentNumber: 1, walletIds: ["w-cartao-casa"] })], []);
  const { expenses } = await db.getData(A, "2025-04");
  assert.deepEqual(expenses.find((e) => e.installmentNumber === 2).walletIds, ["w-cartao-casa"]);
});

test("isolamento: a carteira de A não aparece para B; apagar a conta leva as carteiras", async () => {
  await post("/api/wallets", { id: "w-a", name: "Só da Ana" });
  const names = (await get("/api/wallets", B)).wallets.map((w) => w.name);
  assert.ok(!names.includes("Só da Ana"));
  assert.equal((await put("/api/wallets/w-a", { name: "Invadido" }, B)).status, 404);
  await db.deleteUserData(A);
  const { rows } = await db.pool.query("SELECT 1 FROM wallets WHERE user_email = $1", [A]);
  assert.equal(rows.length, 0);
});

test("migração: com o esquema atual gravado, o cold start não roda os ALTER de novo", async () => {
  const { rows } = await db.pool.query("SELECT 1 FROM app_migrations WHERE id LIKE 'schema_%'");
  assert.equal(rows.length, 1);
  await db.migrate(); // volta antes de abrir a transação
});
