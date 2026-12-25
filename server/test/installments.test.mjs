// Compras parceladas: o vínculo entre parcelas, a sincronização com meses que já
// existem, "esta e as próximas" e a visão de parcelados.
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

const purchase = (extra = {}) => ({
  id: "tv", description: "Televisão", category: "Casa", value: 300, paymentMethod: "Cartão X",
  installmentTotal: 10, installmentNumber: 1, purchaseTotal: 3000, dueDate: "2030-12-31", ...extra,
});

const parcels = async (month, email = A) =>
  (await db.getData(email, month)).expenses.filter((e) => e.installmentTotal != null);

async function months(...list) {
  for (const m of list) await db.replaceMonthData(A, m, [], []);
}

test("compra lançada em dezembro chega a janeiro e fevereiro já criados, sem duplicar", async () => {
  await months(DEC, JAN, FEB);
  const synced = await db.replaceMonthData(A, DEC, [purchase()], []);
  assert.deepEqual(synced, [JAN, FEB]);

  const [jan] = await parcels(JAN);
  const [feb] = await parcels(FEB);
  assert.equal(jan.installmentNumber, 2);
  assert.equal(feb.installmentNumber, 3);
  assert.equal(jan.installmentGroup, "tv");
  assert.equal(feb.installmentGroup, "tv");
  assert.equal(jan.dueDate, "2031-01-31");
  assert.equal(feb.dueDate, "2031-02-28");
  assert.equal(jan.paidAt, null);

  // salvar de novo não cria outra
  assert.deepEqual(await db.replaceMonthData(A, DEC, [purchase()], []), []);
  assert.equal((await parcels(JAN)).length, 1);
});

test("POST /api/expenses também leva a parcela aos meses seguintes", async () => {
  await months(DEC, JAN);
  const r = await call("/api/expenses", { method: "POST", body: { ...purchase(), month: DEC } });
  assert.equal(r.status, 201);
  const [jan] = await parcels(JAN);
  assert.equal(jan.installmentNumber, 2);
  assert.equal(jan.installmentGroup, "tv");
});

test("abrir janeiro puxa a parcela que faltou de dezembro", async () => {
  await months(DEC, JAN);
  // simula o estado de antes: a parcela de dezembro existe, janeiro ficou sem
  await db.pool.query(
    `INSERT INTO expenses (user_email, id, description, value, month, installment_total, installment_number, installment_group)
     VALUES ($1, 'p1', 'Sofá', 200, $2, 6, 1, 'sofa')`,
    [A, DEC]
  );
  assert.equal((await parcels(JAN)).length, 0);
  const r = await call(`/api/data?month=${JAN}`);
  const body = await r.json();
  const sofa = body.expenses.find((e) => e.installmentGroup === "sofa");
  assert.equal(sofa.installmentNumber, 2);
  assert.equal(sofa.value, 200);
});

test("mês criado com um mês faltando no meio avança as parcelas pelo calendário", async () => {
  await months(DEC);
  await db.replaceMonthData(A, DEC, [purchase()], []);
  // parcela antiga sem grupo (gravada antes do vínculo existir)
  await db.pool.query(
    `INSERT INTO expenses (user_email, id, description, value, month, installment_total, installment_number)
     VALUES ($1, 'velha', 'Geladeira', 150, $2, 4, 2)`,
    [A, DEC]
  );
  await db.createMonth(A, FEB); // sem janeiro
  const feb = await parcels(FEB);
  assert.equal(feb.find((e) => e.installmentGroup === "tv").installmentNumber, 3);
  assert.equal(feb.find((e) => e.description === "Geladeira").installmentNumber, 4);
});

test("parcela apagada só neste mês não volta quando outro mês é salvo", async () => {
  await months(DEC, JAN);
  await db.replaceMonthData(A, DEC, [purchase()], []);
  await db.replaceMonthData(A, JAN, [], []); // "só esta": tirou a parcela de janeiro
  await db.replaceMonthData(A, DEC, [purchase({ value: 310 })], []);
  assert.equal((await parcels(JAN)).length, 0);
  await call(`/api/data?month=${JAN}`);
  assert.equal((await parcels(JAN)).length, 0);
});

test("app antigo regravando o mês sem o campo mantém o vínculo", async () => {
  await months(DEC, JAN);
  await db.replaceMonthData(A, DEC, [purchase()], []);
  const [jan] = await parcels(JAN);
  const { installmentGroup, ...semGrupo } = jan;
  await db.replaceMonthData(A, JAN, [{ ...semGrupo, note: "editado no celular velho" }], []);
  const [again] = await parcels(JAN);
  assert.equal(again.installmentGroup, "tv");
});

test("esta e as próximas: edita da parcela escolhida em diante, sem tocar no pagamento", async () => {
  await months(DEC, JAN, FEB);
  await db.replaceMonthData(A, DEC, [purchase()], []);
  const [jan] = await parcels(JAN);
  await db.replaceMonthData(A, JAN, [{ ...jan, paidAt: "2031-01-05" }], []);

  const r = await call("/api/installments/tv", { method: "PUT", body: { fromNumber: 2, changes: { value: 280, description: "TV 55" } } });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).months, [JAN, FEB]);
  const [dec] = await parcels(DEC);
  const [jan2] = await parcels(JAN);
  const [feb] = await parcels(FEB);
  assert.equal(dec.value, 300);
  assert.equal(jan2.value, 280);
  assert.equal(jan2.description, "TV 55");
  assert.equal(jan2.paidAt, "2031-01-05");
  assert.equal(feb.value, 280);

  // outra conta não mexe na compra
  const rb = await call("/api/installments/tv", { method: "PUT", email: B, body: { fromNumber: 1, changes: { value: 1 } } });
  assert.equal(rb.status, 404);
});

test("esta e as próximas na exclusão: some daqui em diante e não volta", async () => {
  await months(DEC, JAN, FEB);
  await db.replaceMonthData(A, DEC, [purchase()], []);
  const r = await call("/api/installments/tv?fromNumber=2", { method: "DELETE" });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).months, [JAN, FEB]);
  assert.equal((await parcels(DEC)).length, 1);
  assert.equal((await parcels(JAN)).length, 0);
  await db.replaceMonthData(A, DEC, [purchase()], []);
  assert.equal((await parcels(JAN)).length, 0);
  assert.equal((await parcels(FEB)).length, 0);
});

test("GET /api/installments agrupa as parcelas por compra e só da própria conta", async () => {
  await months(DEC, JAN);
  await db.replaceMonthData(A, DEC, [purchase()], []);
  const r = await call("/api/installments");
  const { purchases } = await r.json();
  assert.equal(purchases.length, 1);
  assert.equal(purchases[0].group, "tv");
  assert.equal(purchases[0].total, 10);
  assert.equal(purchases[0].purchaseTotal, 3000);
  assert.deepEqual(purchases[0].parcels.map((p) => [p.month, p.number]), [[DEC, 1], [JAN, 2]]);

  const rb = await call("/api/installments", { email: B });
  assert.deepEqual((await rb.json()).purchases, []);
});

test("migração: encadeia parcelas antigas, completa o mês seguinte e não repete", async () => {
  await months(DEC, JAN, FEB);
  await db.pool.query(
    `INSERT INTO expenses (user_email, id, description, value, payment_method, month, installment_total, installment_number)
     VALUES ($1, 'v1', 'Notebook', 500, 'Cartão Y', $2, 3, 1),
            ($1, 'v2', 'Notebook', 500, 'Cartão Y', $3, 3, 2),
            ($1, 'w1', 'Notebook', 500, 'Cartão Y', $3, 3, 1)`,
    [A, DEC, JAN]
  );
  await db.pool.query("DELETE FROM app_migrations WHERE id = 'installment_groups_v1'");
  await db.migrate({ force: true });

  const { rows } = await db.pool.query(
    "SELECT id, month, installment_number AS n, installment_group AS g FROM expenses WHERE user_email = $1 ORDER BY month, id",
    [A]
  );
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.v1.g, by.v2.g);
  assert.ok(by.v1.g.startsWith("lg-"));
  assert.notEqual(by.w1.g, by.v1.g); // outra compra igual, começada em janeiro
  const feb = rows.filter((r) => r.month === FEB).map((r) => [r.g, r.n]).sort();
  assert.deepEqual(feb, [[by.v1.g, 3], [by.w1.g, 2]].sort());

  const count = rows.length;
  await db.migrate({ force: true });
  const { rows: after } = await db.pool.query("SELECT 1 FROM expenses WHERE user_email = $1", [A]);
  assert.equal(after.length, count);
});

test("datas: fim de mês e meses entre datas", () => {
  assert.equal(db.addMonthsToDate("2031-01-31", 1), "2031-02-28");
  assert.equal(db.addMonthsToDate("2031-01-31", 2), "2031-03-31");
  assert.equal(db.addMonthsToDate("2030-12-15", 2), "2031-02-15");
  assert.equal(db.monthDiff("2030-12", "2031-02"), 2);
  assert.equal(db.monthDiff("2031-02", "2030-12"), -2);
});
