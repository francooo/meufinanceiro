// Listas de compras (fase 1): listas nomeadas, escrita por item, mover, juntar,
// finalizar compra e compatibilidade com o app antigo.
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
const post = (path, body, token) => call("POST", path, body, token);
const patch = (path, body, token) => call("PATCH", path, body, token);
const load = async (token = tokenA) => (await call("GET", "/api/shopping/lists", undefined, token)).json();
const itemsOf = async (listId, token) => (await load(token)).items.filter((i) => i.listId === listId);

test("as listas padrão existem desde o primeiro acesso", async () => {
  const { lists, items } = await load();
  assert.deepEqual(lists.map((l) => [l.id, l.kind, l.name]), [
    ["default-farmacia", "farmacia", "Farmácia"],
    ["default-mercado", "mercado", "Mercado"],
  ]);
  assert.deepEqual(items, []);
});

test("cria lista e item com os campos novos; reenviar não duplica", async () => {
  const r = await post("/api/shopping/lists", { id: "l-churras", kind: "mercado", name: " Churrasco ", budget: 200 });
  assert.equal(r.status, 201);
  assert.equal((await post("/api/shopping/lists", { id: "l-churras", kind: "mercado", name: "Outro" })).status, 200);

  const item = { id: "i-1", listId: "l-churras", title: "Picanha", qty: 2, unit: "kg", brand: "Friboi", sizeValue: 1, sizeUnit: "kg", shelfPrice: 79.9 };
  assert.equal((await post("/api/shopping/items", item)).status, 201);
  assert.equal((await post("/api/shopping/items", { ...item, title: "Outra" })).status, 200);

  const { lists, items } = await load();
  const churras = lists.find((l) => l.id === "l-churras");
  assert.equal(churras.name, "Churrasco");
  assert.equal(churras.budget, 200);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Picanha");
  assert.equal(items[0].kind, "mercado");
  assert.equal(items[0].qty, 2);
  assert.equal(items[0].unit, "kg");
  assert.equal(items[0].shelfPrice, 79.9);
  assert.equal(items[0].addedBy, A);
});

test("validação: tipo, nome, quantidade, unidade e lista inexistente", async () => {
  /* "padaria" poderia ser um tipo cadastrado (list-types.test.mjs): sem ele, 404. */
  assert.equal((await post("/api/shopping/lists", { id: "x", kind: "padaria", name: "Pão" })).status, 404);
  assert.equal((await post("/api/shopping/lists", { id: "x", kind: "default-x", name: "Pão" })).status, 400);
  assert.equal((await post("/api/shopping/lists", { id: "x", kind: "mercado", name: " " })).status, 400);
  assert.equal((await post("/api/shopping/lists", { id: "x", kind: "mercado", name: "A", budget: -1 })).status, 400);
  assert.equal((await post("/api/shopping/items", { id: "i", listId: "default-mercado", title: "" })).status, 400);
  assert.equal((await post("/api/shopping/items", { id: "i", listId: "default-mercado", title: "A", qty: 0 })).status, 400);
  assert.equal((await post("/api/shopping/items", { id: "i", listId: "default-mercado", title: "A", unit: "metro" })).status, 400);
  assert.equal((await post("/api/shopping/items", { id: "i", listId: "nao-existe", title: "A" })).status, 404);
});

test("PATCH de item: campos, carrinho e comprado; DELETE", async () => {
  await load(); // cria as padrão
  await post("/api/shopping/items", { id: "i-1", listId: "default-mercado", title: "Leite", qty: 2 });
  assert.equal((await patch("/api/shopping/items/i-1", { shelfPrice: 5.5, inCart: true })).status, 200);
  let [it] = await itemsOf("default-mercado");
  assert.equal(it.shelfPrice, 5.5);
  assert.match(it.inCartAt, /^\d{4}-\d{2}-\d{2}$/);

  assert.equal((await patch("/api/shopping/items/i-1", { done: true, date: "2025-03-15" })).status, 200);
  [it] = await itemsOf("default-mercado");
  assert.equal(it.doneAt, "2025-03-15");
  assert.equal(it.inCartAt, null, "comprado sai do carrinho");

  assert.equal((await patch("/api/shopping/items/i-1", { title: "" })).status, 400);
  assert.equal((await patch("/api/shopping/items/nao-existe", { title: "X" })).status, 404);
  assert.equal((await call("DELETE", "/api/shopping/items/i-1")).status, 200);
  assert.equal((await itemsOf("default-mercado")).length, 0);
});

test("PATCH de lista: renomear, orçamento e arquivar", async () => {
  await post("/api/shopping/lists", { id: "l-1", kind: "farmacia", name: "Remédios" });
  assert.equal((await patch("/api/shopping/lists/l-1", { name: "Remédios da vó", budget: 150, archived: true })).status, 200);
  const l = (await load()).lists.find((x) => x.id === "l-1");
  assert.equal(l.name, "Remédios da vó");
  assert.equal(l.budget, 150);
  assert.ok(l.archivedAt);
  assert.equal((await patch("/api/shopping/lists/l-1", { archived: false, budget: null })).status, 200);
  const l2 = (await load()).lists.find((x) => x.id === "l-1");
  assert.equal(l2.archivedAt, null);
  assert.equal(l2.budget, null);
  assert.equal((await patch("/api/shopping/lists/nao-existe", { name: "X" })).status, 404);
});

test("mover devolve a origem, e o desfazer manda cada item de volta", async () => {
  await load();
  await post("/api/shopping/lists", { id: "l-churras", kind: "mercado", name: "Churrasco" });
  await post("/api/shopping/items", { id: "a", listId: "l-churras", title: "Carvão" });
  await post("/api/shopping/items", { id: "b", listId: "default-farmacia", title: "Sal grosso" });

  const r = await post("/api/shopping/items/move", { ids: ["a", "b"], toListId: "default-mercado" });
  assert.equal(r.status, 200);
  const { moved } = await r.json();
  assert.deepEqual(moved.sort((x, y) => x.id.localeCompare(y.id)), [
    { id: "a", fromListId: "l-churras" },
    { id: "b", fromListId: "default-farmacia" },
  ]);
  const inMercado = await itemsOf("default-mercado");
  assert.equal(inMercado.length, 2);
  assert.ok(inMercado.every((i) => i.kind === "mercado"), "o tipo acompanha a lista");

  for (const m of moved) await post("/api/shopping/items/move", { ids: [m.id], toListId: m.fromListId });
  assert.deepEqual((await itemsOf("l-churras")).map((i) => i.id), ["a"]);
  const back = await itemsOf("default-farmacia");
  assert.equal(back[0].kind, "farmacia");

  assert.equal((await post("/api/shopping/items/move", { ids: [], toListId: "default-mercado" })).status, 400);
  assert.equal((await post("/api/shopping/items/move", { ids: ["a"], toListId: "nao-existe" })).status, 404);
});

test("juntar arquiva a origem; desfazer = desarquivar e mover de volta", async () => {
  await load();
  await post("/api/shopping/lists", { id: "l-churras", kind: "mercado", name: "Churrasco" });
  await post("/api/shopping/items", { id: "a", listId: "l-churras", title: "Carvão" });
  await post("/api/shopping/items", { id: "b", listId: "l-churras", title: "Picanha" });

  const r = await post("/api/shopping/lists/l-churras/merge", { intoListId: "default-mercado" });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.archived, true);
  assert.equal(out.moved.length, 2);
  assert.equal((await itemsOf("default-mercado")).length, 2);
  assert.ok((await load()).lists.find((l) => l.id === "l-churras").archivedAt);

  await patch("/api/shopping/lists/l-churras", { archived: false });
  await post("/api/shopping/items/move", { ids: out.moved.map((m) => m.id), toListId: "l-churras" });
  assert.equal((await itemsOf("l-churras")).length, 2);

  assert.equal((await post("/api/shopping/lists/l-churras/merge", { intoListId: "l-churras" })).status, 409);
  const def = await (await post("/api/shopping/lists/default-farmacia/merge", { intoListId: "default-mercado" })).json();
  assert.equal(def.archived, false, "a lista padrão nunca é arquivada");
});

test("finalizar compra: marca comprados e lança UM gasto; repetir não duplica", async () => {
  await load();
  await post("/api/shopping/items", { id: "a", listId: "default-mercado", title: "Leite", qty: 2 });
  await post("/api/shopping/items", { id: "b", listId: "default-mercado", title: "Picanha", qty: 1.2, unit: "kg" });
  await post("/api/shopping/items", { id: "c", listId: "default-mercado", title: "Pão" });
  await patch("/api/shopping/items/a", { inCart: true, shelfPrice: 5 }); // 2 × 5 = 10
  await patch("/api/shopping/items/b", { inCart: true, shelfPrice: 95.5 }); // pesado: preço = total
  // "c" fica fora do carrinho

  const body = { month: MONTH, date: "2025-03-20", createExpense: true, expenseId: "g-compra", store: "Atacadão", paymentMethod: "Pix" };
  const r = await post("/api/shopping/lists/default-mercado/checkout", body);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, count: 2, total: 105.5, expenseCreated: true });

  const items = await itemsOf("default-mercado");
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId.a.doneAt, "2025-03-20");
  assert.equal(byId.a.inCartAt, null);
  assert.equal(byId.c.doneAt, null);

  const { expenses } = await db.getData(A, MONTH);
  assert.equal(expenses.length, 1);
  assert.equal(expenses[0].description, "Atacadão");
  assert.equal(expenses[0].value, 105.5);
  assert.equal(expenses[0].category, "Casa / Utilidades");
  assert.equal(expenses[0].paymentMethod, "Pix");

  const again = await (await post("/api/shopping/lists/default-mercado/checkout", body)).json();
  assert.equal(again.count, 0);
  assert.equal((await db.getData(A, MONTH)).expenses.length, 1);
});

test("finalizar compra sem gasto, e com mês inexistente não marca nada", async () => {
  await load();
  await post("/api/shopping/items", { id: "a", listId: "default-farmacia", title: "Dipirona", value: 12 });
  await patch("/api/shopping/items/a", { inCart: true });

  const bad = await post("/api/shopping/lists/default-farmacia/checkout", { month: "2030-01", date: "2030-01-02", createExpense: true, expenseId: "g-x" });
  assert.equal(bad.status, 404);
  assert.equal((await itemsOf("default-farmacia"))[0].doneAt, null, "falhou antes de marcar");

  const r = await (await post("/api/shopping/lists/default-farmacia/checkout", { date: "2025-03-05", createExpense: false })).json();
  assert.deepEqual(r, { ok: true, count: 1, total: 12, expenseCreated: false });
  assert.equal((await db.getData(A, MONTH)).expenses.length, 0);

  assert.equal((await post("/api/shopping/lists/default-farmacia/checkout", { date: "ontem" })).status, 400);
  assert.equal((await post("/api/shopping/lists/default-farmacia/checkout", { date: "2025-03-05", createExpense: true, month: MONTH })).status, 400);
});

test("app antigo: o PUT só substitui a lista padrão e preserva os campos novos", async () => {
  await load();
  await post("/api/shopping/lists", { id: "l-churras", kind: "mercado", name: "Churrasco" });
  await post("/api/shopping/items", { id: "x", listId: "l-churras", title: "Carvão" });
  await post("/api/shopping/items", { id: "a", listId: "default-mercado", title: "Leite", brand: "Italac", qty: 2 });
  await patch("/api/shopping/items/a", { inCart: true, shelfPrice: 5 });

  const old = await (await call("GET", "/api/shopping?list=mercado")).json();
  assert.deepEqual(old.items.map((i) => i.id), ["a"], "o app antigo só vê a lista padrão");

  const put = await call("PUT", "/api/shopping?list=mercado", { items: [{ id: "a", title: "Leite integral" }, { id: "n", title: "Arroz", quantity: "5 kg" }] });
  assert.equal(put.status, 200);

  assert.deepEqual((await itemsOf("l-churras")).map((i) => i.id), ["x"], "Churrasco continua lá");
  const byId = Object.fromEntries((await itemsOf("default-mercado")).map((i) => [i.id, i]));
  assert.equal(byId.a.title, "Leite integral");
  assert.equal(byId.a.brand, "Italac");
  assert.equal(byId.a.shelfPrice, 5);
  assert.ok(byId.a.inCartAt);
  assert.equal(byId.n.qty, 5);
  assert.equal(byId.n.unit, "kg");

  // criação antiga (assistente) cai na lista padrão
  assert.equal((await post("/api/shopping?list=farmacia", { id: "f", title: "Dipirona", quantity: "2" })).status, 201);
  const [f] = await itemsOf("default-farmacia");
  assert.equal(f.qty, 2);
  assert.equal(f.unit, "un");
});

test("isolamento: B não vê nem altera listas e itens de A", async () => {
  await post("/api/shopping/lists", { id: "l-a", kind: "mercado", name: "Da Ana" });
  await post("/api/shopping/items", { id: "i-a", listId: "l-a", title: "Café" });

  const b = await load(tokenB);
  assert.ok(!b.lists.some((l) => l.id === "l-a"));
  assert.equal(b.items.length, 0);
  assert.equal((await patch("/api/shopping/items/i-a", { title: "Hack" }, tokenB)).status, 404);
  assert.equal((await patch("/api/shopping/lists/l-a", { name: "Hack" }, tokenB)).status, 404);
  assert.equal((await post("/api/shopping/items", { id: "i-b", listId: "l-a", title: "X" }, tokenB)).status, 404);
  assert.equal((await post("/api/shopping/items/move", { ids: ["i-a"], toListId: "default-mercado" }, tokenB)).status, 200);
  assert.equal((await post("/api/shopping/lists/l-a/merge", { intoListId: "default-mercado" }, tokenB)).status, 404);
  await call("DELETE", "/api/shopping/items/i-a", undefined, tokenB);

  const [mine] = await itemsOf("l-a");
  assert.equal(mine.title, "Café", "nada de A mudou");
});

test("migração: itens antigos vão para a lista padrão e '5 kg' vira quantidade", async () => {
  await db.pool.query(
    `INSERT INTO shopping_items (user_email, id, list_type, title, value, note, quantity)
     VALUES ($1, 'v1', 'mercado', 'Arroz', 0, '', '5 kg'), ($1, 'v2', 'farmacia', 'Fralda', 0, '', 'pacote grande')`,
    [A]
  );
  await db.pool.query("DELETE FROM app_migrations WHERE id = 'shopping_qty_v1'");
  await db.migrate({ force: true });

  const { rows: lists } = await db.pool.query("SELECT id FROM shopping_lists WHERE user_email = $1 ORDER BY id", [A]);
  assert.deepEqual(lists.map((l) => l.id), ["default-farmacia", "default-mercado"]);
  const { items } = await load();
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId.v1.listId, "default-mercado");
  assert.equal(byId.v1.qty, 5);
  assert.equal(byId.v1.unit, "kg");
  assert.equal(byId.v2.listId, "default-farmacia");
  assert.equal(byId.v2.qty, null);
  assert.equal(byId.v2.quantity, "pacote grande");
});

test("excluir a conta apaga as listas", async () => {
  await post("/api/shopping/lists", { id: "l-a", kind: "mercado", name: "Da Ana" });
  await db.deleteUserData(A);
  const { rowCount } = await db.pool.query("SELECT 1 FROM shopping_lists WHERE user_email = $1", [A]);
  assert.equal(rowCount, 0);
});
