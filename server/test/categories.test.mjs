// Cadastro de categorias: padrão por conta, criar, renomear levando o nome
// para os gastos, arquivar e isolamento entre contas.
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
const reg = async (who = A) => (await (await call("GET", "/api/categories", undefined, who)).json());
const exp = (id, category) => ({ id, description: id, category, value: 10, recurrent: false });

test("categorias: padrão, importa as usadas, cria, renomeia nos gastos, arquiva e isola", async () => {
  await db.replaceMonthData(A, MONTH, [exp("e1", "Pet"), exp("e2", "Moradia")], []);
  await db.replaceSerasaItems(A, [{ id: "s1", description: "Loja", category: "Crediário", value: 50 }]);

  let r = await reg();
  const names = (scope) => r.registry.filter((c) => c.scope === scope && !c.archived).map((c) => c.name);
  assert.equal(names("expense").length, 12);
  assert.ok(names("expense").includes("Alimentação"));
  assert.ok(names("expense").includes("Pet"));
  assert.ok(names("debt").includes("Crediário"));
  assert.equal(r.registry.find((c) => c.id === "default-cartoes").role, "cards");
  assert.deepEqual(r.categories, names("expense"));
  // repetir o GET não duplica
  assert.equal((await reg()).registry.length, r.registry.length);

  // criar: id do cliente; repetir o envio devolve o mesmo, nome repetido é conflito
  assert.equal((await post("/api/categories", { id: "c1", name: "Mercado", color: "#2F9E44", icon: "ShoppingCart" })).status, 201);
  assert.equal((await post("/api/categories", { id: "c1", name: "Mercado" })).status, 201);
  assert.equal((await post("/api/categories", { name: "mercado" })).status, 409);
  assert.equal((await post("/api/categories", { name: "X", icon: "<script>" })).status, 400);
  assert.equal((await post("/api/categories", { name: "X", scope: "outra" })).status, 400);
  // o mesmo nome em outro escopo pode
  assert.equal((await post("/api/categories", { name: "Mercado", scope: "debt" })).status, 201);

  // renomear leva o nome para os gastos da Ana
  assert.equal((await put("/api/categories/default-moradia", { name: "Casa própria" })).status, 200);
  const { expenses } = await db.getData(A, MONTH);
  assert.equal(expenses.find((e) => e.id === "e2").category, "Casa própria");
  assert.equal((await put("/api/categories/default-saude", { name: "pet" })).status, 409);

  // arquivar tira dos nomes; criar de novo reativa
  assert.equal((await put("/api/categories/c1", { archived: true })).status, 200);
  r = await reg();
  assert.ok(!r.categories.includes("Mercado"));
  assert.equal((await post("/api/categories", { name: "Mercado" })).status, 201);
  assert.ok((await reg()).categories.includes("Mercado"));

  // isolamento: o Bruno só vê as padrão dele e não mexe nas da Ana
  const rb = await reg(B);
  assert.ok(!rb.categories.includes("Pet") && !rb.categories.includes("Mercado"));
  assert.ok(rb.categories.includes("Moradia"));
  assert.equal((await put("/api/categories/c1", { name: "Hack" }, B)).status, 404);
  assert.equal((await put("/api/categories/default-moradia", { name: "Do Bruno" }, B)).status, 200);
  assert.ok((await reg()).categories.includes("Casa própria"));
  assert.equal((await db.getData(A, MONTH)).expenses.find((e) => e.id === "e2").category, "Casa própria");

  // excluir a conta leva o cadastro junto
  await db.deleteUserData(A);
  const { rows } = await db.pool.query("SELECT 1 FROM categories WHERE user_email = $1", [A]);
  assert.equal(rows.length, 0);
});

/* Valor diferente em cada nota: a mesma loja, data e total seria nota repetida. */
const nota = (id, kind = "mercado") => {
  const v = 10 + Number(id.slice(1));
  return {
    id, store: { name: "Mercado X" }, date: "2025-03-14", kind, total: v, discount: 0,
    items: [{ name: "Arroz", qty: 1, unit: "un", unitPrice: v, total: v }],
    createExpense: true, expenseId: "g-" + id,
  };
};
const lastCategory = async (id) => (await db.getData(A, MONTH)).expenses.find((e) => e.id === "g-" + id).category;

test("Alimentação: a criada pela pessoa vira a padrão, sem duplicar, e o tipo de lista segue apontando", async () => {
  await db.pool.query(
    "INSERT INTO categories (user_email, id, scope, name, color, icon) VALUES ($1, 'minha-alim', 'expense', 'alimentação', '#2F9E44', 'Utensils')",
    [A]
  );
  await db.pool.query(
    "INSERT INTO list_types (user_email, id, name, color, icon, category_id) VALUES ($1, 't-feira', 'Feira', '#2F9E44', 'Leaf', 'minha-alim')",
    [A]
  );
  const r = await reg();
  const alim = r.registry.filter((c) => c.scope === "expense" && c.name.toLowerCase() === "alimentação");
  assert.equal(alim.length, 1);
  assert.equal(alim[0].id, "default-alimentacao");
  assert.equal(alim[0].name, "alimentação", "nome, cor e ícone da pessoa ficam");
  assert.equal(alim[0].icon, "Utensils");
  const { rows } = await db.pool.query("SELECT category_id FROM list_types WHERE user_email = $1 AND id = 't-feira'", [A]);
  assert.equal(rows[0].category_id, "default-alimentacao");
  assert.equal((await reg()).registry.length, r.registry.length, "repetir não duplica");
  // B não é afetado e recebe a padrão
  assert.ok((await reg(B)).registry.some((c) => c.id === "default-alimentacao" && c.name === "Alimentação"));
});

test("nota sem categoria escolhida: mercado em Alimentação (pelo id), farmácia em Saúde, arquivada cai em Casa", async () => {
  await reg();
  assert.equal((await post("/api/receipts", nota("n1"))).status, 201);
  assert.equal(await lastCategory("n1"), "Alimentação");
  assert.equal((await post("/api/receipts", nota("n2", "farmacia"))).status, 201);
  assert.equal(await lastCategory("n2"), "Saúde");
  // renomeada: segue o id
  assert.equal((await put("/api/categories/default-alimentacao", { name: "Comida" })).status, 200);
  assert.equal((await post("/api/receipts", nota("n3"))).status, 201);
  assert.equal(await lastCategory("n3"), "Comida");
  // arquivada: vai para Casa / Utilidades
  assert.equal((await put("/api/categories/default-alimentacao", { archived: true })).status, 200);
  assert.equal((await post("/api/receipts", nota("n4"))).status, 201);
  assert.equal(await lastCategory("n4"), "Casa / Utilidades");
  // a escolhida pela pessoa sempre manda
  assert.equal((await post("/api/receipts", { ...nota("n5"), category: "Lazer / Hobbies" })).status, 201);
  assert.equal(await lastCategory("n5"), "Lazer / Hobbies");
});
