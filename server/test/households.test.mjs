// Casa (fase 3): convite por código, listas compartilhadas por escolha,
// isolamento de quem não mora na casa, sair e excluir a conta.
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
const C = "carla@exemplo.com";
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
  for (const [e, n] of [[A, "Ana"], [B, "Bruno"], [C, "Carla"]]) {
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
const patch = (path, body, who) => call("PATCH", path, body, who);
const load = async (who = A) => (await call("GET", "/api/shopping/lists", undefined, who)).json();
const houses = async (who = A) => (await (await call("GET", "/api/households", undefined, who)).json()).households;

/* Ana cria a casa e convida; Bruno entra com o código. */
async function casaDaAnaComBruno() {
  assert.equal((await post("/api/households", { id: "h1", name: "Apê" })).status, 201);
  const inv = await post("/api/households/h1/invite", {});
  assert.equal(inv.status, 200);
  const { code } = await inv.json();
  assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  const join = await post("/api/households/join", { code: code.toLowerCase() }, B);
  assert.equal(join.status, 200);
  return code;
}

test("convite: entra com o código uma vez só, e só quem administra convida", async () => {
  const code = await casaDaAnaComBruno();
  const [h] = await houses(B);
  assert.equal(h.name, "Apê");
  assert.equal(h.myRole, "member");
  assert.deepEqual(h.members.map((m) => [m.email, m.role, m.name]), [[A, "owner", "Ana"], [B, "member", "Bruno"]]);

  // uso único e resposta igual para código errado
  assert.equal((await post("/api/households/join", { code }, C)).status, 400);
  assert.equal((await post("/api/households/join", { code: "0000-0000" }, C)).status, 400);
  assert.deepEqual(await houses(C), []);

  // morador não convida nem renomeia; repetir a criação não duplica
  assert.equal((await post("/api/households/h1/invite", {}, B)).status, 403);
  assert.equal((await patch("/api/households/h1", { name: "Outro" }, B)).status, 403);
  assert.equal((await post("/api/households", { id: "h1", name: "Apê" })).status, 200);
  // id de casa alheia não vira entrada nela
  assert.equal((await post("/api/households", { id: "h1", name: "Invasão" }, C)).status, 409);
  assert.deepEqual(await houses(C), []);
  // quem não mora não convida
  assert.equal((await post("/api/households/h1/invite", {}, C)).status, 404);
});

test("lista compartilhada: moradores veem e editam, quem não mora não alcança, o gasto vai para quem finalizou", async () => {
  await casaDaAnaComBruno();
  await post("/api/shopping/lists", { id: "churras", kind: "mercado", name: "Churrasco" });
  await post("/api/shopping/items", { id: "i1", listId: "churras", title: "Carvão" });

  // as listas padrão continuam pessoais
  assert.equal((await post("/api/shopping/lists/default-mercado/share", { householdId: "h1" })).status, 409);
  // só casa onde a pessoa mora
  assert.equal((await post("/api/shopping/lists/churras/share", { householdId: "h1" }, C)).status, 404);

  const share = await (await post("/api/shopping/lists/churras/share", { householdId: "h1" })).json();
  assert.deepEqual(share, { ok: true, changed: true, fromHouseholdId: null });

  const viewB = await load(B);
  const list = viewB.lists.find((l) => l.id === "churras");
  assert.equal(list.householdId, "h1");
  assert.equal(list.householdName, "Apê");
  assert.ok(viewB.items.some((i) => i.id === "i1"));

  // Bruno adiciona; Ana vê com o nome dele
  assert.equal((await post("/api/shopping/items", { id: "i2", listId: "churras", title: "Picanha", qty: 1 }, B)).status, 201);
  const i2 = (await load(A)).items.find((i) => i.id === "i2");
  assert.equal(i2.addedBy, B);
  assert.equal(i2.addedByName, "Bruno");

  // Carla não vê nem mexe
  const viewC = await load(C);
  assert.ok(!viewC.lists.some((l) => l.id === "churras"));
  assert.ok(!viewC.items.some((i) => i.id === "i1"));
  assert.equal((await patch("/api/shopping/items/i1", { inCart: true }, C)).status, 404);
  assert.equal((await post("/api/shopping/items", { id: "x", listId: "churras", title: "Intruso" }, C)).status, 404);
  assert.equal((await post("/api/shopping/lists/churras/checkout", { date: "2025-03-20" }, C)).status, 404);

  // Bruno finaliza: o gasto é dele, não da Ana
  await patch("/api/shopping/items/i1", { inCart: true, shelfPrice: 30 }, B);
  await patch("/api/shopping/items/i2", { inCart: true, shelfPrice: 90 }, A);
  const body = { month: MONTH, date: "2025-03-20", createExpense: true, expenseId: "g1" };
  const out = await (await post("/api/shopping/lists/churras/checkout", body, B)).json();
  assert.equal(out.total, 120);
  assert.equal((await db.getData(B, MONTH)).expenses.length, 1);
  assert.equal((await db.getData(A, MONTH)).expenses.length, 0);
  assert.equal((await load(A)).items.find((i) => i.id === "i1").doneAt, "2025-03-20");
});

test("mover entre a lista pessoal e a da casa, tornar pessoal e desfazer", async () => {
  await casaDaAnaComBruno();
  await post("/api/shopping/lists", { id: "casa-lista", kind: "mercado", name: "Da casa", householdId: "h1" });
  assert.equal((await post("/api/shopping/lists", { id: "default-x", kind: "mercado", name: "X", householdId: "h1" })).status, 400);
  assert.equal((await post("/api/shopping/lists", { id: "y", kind: "mercado", name: "Y", householdId: "h1" }, C)).status, 404);
  await load(); // as listas padrão nascem na primeira leitura, como no app
  assert.equal((await post("/api/shopping/items", { id: "p1", listId: "default-mercado", title: "Leite" })).status, 201);

  const mv = await (await post("/api/shopping/items/move", { ids: ["p1"], toListId: "casa-lista" })).json();
  assert.deepEqual(mv.moved, [{ id: "p1", fromListId: "default-mercado" }]);
  assert.ok((await load(B)).items.some((i) => i.id === "p1"));
  await post("/api/shopping/items/move", { ids: ["p1"], toListId: "default-mercado" });
  assert.ok(!(await load(B)).items.some((i) => i.id === "p1"));

  const priv = await (await post("/api/shopping/lists/casa-lista/share", { householdId: null }, B)).json();
  assert.deepEqual(priv, { ok: true, changed: true, fromHouseholdId: "h1" });
  assert.ok(!(await load(A)).lists.some((l) => l.id === "casa-lista"));
  await post("/api/shopping/lists/casa-lista/share", { householdId: "h1" }, B);
  assert.ok((await load(A)).lists.some((l) => l.id === "casa-lista" && l.householdId === "h1"));
});

test("sair da casa: perde o acesso, a lista fica com quem ficou; a última pessoa leva as listas", async () => {
  await casaDaAnaComBruno();
  await post("/api/shopping/lists", { id: "l1", kind: "mercado", name: "Da casa", householdId: "h1" }, B);
  await post("/api/shopping/items", { id: "i1", listId: "l1", title: "Arroz" }, B);

  // morador não tira ninguém; quem administra tira
  assert.equal((await call("DELETE", `/api/households/h1/members/${A}`, undefined, B)).status, 403);

  // Ana (dona) sai: Bruno assume, a lista fica
  assert.deepEqual(await (await call("DELETE", `/api/households/h1/members/${A}`)).json(), { ok: true, dissolved: false });
  assert.ok(!(await load(A)).lists.some((l) => l.id === "l1"));
  const [h] = await houses(B);
  assert.equal(h.myRole, "owner");

  // Bruno, o último, sai: a lista volta a ser pessoal dele
  assert.deepEqual(await (await call("DELETE", `/api/households/h1/members/${B}`, undefined, B)).json(), { ok: true, dissolved: true });
  const viewB = await load(B);
  const l1 = viewB.lists.find((l) => l.id === "l1");
  assert.equal(l1.householdId, null);
  assert.ok(viewB.items.some((i) => i.id === "i1"));
  assert.deepEqual(await houses(B), []);
});

test("excluir a conta: sai das casas e o e-mail some do 'quem adicionou'", async () => {
  await casaDaAnaComBruno();
  await post("/api/shopping/lists", { id: "l1", kind: "mercado", name: "Da casa", householdId: "h1" });
  await post("/api/shopping/items", { id: "i1", listId: "l1", title: "Café" }, B);
  await db.deleteUserData(B);
  const [h] = await houses(A);
  assert.deepEqual(h.members.map((m) => m.email), [A]);
  const i1 = (await load(A)).items.find((i) => i.id === "i1");
  assert.equal(i1.addedBy, null);

  // a última pessoa apagando a conta leva a casa e as listas dela
  await db.deleteUserData(A);
  const { rows } = await db.pool.query("SELECT COUNT(*)::int AS n FROM shopping_lists WHERE user_email = 'casa:h1'");
  assert.equal(rows[0].n, 0);
  const { rows: hs } = await db.pool.query("SELECT COUNT(*)::int AS n FROM households");
  assert.equal(hs[0].n, 0);
});
