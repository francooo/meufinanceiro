import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import handler from "../../api/blog-disparo.js";

const chamar = async ({ auth, method = "GET" } = {}) => {
  const r = { headers: {} };
  const res = {
    setHeader(k, v) { r.headers[k] = v; },
    status(s) { r.status = s; return res; },
    json(c) { r.corpo = c; return res; },
  };
  await handler({ method, headers: auth ? { authorization: auth } : {} }, res);
  return r;
};
const comEnv = (t, env) => {
  for (const [k, v] of Object.entries({ CRON_SECRET: undefined, BLOG_GITHUB_TOKEN: undefined, ...env })) {
    const antes = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
    t.after(() => { if (antes === undefined) delete process.env[k]; else process.env[k] = antes; });
  }
  t.mock.method(console, "error", () => {});
};
const CERTO = { CRON_SECRET: "segredo-de-teste", BLOG_GITHUB_TOKEN: "token-de-teste" };

test("disparo: recusa quem não traz o segredo, e não chama o GitHub", async (t) => {
  comEnv(t, CERTO);
  const f = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  for (const auth of [undefined, "Bearer errado", "segredo-de-teste", "Bearer undefined"]) {
    assert.equal((await chamar({ auth })).status, 401);
  }
  delete process.env.CRON_SECRET;
  for (const auth of ["Bearer undefined", "Bearer ", undefined]) assert.equal((await chamar({ auth })).status, 401);
  assert.equal(f.mock.callCount(), 0);
});

test("disparo: com o segredo, pede a rotina na main em modo automático", async (t) => {
  comEnv(t, CERTO);
  const f = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  assert.equal((await chamar({ auth: "Bearer segredo-de-teste", method: "POST" })).status, 405);
  assert.equal((await chamar({ auth: "Bearer segredo-de-teste" })).status, 200);
  assert.equal(f.mock.callCount(), 1);
  const [url, o] = f.mock.calls[0].arguments;
  assert.match(url, /\/meufinanceiro\/actions\/workflows\/blog-rascunho\.yml\/dispatches$/);
  assert.equal(o.headers.Authorization, "Bearer token-de-teste");
  assert.deepEqual(JSON.parse(o.body), { ref: "main", inputs: { automatico: "true" } });
});

test("disparo: falha aparece como falha, sem mostrar o token", async (t) => {
  comEnv(t, CERTO);
  const auth = "Bearer segredo-de-teste";
  const f = t.mock.method(globalThis, "fetch", async () => new Response("Bad credentials", { status: 401 }));
  const recusado = await chamar({ auth });
  assert.equal(recusado.status, 502);
  assert.ok(!JSON.stringify(recusado).includes("token-de-teste"));
  f.mock.mockImplementation(async () => { throw new Error("rede"); });
  assert.equal((await chamar({ auth })).status, 502);
  delete process.env.BLOG_GITHUB_TOKEN;
  assert.equal((await chamar({ auth })).status, 500);
});

test("disparo: o agendamento aponta para a função, no horário de Brasília", async () => {
  const { schedules, crons } = JSON.parse(await readFile(new URL("../../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(schedules["blog-rascunho"], {
    schedule: "0 7,9 * * 1,4", timezone: "America/Sao_Paulo", path: "/api/blog-disparo", requestMethod: "GET",
  });
  assert.equal(crons, undefined);
});
