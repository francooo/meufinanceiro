// Tipos de lista: criar/renomear/arquivar, lista de um tipo novo com Modo
// Mercado e finalizar compra na categoria do tipo, casa compartilhada e isolamento.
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
const patch = (path, body, who) => call("PATCH", path, body, who);
const shop = (who) => get("/api/shopping/lists", who);

const PET = { id: "t-pet", name: "Pet shop", color: "#2F9E44", icon: "PawPrint", categoryId: "default-lazer" };

test("tipos: criar (retry devolve o mesmo id), nome repetido e embutido são recusados", async () => {
  assert.equal((await post("/api/list-types", PET)).status, 201);
  const again = await post("/api/list-types", PET);
  assert.equal(again.status, 201);
  assert.equal((await again.json()).id, "t-pet");
  assert.equal((await post("/api/list-types", { ...PET, id: "t-2", name: "pet SHOP" })).status, 409);
  assert.equal((await post("/api/list-types", { id: "t-3", name: "Farmácia" })).status, 400);
  assert.equal((await post("/api/list-types", { id: "mercado", name: "Outro" })).status, 400);
  assert.equal((await post("/api/list-types", { id: "default-x", name: "Outro" })).status, 400);
  assert.equal((await post("/api/list-types", { id: "t-4", name: "X", icon: "Nada" })).status, 400);
  assert.equal((await post("/api/list-types", { id: "t-5", name: "X", color: "verde" })).status, 400);

  const { types } = await get("/api/list-types");
  assert.deepEqual(types.map((t) => [t.id, t.name, t.icon, t.categoryId, t.archived, t.mine]), [
    ["t-pet", "Pet shop", "PawPrint", "default-lazer", false, true],
  ]);
});

test("tipos: renomear, trocar categoria, arquivar e reativar pelo nome", async () => {
  await post("/api/list-types", PET);
  await post("/api/list-types", { id: "t-obra", name: "Construção", icon: "Hammer" });
  assert.equal((await put("/api/list-types/t-pet", { name: "Construção" })).status, 409);
  assert.equal((await put("/api/list-types/nao-existe", { name: "Y" })).status, 404);
  assert.equal((await put("/api/list-types/t-pet", { name: "Bichos", categoryId: null })).status, 200);
  assert.equal((await put("/api/list-types/t-pet", { archived: true })).status, 200);
  let { types } = await get("/api/list-types");
  assert.deepEqual(types.map((t) => [t.id, t.name, t.categoryId, t.archived]), [
    ["t-obra", "Construção", null, false],
    ["t-pet", "Bichos", null, true],
  ]);
  /* criar de novo com o mesmo nome reativa o arquivado (sem duplicar) */
  const r = await post("/api/list-types", { id: "t-novo", name: "bichos", icon: "Gift" });
  assert.equal((await r.json()).id, "t-pet");
  ({ types } = await get("/api/list-types"));
  assert.deepEqual(types.find((t) => t.id === "t-pet"), {
    id: "t-pet", name: "Bichos", color: "#2F9E44", icon: "Gift", categoryId: null, archived: false, mine: true,
  });
});

test("tipos: lista do tipo novo, finalizar compra na categoria do tipo", async () => {
  await get("/api/categories"); // cria as categorias padrão da conta
  await post("/api/list-types", PET);
  assert.equal((await post("/api/shopping/lists", { id: "l-pet", kind: "t-pet", name: "Ração do mês" })).status, 201);
  /* tipo de outra pessoa ou inexistente não serve */
  assert.equal((await post("/api/shopping/lists", { id: "l-x", kind: "t-nada", name: "X" })).status, 404);
  assert.equal((await post("/api/shopping/lists", { id: "l-y", kind: "t-pet", name: "Y" }, B)).status, 404);

  await post("/api/shopping/items", { id: "i1", listId: "l-pet", title: "Ração 10 kg", qty: 1 });
  await patch("/api/shopping/items/i1", { inCart: true, shelfPrice: 180 });
  const out = await (await post("/api/shopping/lists/l-pet/checkout", {
    month: MONTH, date: "2025-03-10", createExpense: true, expenseId: "g-pet",
  })).json();
  assert.deepEqual(out, { ok: true, count: 1, total: 180, expenseCreated: true });
  const { expenses } = await db.getData(A, MONTH);
  assert.equal(expenses[0].description, "Ração do mês");
  assert.equal(expenses[0].category, "Lazer / Hobbies");

  const s = await shop();
  assert.equal(s.lists.find((l) => l.id === "l-pet").kind, "t-pet");
  assert.equal(s.items.find((i) => i.id === "i1").kind, "t-pet");
  assert.deepEqual(s.types.map((t) => t.id), ["t-pet"]);
  /* arquivar o tipo não apaga a lista */
  await put("/api/list-types/t-pet", { archived: true });
  assert.ok((await shop()).lists.some((l) => l.id === "l-pet"));
  /* e sem tipo arquivado não se cria lista nova nele */
  assert.equal((await post("/api/shopping/lists", { id: "l-pet2", kind: "t-pet", name: "Z" })).status, 404);
});

test("tipos: o morador da casa enxerga o tipo da lista compartilhada e cria listas nele", async () => {
  await post("/api/households", { id: "h1", name: "Apê" });
  const { code } = await (await post("/api/households/h1/invite", {})).json();
  assert.equal((await post("/api/households/join", { code }, B)).status, 200);

  await post("/api/list-types", PET);
  await post("/api/shopping/lists", { id: "l-casa", kind: "t-pet", name: "Ração", householdId: "h1" });
  const b = await shop(B);
  assert.ok(b.lists.some((l) => l.id === "l-casa" && l.kind === "t-pet"));
  assert.deepEqual(b.types, [
    { id: "t-pet", name: "Pet shop", color: "#2F9E44", icon: "PawPrint", categoryId: null, archived: false, mine: false },
  ]);
  /* o Bruno não pode editar o cadastro da Ana, mas pode criar lista no tipo */
  assert.equal((await put("/api/list-types/t-pet", { name: "Meu" }, B)).status, 404);
  assert.equal((await post("/api/shopping/lists", { id: "l-b", kind: "t-pet", name: "Petiscos" }, B)).status, 201);

  /* a Ana apaga a conta: a lista da casa continua, num tipo genérico */
  await db.deleteUserData(A);
  const after = await shop(B);
  assert.ok(after.lists.some((l) => l.id === "l-casa" || l.id === "l-b"));
  assert.deepEqual(after.types.map((t) => [t.id, t.name, t.mine]), [["t-pet", "Outras listas", false]]);
});

test("tipos: cada conta vê só os seus", async () => {
  await post("/api/list-types", PET);
  assert.deepEqual((await get("/api/list-types", B)).types, []);
  assert.deepEqual((await shop(B)).types, []);
  assert.equal((await put("/api/list-types/t-pet", { archived: true }, B)).status, 404);
});
