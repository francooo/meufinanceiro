/* As páginas do blog em HTML. Usa o CSS da página de vendas (/vendas/assets),
 * para os dois parecerem o mesmo site; blog.css cobre só a leitura. */

import { CATEGORIAS, CHAMADAS, FORMATOS } from "./lib.mjs";

/* www: página de vendas e blog. app: o aplicativo. A divisão está em vercel.json. */
export const SITE = "https://www.meufinanceironapratica.com.br";
export const APP = "https://app.meufinanceironapratica.com.br";
const NOME = "Blog do Meu financeiro";
const DESCRICAO = "Organização financeira e mercado de ações em linguagem simples, com fontes.";

export const esc = (s) => String(s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/* Dentro de <script>, "<" poderia fechar a tag. */
const jsonLd = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, "\\u003c")}</script>`;

const dataExtenso = (d) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(d));
export const urlPost = (p) => `/blog/${p.slug}/`;
export const urlCategoria = (c) => `/blog/${c}/`;

function pagina({ titulo, descricao, url, tipo = "website", atual, head = "", corpo }) {
  const item = (href, texto) =>
    `<div class="nav__item"><a class="nav__link" href="${href}"${href === atual ? ' aria-current="page"' : ""}>${texto}</a></div>`;
  return `<!doctype html>
<html lang="pt-BR" data-type="software" data-radius="soft" data-ground="sage" data-buttons="pill">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}">
<link rel="canonical" href="${SITE}${url}">
<meta property="og:type" content="${tipo}">
<meta property="og:site_name" content="${NOME}">
<meta property="og:locale" content="pt_BR">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descricao)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}/vendas/share.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f5f5f2">
<link rel="icon" href="/vendas/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="${NOME}" href="/blog/feed.xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@400..700&amp;family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="/vendas/assets/system.css">
<link rel="stylesheet" href="/blog/blog.css">
${head}</head>
<body>
<header class="nav">
  <div class="wrap nav__bar">
    <a class="skip-link" href="#conteudo">Pular para o conteúdo</a>
    <a class="nav__logo" href="/blog/"><img src="/vendas/favicon.svg" alt="" width="28" height="28">Meu financeiro <span class="muted">Blog</span></a>
    <nav class="nav__links" aria-label="Principal">
      ${Object.entries(CATEGORIAS).map(([c, { nome }]) => item(urlCategoria(c), nome)).join("\n      ")}
      ${item("/vendas/", "Conheça o app")}
    </nav>
    <div class="nav__actions"><a class="btn btn--primary" href="${APP}/">Criar conta grátis</a></div>
    <button class="nav__toggle" type="button" aria-label="Menu" aria-expanded="false"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 5h14M2 13h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
  </div>
</header>
<main id="conteudo" class="wrap blog">
${corpo}
</main>
<footer class="footer footer--dark ground-inverse">
  <div class="wrap">
    <div class="grid">
      <div class="span-6"><a class="nav__logo" href="/vendas/"><img src="/vendas/favicon.svg" alt="" width="28" height="28">Meu financeiro</a></div>
      <div class="span-3 footer__col"><h3>Blog</h3><ul>${Object.entries(CATEGORIAS).map(([c, { nome }]) => `<li><a href="${urlCategoria(c)}">${nome}</a></li>`).join("")}<li><a href="/blog/feed.xml">RSS</a></li></ul></div>
      <div class="span-3 footer__col"><h3>Aplicativo</h3><ul><li><a href="/vendas/">Conheça o app</a></li><li><a href="${APP}/">Criar conta</a></li></ul></div>
    </div>
    <div class="footer__legal"><span>&copy; ${new Date().getUTCFullYear()} Meu financeiro</span><span>Conteúdo informativo. Não é recomendação de investimento.</span></div>
  </div>
</footer>
<script type="module" src="/blog/menu.js"></script>
</body>
</html>
`;
}

const meta = (p) => `<p class="post-meta">${FORMATOS[p.formato]} · <time datetime="${p.data}">${dataExtenso(p.data)}</time> · ${p.minutos} min de leitura</p>`;

const cartoes = (posts, nivel = "h2") => (posts.length
  ? `<ul class="posts">${posts.map((p) => `
  <li class="post-card">
    <p class="post-cat">${CATEGORIAS[p.categoria].nome}</p>
    <${nivel}><a href="${urlPost(p)}">${esc(p.titulo)}</a></${nivel}>
    <p>${esc(p.resumo)}</p>
    ${meta(p)}
  </li>`).join("")}
</ul>`
  : '<p class="muted">Ainda não há textos aqui.</p>');

export const paginaInicio = (posts) => pagina({
  titulo: `${NOME}: finanças em linguagem simples`, descricao: DESCRICAO, url: "/blog/", atual: "/blog/",
  corpo: `<div class="blog-head"><h1>Finanças em linguagem simples</h1><p class="t-lead">${DESCRICAO}</p></div>
${cartoes(posts)}`,
});

export const paginaCategoria = (c, posts) => pagina({
  titulo: `${CATEGORIAS[c].nome} | ${NOME}`, descricao: CATEGORIAS[c].descricao,
  url: urlCategoria(c), atual: urlCategoria(c),
  corpo: `<div class="blog-head"><h1>${CATEGORIAS[c].nome}</h1><p class="t-lead">${CATEGORIAS[c].descricao}</p></div>
${cartoes(posts.filter((p) => p.categoria === c))}`,
});

export function paginaPost(p, posts) {
  const chamada = CHAMADAS[p.chamada];
  const outros = posts.filter((o) => o !== p)
    .sort((a, b) => (b.categoria === p.categoria) - (a.categoria === p.categoria)).slice(0, 2);
  const org = { "@type": "Organization", name: "Meu financeiro", url: `${SITE}/vendas/` };
  return pagina({
    titulo: `${p.titulo} | ${NOME}`, descricao: p.resumo, url: urlPost(p), tipo: "article",
    head: `<meta property="article:published_time" content="${p.data}">
${jsonLd({
    "@context": "https://schema.org",
    "@type": p.formato === "noticia" ? "NewsArticle" : "Article",
    headline: p.titulo, description: p.resumo, inLanguage: "pt-BR",
    datePublished: p.data, dateModified: p.atualizado ?? p.data,
    image: `${SITE}/vendas/share.jpg`, mainEntityOfPage: `${SITE}${urlPost(p)}`,
    author: org, publisher: org,
  })}
`,
    corpo: `<article class="post">
  <p class="post-cat"><a href="${urlCategoria(p.categoria)}">${CATEGORIAS[p.categoria].nome}</a></p>
  <h1>${esc(p.titulo)}</h1>
  <p class="t-lead">${esc(p.resumo)}</p>
  ${meta(p)}
${p.atualizado ? `  <p class="post-meta">Atualizado em ${dataExtenso(p.atualizado)}</p>\n` : ""}${p.categoria === "mercado-de-acoes" ? '  <p class="post-aviso">Conteúdo informativo. Não é recomendação de investimento.</p>\n' : ""}  <div class="post-corpo">
${p.html}  </div>
${p.fontes.length ? `  <section class="post-fontes"><h2>Fontes</h2><ul>${p.fontes.map((f) => `<li><a href="${esc(f.url)}" rel="noopener">${esc(f.titulo)}</a></li>`).join("")}</ul></section>\n` : ""}  <p class="post-meta">Texto escrito com apoio de inteligência artificial e revisado por uma pessoa.</p>
  <aside class="post-chamada ground-inverse">
    <h2>${chamada.titulo}</h2>
    <p>${chamada.texto}</p>
    <a class="btn btn--primary" href="${chamada.link}">Conhecer o app</a>
  </aside>
</article>
${/* div, e não section: o CSS de vendas dá a altura da tela a todo main > section */
  outros.length ? `<div class="mais"><h2>Leia também</h2>${cartoes(outros, "h3")}</div>` : ""}`,
  });
}

export const rss = (posts) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${NOME}</title><link>${SITE}/blog/</link><description>${DESCRICAO}</description><language>pt-BR</language>
<atom:link href="${SITE}/blog/feed.xml" rel="self" type="application/rss+xml"/>
${posts.slice(0, 30).map((p) => `<item><title>${esc(p.titulo)}</title><link>${SITE}${urlPost(p)}</link><guid>${SITE}${urlPost(p)}</guid><pubDate>${new Date(p.data).toUTCString()}</pubDate><description>${esc(p.resumo)}</description></item>`).join("\n")}
</channel></rss>
`;

export function sitemap(posts) {
  const paginas = [
    ["/vendas/"], ["/blog/", posts[0]?.data],
    ...Object.keys(CATEGORIAS).map((c) => [urlCategoria(c), posts.find((p) => p.categoria === c)?.data]),
    ...posts.map((p) => [urlPost(p), p.atualizado ?? p.data]),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paginas.map(([u, d]) => `<url><loc>${SITE}${u}</loc>${d ? `<lastmod>${d}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;
}

export const robots = `User-agent: *\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`;
