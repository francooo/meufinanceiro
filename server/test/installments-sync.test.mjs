// Sincronizacao de parcelas: nao duplicar uma parcela que ja esta no mes em
// outro grupo (caso real: "Emprestimo atos" 3/22 e 3/36 lado a lado).
// Mesmo Postgres local dos outros testes — nunca aponte para o Neon:
//   docker run -d --name mf-test-pg -e POSTGRES_PASSWORD=teste -e POSTGRES_DB=mf -p 127.0.0.1:55432:5432 postgres:16-alpine
//   npm run test:server
import { test, after, beforeEach } from "node:test";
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

const A = "ana@exemplo.com";
// meses no futuro: a regra de grupos legados ("so do mes corrente em diante")
// nao interfere, e os grupos aqui sao explicitos
const OUT = "2030-10";
const NOV = "2030-11";
const DEZ = "2030-12";

after(async () => {
  await db.pool.end();
});

beforeEach(async () => {
  await db.pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.migrate();
  await db.ensureUser(A, "Ana");
});

const parcela = (id, group, number, total, value, extra = {}) => ({
  id,
  description: "Empréstimo atos",
  category: "Cartões / Financeiro",
  value,
  installmentTotal: total,
  installmentNumber: number,
  installmentGroup: group,
  paidWithCltPj: true,
  ...extra,
});

const parcelasDe = async (month) =>
  (await db.getData(A, month)).expenses
    .map((e) => `${e.value} ${e.installmentNumber}/${e.installmentTotal}`)
    .sort();

test("compra partida em dois grupos (total editado) não ganha parcela duplicada", async () => {
  // Estado do caso real: dez e nov ficaram com /22, outubro foi editado para /36
  // e caiu em outro grupo.
  await db.replaceMonthData(A, DEZ, [parcela("d1", "g-22", 3, 22, 574)], []);
  await db.replaceMonthData(A, NOV, [parcela("n1", "g-22", 2, 22, 574)], []);
  const synced = await db.replaceMonthData(A, OUT, [parcela("o1", "g-36", 1, 36, 574)], []);

  assert.deepEqual(await parcelasDe(NOV), ["574 2/22"], "novembro sem 2/36 duplicada");
  assert.deepEqual(await parcelasDe(DEZ), ["574 3/22"], "dezembro sem 3/36 duplicada");
  assert.deepEqual(synced, [], "nenhum mês ganhou parcela");

  // Abrir o mês (GET /api/data) também não cria.
  assert.equal(await db.syncMonth(A, DEZ), 0);
  assert.deepEqual(await parcelasDe(DEZ), ["574 3/22"]);
});

test("empréstimos diferentes com o mesmo nome continuam sincronizando", async () => {
  // Dezembro já tem a parcela do empréstimo de 574; o de 382 (outro grupo,
  // mesmo nome, mesmo número) precisa ganhar a sua.
  await db.replaceMonthData(A, DEZ, [parcela("d1", "g-574", 3, 36, 574)], []);
  await db.replaceMonthData(A, NOV, [parcela("n1", "g-574", 2, 36, 574)], []);
  await db.replaceMonthData(A, OUT, [parcela("o2", "g-382", 1, 36, 382)], []);

  assert.deepEqual(await parcelasDe(NOV), ["382 2/36", "574 2/36"]);
  assert.deepEqual(await parcelasDe(DEZ), ["382 3/36", "574 3/36"]);
});

test("compra comum segue criando as parcelas seguintes nos meses que existem", async () => {
  await db.replaceMonthData(A, DEZ, [], []);
  await db.replaceMonthData(A, NOV, [], []);
  const synced = await db.replaceMonthData(A, OUT, [parcela("o3", "g-8", 1, 8, 634)], []);

  assert.deepEqual(await parcelasDe(NOV), ["634 2/8"]);
  assert.deepEqual(await parcelasDe(DEZ), ["634 3/8"]);
  assert.deepEqual(synced.sort(), [NOV, DEZ]);
});
