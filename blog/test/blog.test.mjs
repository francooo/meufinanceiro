import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATEGORIAS, CHAMADAS, carregarPosts, lerPost } from "../lib.mjs";
import { gerar } from "../build.mjs";
import { APP, SITE } from "../paginas.mjs";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FONTE = "https://exemplo.gov.br/noticia";

function texto({ corpo = "Um texto com [fonte](https://exemplo.gov.br/noticia).", ...campos } = {}) {
  const f = {
    titulo: "Título", resumo: "Resumo", categoria: "mercado-de-acoes", formato: "noticia",
    data: "2026-12-29", chamada: "geral", fontes: [{ titulo: "Fonte", url: FONTE }], ...campos,
  };
  return `---\n${Object.entries(f).filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${k === "data" ? v : JSON.stringify(v)}`).join("\n")}\n---\n${corpo}\n`;
}
const erros = (campos, arquivo = "2026-12-29-teste.md") => lerPost(arquivo, texto(campos)).erros;

async function comPasta(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "blog-"));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test("texto válido passa", () => {
  const { post, erros: e } = lerPost("2026-12-29-teste.md", texto());
  assert.deepEqual(e, []);
  assert.equal(post.slug, "teste");
  assert.equal(post.data, "2026-12-29");
  assert.match(post.html, /<a href="https:\/\/exemplo\.gov\.br\/noticia">/);
});

for (const [nome, campos, esperado, arquivo] of [
  ["sem título", { titulo: undefined }, /falta "titulo"/],
  ["título longo", { titulo: "a".repeat(91) }, /passa de 90/],
  ["categoria inválida", { categoria: "cripto" }, /categoria inválida/],
  ["categoria herdada do objeto", { categoria: "constructor" }, /categoria inválida/],
  ["formato inválido", { formato: "video" }, /formato inválido/],
  ["chamada inválida", { chamada: "x" }, /chamada inválida/],
  ["data impossível", { data: '"2026-02-31"' }, /data inválida/],
  ["data diferente do arquivo", { data: "2026-12-28" }, /diferente da data/],
  ["notícia sem fonte", { fontes: [], corpo: "Texto." }, /notícia sem fonte/],
  ["fonte sem https", { fontes: [{ titulo: "F", url: "http://a.br" }], corpo: "Texto." }, /url https/],
  ["texto vazio", { corpo: "  " }, /texto vazio/],
  ["HTML", { corpo: "Oi <script>alert(1)</script>" }, /HTML não é permitido/],
  ["HTML em bloco", { corpo: "<div onclick=x>oi</div>" }, /HTML não é permitido/],
  ["imagem", { corpo: "![a](https://a.br/x.png)" }, /imagem/],
  ["link fora das fontes", { corpo: "[a](https://outro.com)" }, /link fora/],
  ["link javascript", { corpo: "[a](javascript:alert(1))" }, /link fora/],
  ["link sem protocolo", { corpo: "[a](//outro.com)" }, /link fora/],
  ["URL solta", { corpo: "veja https://outro.com" }, /link fora/],
  ["título repetido no corpo", { corpo: "# Oi" }, /use ##/],
  ["preço-alvo", { corpo: "O preço-alvo subiu." }, /recomendação/],
  ["recomendação", { corpo: "Recomendamos a compra." }, /recomendação/],
  ["promessa", { corpo: "Tem lucro garantido." }, /recomendação/],
  ["slug de categoria", {}, /igual ao de uma categoria/, "2026-12-29-mercado-de-acoes.md"],
  ["nome com acento", {}, /nome precisa ser/, "2026-12-29-ação.md"],
]) {
  test(`recusa: ${nome}`, () => {
    const lista = erros(campos, arquivo);
    assert.ok(lista.some((e) => esperado.test(e)), JSON.stringify(lista));
  });
}

test("frontmatter em JavaScript não é executado", () => {
  globalThis.__executou = false;
  const { erros: e } = lerPost("2026-12-29-x.md", "---js\n(globalThis.__executou = true, {})\n---\noi");
  assert.equal(globalThis.__executou, false);
  assert.match(e.join(), /JavaScript/);
});

test("slug repetido derruba o build", () => comPasta(async (dir) => {
  await writeFile(path.join(dir, "2026-12-29-a.md"), texto());
  await writeFile(path.join(dir, "2026-12-30-a.md"), texto({ data: "2026-12-30" }));
  await assert.rejects(carregarPosts(dir), /slug repetido: a/);
}));

test("o que vem do texto é escapado na página", () => comPasta(async (dir) => {
  const posts = await mkdtemp(path.join(dir, "p-"));
  await writeFile(path.join(posts, "2026-12-29-a.md"), texto({ titulo: '</script><b>"oi"' }));
  await gerar({ posts, saida: dir });
  const html = await readFile(path.join(dir, "blog/a/index.html"), "utf8");
  assert.ok(!html.includes("</script><b>"));
}));

test("site publicado: páginas, SEO e ligação com a página de vendas", () => comPasta(async (dir) => {
  const posts = await gerar({ saida: dir });
  const ler = (p) => readFile(path.join(dir, p), "utf8");
  const vendas = await readFile(path.join(RAIZ, "public/vendas/index.html"), "utf8");
  const rotas = new Map([["/blog/", await ler("blog/index.html")]]);
  for (const c of Object.keys(CATEGORIAS)) rotas.set(`/blog/${c}/`, await ler(`blog/${c}/index.html`));
  for (const p of posts) rotas.set(`/blog/${p.slug}/`, await ler(`blog/${p.slug}/index.html`));

  const estaticos = new Set(["/blog/feed.xml", "/blog/blog.css", "/blog/menu.js"]);
  for (const [rota, html] of rotas) {
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}${rota}">`), rota);
    assert.equal(html.match(/<h1/g).length, 1, `${rota}: um h1`);
    assert.ok(html.includes('href="/vendas/"'), `${rota}: link para vendas`);
    for (const [, href] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
      const [alvo, ancora] = href.split("#");
      if (alvo === "/vendas/") {
        if (ancora) assert.ok(vendas.includes(`id="${ancora}"`), `${rota}: âncora ${href}`);
      } else if (alvo.startsWith("/vendas/")) {
        await readFile(path.join(RAIZ, "public", alvo));
      } else assert.ok(estaticos.has(alvo) || rotas.has(alvo), `${rota}: link quebrado ${href}`);
    }
  }
  const paraBlog = [...vendas.matchAll(/href="(\/blog\/[^"]*)"/g)].map((m) => m[1]);
  assert.ok(paraBlog.includes("/blog/"), "vendas: link para o blog");
  for (const href of paraBlog) assert.ok(rotas.has(href), `vendas: link quebrado ${href}`);
  for (const p of posts) {
    const html = rotas.get(`/blog/${p.slug}/`);
    const ld = JSON.parse(/ld\+json">(.*?)<\/script>/s.exec(html)[1]);
    assert.equal(ld.headline, p.titulo);
    assert.ok(html.includes(`href="${CHAMADAS[p.chamada].link}"`));
    if (p.categoria === "mercado-de-acoes") assert.match(html, /class="post-aviso"/);
  }
  const mapa = await ler("sitemap.xml");
  for (const rota of rotas.keys()) assert.ok(mapa.includes(`<loc>${SITE}${rota}</loc>`), rota);
  assert.match(await ler("robots.txt"), /Sitemap: https/);
  assert.equal((await ler("blog/feed.xml")).match(/<item>/g).length, posts.length);
}));

test("domínio: www mostra vendas e blog, app mostra o aplicativo", () => comPasta(async (dir) => {
  const { redirects } = JSON.parse(await readFile(path.join(RAIZ, "vercel.json"), "utf8"));
  const www = new URL(SITE).host, app = new URL(APP).host;
  const doHost = (h) => redirects.filter((r) => r.has?.some((c) => c.type === "host" && c.value === h));
  assert.deepEqual(doHost(www).map((r) => [r.source, r.destination]), [["/", "/vendas/"]]);
  for (const h of [app, "meufinanceiro-v2.vercel.app"]) {
    const [regra, ...resto] = doHost(h);
    assert.equal(resto.length, 0, h);
    const re = new RegExp(`^${regra.source}$`);
    // o app de Android usa /api neste endereço: a API e a raiz não podem ser desviadas
    for (const rota of ["/", "/api/expenses", "/assets/index.js"]) assert.ok(!re.test(rota), `${h}${rota}`);
    assert.equal("/blog/o-que-e-uma-acao/".replace(re, regra.destination), `${SITE}/blog/o-que-e-uma-acao/`);
  }
  // na www a raiz é a página de vendas: "/" não serve de link para o aplicativo
  await gerar({ saida: dir });
  const paginas = [await readFile(path.join(RAIZ, "public/vendas/index.html"), "utf8"), await readFile(path.join(dir, "blog/index.html"), "utf8")];
  for (const html of paginas) {
    assert.ok(!html.includes('href="/"'));
    assert.ok(html.includes(`href="${APP}/"`));
    assert.ok(!html.includes("vercel.app"));
  }
}));
