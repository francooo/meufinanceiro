/* Gera o blog em HTML pronto dentro de dist/, depois do `vite build`.
 * Sem banco e sem API: um texto inválido faz o build (e o deploy) falhar. */

import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CATEGORIAS, POSTS_DIR, carregarPosts } from "./lib.mjs";
import { paginaCategoria, paginaInicio, paginaPost, robots, rss, sitemap, urlCategoria, urlPost } from "./paginas.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));

export async function gerar({ posts: dir = POSTS_DIR, saida = path.join(AQUI, "..", "dist") } = {}) {
  const posts = await carregarPosts(dir);
  const arquivos = {
    "blog/index.html": paginaInicio(posts),
    "blog/feed.xml": rss(posts),
    "sitemap.xml": sitemap(posts),
    "robots.txt": robots,
  };
  for (const c of Object.keys(CATEGORIAS)) arquivos[`${urlCategoria(c)}index.html`] = paginaCategoria(c, posts);
  for (const p of posts) arquivos[`${urlPost(p)}index.html`] = paginaPost(p, posts);

  await Promise.all(Object.entries(arquivos).map(async ([nome, conteudo]) => {
    const destino = path.join(saida, nome);
    await mkdir(path.dirname(destino), { recursive: true });
    await writeFile(destino, conteudo);
  }));
  await Promise.all(["blog.css", "menu.js"].map((f) => copyFile(path.join(AQUI, f), path.join(saida, "blog", f))));
  return posts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const posts = await gerar();
    console.log(`Blog: ${posts.length} texto(s) gerado(s) em dist/blog/`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
