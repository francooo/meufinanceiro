import test from "node:test";
import assert from "node:assert/strict";
import { lerPost } from "../lib.mjs";
import { FONTES, candidatas, chamarGroq, conferir, corpoDoPr, lerFeed, rascunhar, semelhanca } from "../rascunho.mjs";

const AGORA = new Date("2026-12-29T12:00:00Z");
const URL_N = "https://agenciabrasil.ebc.com.br/economia/noticia/2026-12/inflacao";
const NOTICIA = {
  titulo: "Inflação fica em 0,43% em dezembro", fonte: "Agência Brasil", url: URL_N, data: new Date("2026-12-29T10:00:00Z"),
  texto: `O índice de preços subiu 0,43% em dezembro e fechou o ano em 6,73%, informou o instituto responsável pela pesquisa nesta terça-feira. ${"Outros detalhes da pesquisa. ".repeat(20)}`,
};
const CORPO = `Os preços avançaram 0,43% no último mês do ano, segundo a [Agência Brasil](${URL_N}).\n\n## O que muda\n\n${
  Array.from({ length: 30 }, (_, i) => `Frase própria ${"abcdefghijklmnopqrstuvwxyzáéíó"[i]} sobre o assunto.`).join(" ")}`;
const BOM = { titulo: "Preços sobem 0,43%: o que muda", resumo: "Entenda o dado.", categoria: "organizacao-financeira", chamada: "orcamento", corpo: CORPO };

const iaFalsa = (...respostas) => {
  const chamadas = [];
  const ia = async (m) => { chamadas.push(structuredClone(m)); return JSON.stringify(respostas.shift()); };
  return Object.assign(ia, { chamadas });
};
const rodar = (ia, extra = {}) => rascunhar({ noticias: [NOTICIA], publicados: [], regras: "REGRAS", agora: AGORA, ia, ...extra });

test("lê RSS e Atom, limpa o HTML e recusa link de outro site", () => {
  const longo = "palavra ".repeat(80);
  const rss = (link) => `<rss><item><title>A &amp; B</title><link>${link}</link><description>&lt;p&gt;&lt;script&gt;x()&lt;/script&gt;&lt;h3&gt;Notícias relacionadas:&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Outra: 77%&lt;/li&gt;&lt;/ul&gt;${longo}&lt;/p&gt;</description><pubDate>Tue, 29 Dec 2026 10:00:00 -0300</pubDate></item></rss>`;
  const [a] = lerFeed(rss(URL_N), FONTES[0]);
  assert.equal(a.titulo, "A & B");
  assert.ok(!/[<>]|x\(\)|77%/.test(a.texto));
  assert.deepEqual(lerFeed(rss("https://malicioso.com/x"), FONTES[0]), []);
  assert.deepEqual(lerFeed(rss("javascript:alert(1)"), FONTES[0]), []);
  const [b] = lerFeed(`<feed><entry><title type="text">T</title><updated>2026-12-28T14:57:57-03:00</updated><link rel="alternate" href="https://www.bcb.gov.br//detalhenoticia/1/nota" /><content type="html">${longo}</content></entry></feed>`, FONTES[1]);
  assert.equal(b.url, "https://www.bcb.gov.br/detalhenoticia/1/nota");
});

test("descarta notícia velha, já publicada, repetida ou com PR", () => {
  const base = { agora: AGORA, publicadas: [], prs: "" };
  assert.equal(candidatas([NOTICIA, { ...NOTICIA }], base).length, 1);
  assert.equal(candidatas([{ ...NOTICIA, data: new Date("2026-12-01") }], base).length, 0);
  assert.equal(candidatas([NOTICIA], { ...base, publicadas: [URL_N] }).length, 0);
  assert.equal(candidatas([NOTICIA], { ...base, prs: `Fonte: ${URL_N}\n` }).length, 0);
});

test("descarta o mesmo assunto vindo de outra fonte, mas não por causa de um guia", async () => {
  const pix = "O Banco Central definiu regras para a oferta de empréstimo durante o pagamento por Pix, com autorização prévia do cliente, custo total e alertas de endividamento.";
  const outra = "Banco Central publica manual do Pix: oferta de empréstimo no pagamento exige autorização do cliente, custo total informado e alertas sobre endividamento.";
  assert.ok(semelhanca(pix, outra) >= 0.4);
  assert.ok(semelhanca(pix, NOTICIA.texto) < 0.4);
  const n = { ...NOTICIA, titulo: "Pix", texto: outra };
  const post = { slug: "x", titulo: "Pix", resumo: "Pix", corpo: pix, formato: "noticia", data: "2026-12-20", fontes: [] };
  const ia = iaFalsa({ escolha: null }, { escolha: null });
  assert.equal(await rodar(ia, { noticias: [n], publicados: [post] }), null);
  assert.equal(ia.chamadas.length, 0);
  assert.equal(await rodar(ia, { noticias: [n], publicados: [{ ...post, formato: "guia" }] }), null);
  assert.equal(ia.chamadas.length, 1);
  assert.equal(await rodar(ia, { noticias: [n], publicados: [{ ...post, data: "2026-11-20" }] }), null);
  assert.equal(ia.chamadas.length, 2, "assunto antigo pode voltar");
});

test("mercado de ações só vale para notícia de investimento", () => {
  const r = { ...BOM, categoria: "mercado-de-acoes" };
  assert.match(conferir(r, NOTICIA).join(), /categoria é organizacao-financeira/);
  assert.deepEqual(conferir(r, { ...NOTICIA, texto: `${NOTICIA.texto} Investidores acompanham.` }), []);
});

test("rascunho bom vira um arquivo que passa na validação do blog", async () => {
  const r = await rodar(iaFalsa({ escolha: 0 }, BOM));
  assert.equal(r.arquivo, "2026-12-29-precos-sobem-0-43-o-que-muda.md");
  const { post, erros } = lerPost(r.arquivo, r.conteudo);
  assert.deepEqual(erros, []);
  assert.equal(post.fontes[0].url, URL_N);
  assert.ok(corpoDoPr(r).includes(URL_N));
});

test("sem notícia ou sem escolha não gera nada", async () => {
  const ia = iaFalsa({ escolha: null });
  assert.equal(await rodar(ia), null);
  assert.equal(await rodar(ia, { noticias: [] }), null);
  assert.equal(ia.chamadas.length, 1);
});

test("escolha inválida falha", async () => {
  for (const escolha of [7, -1, "0", undefined]) await assert.rejects(rodar(iaFalsa({ escolha })), /escolha válida/);
});

test("rascunho ruim ganha uma segunda chance com os motivos", async () => {
  const ia = iaFalsa({ escolha: 0 }, { ...BOM, corpo: `${CORPO} Chegou a 99%.` }, BOM);
  assert.ok(await rodar(ia));
  assert.match(ia.chamadas[2].at(-1).content, /não estão na notícia: 99/);
});

for (const [nome, mudanca, esperado] of [
  ["número inventado no título", { titulo: "Alta de 12%" }, /12/],
  ["link de fora", { corpo: `${CORPO} [x](https://malicioso.com)` }, /link fora/],
  ["HTML", { corpo: `${CORPO}\n\n<script>1</script>` }, /HTML/],
  ["recomendação", { corpo: `${CORPO} É hora de comprar.` }, /recomendação/],
  ["título com quebra de linha", { titulo: "Oi\nslug=outro" }, /uma linha/],
  ["resposta vazia", { titulo: undefined, corpo: undefined }, /falta "titulo"/],
]) {
  test(`recusa depois de todas as tentativas: ${nome}`, async () => {
    const ruim = { ...BOM, ...mudanca };
    await assert.rejects(rodar(iaFalsa({ escolha: 0 }, ruim, ruim, ruim, ruim)), esperado);
  });
}

test("trecho copiado e falta de link são recusados", () => {
  const erros = conferir({ ...BOM, corpo: NOTICIA.texto }, NOTICIA).join();
  assert.match(erros, /trecho copiado/);
  assert.match(erros, /faltou o link/);
});

test("cópia: aponta todos os trechos, inteiros, e a conversa não cresce", async () => {
  const a = "um dois três quatro cinco seis sete oito nove dez onze doze treze catorze";
  const b = "maçã pera uva figo caqui kiwi manga limão coco amora jaca romã";
  const n = { ...NOTICIA, texto: `${a}. Meio diferente. ${b}. ${NOTICIA.texto}` };
  const ruim = { ...BOM, corpo: `${CORPO} ${a}. Outra coisa. ${b}.` };
  const erros = conferir(ruim, n);
  assert.deepEqual(erros, [a, b].map((s) => `trecho copiado da notícia: "${s}"`));
  const ia = iaFalsa({ escolha: 0 }, ruim, ruim, ruim, BOM);
  assert.ok(await rodar(ia, { noticias: [n] }));
  assert.deepEqual(ia.chamadas.slice(1).map((c) => c.length), [2, 4, 4, 4]);
});

test("o link da fonte é sempre do código, uma vez só", async () => {
  const doc = await rodar(iaFalsa({ escolha: 0 }, { ...BOM, corpo: `${CORPO} Veja a [norma completa](${URL_N}).\n\nFonte: ${URL_N}` }));
  assert.ok(doc.conteudo.includes("Veja a norma completa."));
  assert.equal(doc.conteudo.split(`](${URL_N})`).length, 2);
  assert.ok(!/^Fonte:/m.test(doc.conteudo));
  const r = await rodar(iaFalsa({ escolha: 0 }, { ...BOM, corpo: CORPO.replace(`[Agência Brasil](${URL_N})`, "Agência Brasil") }));
  assert.ok(r.conteudo.includes(`Com informações de [Agência Brasil](${URL_N}).`));
});

test("limite da Groq: usa o reserva, espera e desiste no fim", async (t) => {
  const antes = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "teste";
  t.after(() => { if (antes === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = antes; });
  const cheio = () => new Response("limite", { status: 429, headers: { "retry-after": "0" } });
  const fila = [cheio(), cheio(), Response.json({ choices: [{ message: { content: "{}" } }] })];
  const f = t.mock.method(globalThis, "fetch", async () => fila.shift() ?? cheio());
  assert.equal(await chamarGroq([]), "{}");
  assert.equal(f.mock.callCount(), 3);
  await assert.rejects(chamarGroq([]), /HTTP 429/);
});
