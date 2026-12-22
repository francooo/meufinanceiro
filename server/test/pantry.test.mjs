// Despensa (fase 6): pessoal pelas notas e listas, da casa pelas listas da casa.
// Marcas "acabou"/"ainda tenho" e isolamento.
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

const pantry = async (who = A, today = "2026-12-22") => (await (await call("GET", `/api/pantry?today=${today}`, undefined, who)).json()).pantries;

test("despensa: pessoal e da casa, marcas e isolamento", async () => {
  await casaDaAnaComBruno();
  await load(A); // listas padrão
  // pessoal da Ana: café comprado pela lista em duas idas
  await post("/api/shopping/items", { id: "c1", listId: "default-mercado", title: "Café" });
  await post("/api/shopping/items", { id: "c2", listId: "default-mercado", title: "Café" });
  await patch("/api/shopping/items/c1", { done: true, date: "2026-11-22" });
  await patch("/api/shopping/items/c2", { done: true, date: "2026-12-02" });
  // da casa: arroz comprado pelo Bruno e pela Ana
  await post("/api/shopping/lists", { id: "casa", kind: "mercado", name: "Da casa", householdId: "h1" });
  await post("/api/shopping/items", { id: "a1", listId: "casa", title: "Arroz" }, B);
  await post("/api/shopping/items", { id: "a2", listId: "casa", title: "Arroz" });
  await patch("/api/shopping/items/a1", { done: true, date: "2026-11-01" }, B);
  await patch("/api/shopping/items/a2", { done: true, date: "2026-12-01" });

  assert.equal((await call("GET", "/api/pantry?today=hoje")).status, 400);
  const [mine, house] = await pantry(A);
  assert.equal(mine.householdId, null);
  assert.deepEqual(mine.items.map((i) => [i.key, i.status]), [["cafe", "out"]]);
  assert.equal(house.householdId, "h1");
  assert.equal(house.name, "Apê");
  assert.deepEqual(house.items.map((i) => [i.key, i.cycleDays, i.daysLeft]), [["arroz", 30, 9]]);

  // Bruno vê a da casa, não a pessoal da Ana
  const [bMine, bHouse] = await pantry(B);
  assert.deepEqual(bMine.items, []);
  assert.equal(bHouse.items[0].key, "arroz");

  // marca na casa vale para os dois; quem não mora não marca
  assert.equal((await post("/api/pantry/marks", { householdId: "h1", key: "arroz", kind: "out", date: "2026-12-22" }, B)).status, 200);
  assert.equal((await pantry(A))[1].items[0].status, "out");
  assert.equal((await post("/api/pantry/marks", { householdId: "h1", key: "arroz", kind: "out", date: "2026-12-22" }, C)).status, 404);
  assert.equal((await post("/api/pantry/marks", { key: "x", kind: "talvez", date: "2026-12-22" })).status, 400);
  // apagar a marca volta à previsão
  await post("/api/pantry/marks", { householdId: "h1", key: "arroz", kind: null, date: "2026-12-22" });
  assert.equal((await pantry(A))[1].items[0].status, "ok");
  // Carla não vê nada de ninguém
  const cp = await pantry(C);
  assert.equal(cp.length, 1);
  assert.deepEqual(cp[0].items, []);
});
