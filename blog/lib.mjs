/* Leitura e validação dos textos do blog.
 *
 * Cada texto é um arquivo blog/posts/AAAA-MM-DD-slug.md. Tudo que sai errado
 * aqui derruba o build com a lista dos problemas: um texto inválido nunca vai
 * ao ar pela metade. A rotina de IA (blog/rascunho.mjs) passa por esta mesma
 * validação antes de abrir o PR. */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { Marked } from "marked";

export const POSTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "posts");

export const CATEGORIAS = {
  "organizacao-financeira": {
    nome: "Organização financeira",
    descricao: "Orçamento, dívidas, cartão e reserva, em passos que cabem no mês.",
  },
  "mercado-de-acoes": {
    nome: "Mercado de ações",
    descricao: "Bolsa, juros e conceitos para quem está começando, sem recomendação de investimento.",
  },
};

export const FORMATOS = { noticia: "Notícia", guia: "Guia" };

/* O bloco do fim do texto, que leva à página de vendas. Só promete o que o app
   faz: ele não acompanha investimentos, por isso "geral" fala do mês. */
export const CHAMADAS = {
  orcamento: {
    titulo: "Veja quanto sobra no seu mês",
    texto: "No Meu financeiro você registra ganhos e gastos e acompanha a sobra do mês. É grátis.",
    link: "/vendas/#app",
  },
  dividas: {
    titulo: "Cartões e dívidas no mesmo lugar",
    texto: "No Meu financeiro você acompanha cartões, parcelas e dívidas junto com as contas do mês. É grátis.",
    link: "/vendas/#recursos",
  },
  mercado: {
    titulo: "Compare o preço entre os mercados",
    texto: "Fotografe a nota fiscal e o Meu financeiro guarda o preço de cada item por loja. É grátis.",
    link: "/vendas/#precos",
  },
  geral: {
    titulo: "Antes de investir, organize o mês",
    texto: "O Meu financeiro mostra o que entra, o que sai e quanto sobra. É grátis.",
    link: "/vendas/",
  },
};

/* Frases que caracterizam recomendação ou promessa. Não substitui a sua
   leitura: é só a rede para o que nunca pode passar. */
const PROIBIDAS = [
  /pre[çc]o[- ]alvo/i,
  /(recomendamos|recomendo|recomenda-se|sugerimos)\s+(a\s+)?(compr|vend)/i,
  /hora de (comprar|vender)/i,
  /(retorno|lucro|rendimento|ganho)s?\s+garantid/i,
];

const TEXTO = { titulo: 90, resumo: 200 };

/* O gray-matter sabe EXECUTAR frontmatter em JavaScript ("---js"). Aqui só
   entra YAML. */
const semCodigo = () => { throw new Error("frontmatter em JavaScript não é permitido"); };
const MATTER = { engines: { js: semCodigo, javascript: semCodigo, coffee: semCodigo } };

const marked = new Marked({ gfm: true });

export const httpsValido = (url) => {
  try { return new URL(url).protocol === "https:"; } catch { return false; }
};
const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d)
  && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
/* YAML transforma 2026-12-29 em Date; voltamos ao texto. */
const comoData = (v) => (v instanceof Date && !Number.isNaN(+v) ? v.toISOString().slice(0, 10) : String(v ?? ""));

/** Lê um texto. Devolve { post, erros }; `post` só é confiável com erros vazio. */
export function lerPost(arquivo, conteudo) {
  const erros = [];
  const erro = (m) => erros.push(`${arquivo}: ${m}`);

  const nome = /^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/.exec(arquivo);
  if (!nome) erro("o nome precisa ser AAAA-MM-DD-slug.md, com slug em minúsculas e sem acento");

  let data, corpo;
  try {
    /* As opções evitam o cache interno do gray-matter, que esconderia um erro
       na segunda leitura do mesmo conteúdo. */
    ({ data, content: corpo } = matter(conteudo, MATTER));
  } catch (e) {
    erro(`frontmatter inválido (${e.message.split("\n")[0]})`);
    return { post: null, erros };
  }

  const post = {
    slug: nome?.[2],
    titulo: data.titulo, resumo: data.resumo, categoria: data.categoria, formato: data.formato,
    data: comoData(data.data),
    atualizado: data.atualizado === undefined ? null : comoData(data.atualizado),
    chamada: data.chamada, fontes: data.fontes ?? [],
  };

  for (const [campo, max] of Object.entries(TEXTO)) {
    const v = post[campo];
    if (typeof v !== "string" || !v.trim()) erro(`falta "${campo}"`);
    else if (v.length > max) erro(`"${campo}" passa de ${max} caracteres`);
    else if (/[\r\n]/.test(v)) erro(`"${campo}" precisa caber em uma linha`);
  }
  if (!Object.hasOwn(CATEGORIAS, post.categoria)) erro(`categoria inválida: ${post.categoria}`);
  if (!Object.hasOwn(FORMATOS, post.formato)) erro(`formato inválido: ${post.formato}`);
  if (!Object.hasOwn(CHAMADAS, post.chamada)) erro(`chamada inválida: ${post.chamada}`);
  if (Object.hasOwn(CATEGORIAS, post.slug ?? "")) erro("o slug é igual ao de uma categoria");
  if (!dataValida(post.data)) erro(`data inválida: ${post.data}`);
  else if (nome && nome[1] !== post.data) erro("a data do arquivo é diferente da data do texto");
  if (post.atualizado !== null && (!dataValida(post.atualizado) || post.atualizado < post.data)) {
    erro(`"atualizado" inválido: ${post.atualizado}`);
  }

  if (!Array.isArray(post.fontes)) { erro('"fontes" precisa ser uma lista'); post.fontes = []; }
  for (const f of post.fontes) {
    if (typeof f?.titulo !== "string" || !f.titulo.trim() || !httpsValido(f?.url)) {
      erro("cada fonte precisa de titulo e url https");
    }
  }
  if (post.formato === "noticia" && !post.fontes.length) erro("notícia sem fonte");

  if (!corpo.trim()) erro("texto vazio");
  const permitidos = new Set(post.fontes.map((f) => f?.url));
  const tokens = marked.lexer(corpo);
  marked.walkTokens(tokens, (t) => {
    if (t.type === "html") erro(`HTML não é permitido no texto: ${t.raw.trim().slice(0, 60)}`);
    if (t.type === "image") erro("imagem no texto ainda não é suportada");
    if (t.type === "heading" && t.depth === 1) erro("use ## nos subtítulos; o título já é o do texto");
    if (t.type === "link") {
      const interno = /^\/(?!\/)/.test(t.href);
      if (!interno && !permitidos.has(t.href)) erro(`link fora da lista de fontes: ${t.href}`);
    }
  });
  const tudo = `${post.titulo}\n${post.resumo}\n${corpo}`;
  for (const re of PROIBIDAS) {
    const m = re.exec(tudo);
    if (m) erro(`trecho com cara de recomendação ou promessa: "${m[0]}"`);
  }

  post.corpo = corpo.trim();
  post.html = erros.length ? "" : marked.parser(tokens);
  post.minutos = Math.max(1, Math.round(corpo.split(/\s+/).length / 200));
  return { post, erros };
}

/** Todos os textos, do mais novo para o mais antigo. Lança com TODOS os erros. */
export async function carregarPosts(dir = POSTS_DIR) {
  const arquivos = (await readdir(dir)).filter((f) => !f.startsWith(".")).sort();
  const lidos = await Promise.all(
    arquivos.map(async (f) => lerPost(f, await readFile(path.join(dir, f), "utf8"))),
  );
  const erros = lidos.flatMap((l) => l.erros);
  const vistos = new Set();
  for (const { post } of lidos) {
    if (!post?.slug) continue;
    if (vistos.has(post.slug)) erros.push(`slug repetido: ${post.slug}`);
    vistos.add(post.slug);
  }
  if (erros.length) throw new Error(`Blog com ${erros.length} problema(s):\n- ${erros.join("\n- ")}`);
  return lidos.map((l) => l.post)
    .sort((a, b) => b.data.localeCompare(a.data) || a.slug.localeCompare(b.slug));
}
