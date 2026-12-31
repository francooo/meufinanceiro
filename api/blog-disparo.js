/* Dispara a rotina que escreve o rascunho do blog (.github/workflows/
 * blog-rascunho.yml). Quem chama é o agendamento da Vercel, em vercel.json:
 * o agendamento do próprio GitHub pulou horários e ficou só de reserva.
 *
 * Função à parte de api/index.js de propósito: não toca no banco nem no
 * aplicativo. O endereço é público, então só responde a quem traz o
 * CRON_SECRET, que a Vercel envia sozinha.
 *
 *   CRON_SECRET        senha entre a Vercel e esta função
 *   BLOG_GITHUB_TOKEN  token só deste repositório, só com "Actions: write" */

import { createHash, timingSafeEqual } from "node:crypto";

const ROTINA = "https://api.github.com/repos/francooo/meufinanceiro/actions/workflows/blog-rascunho.yml/dispatches";

const resumo = (s) => createHash("sha256").update(s).digest();
const autorizado = (cabecalho, segredo) => Boolean(segredo)
  && timingSafeEqual(resumo(String(cabecalho ?? "")), resumo(`Bearer ${segredo}`));

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!autorizado(req.headers.authorization, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: "Não autorizado." });
  }
  if (req.method !== "GET") return res.status(405).json({ error: "Use GET." });
  if (!process.env.BLOG_GITHUB_TOKEN) {
    console.error("Blog: falta a variável BLOG_GITHUB_TOKEN.");
    return res.status(500).json({ error: "Falta BLOG_GITHUB_TOKEN." });
  }
  try {
    const r = await fetch(ROTINA, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.BLOG_GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "blog-disparo",
      },
      /* "automatico" faz a rotina parar se o texto de hoje já existe. */
      body: JSON.stringify({ ref: "main", inputs: { automatico: "true" } }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      console.error(`Blog: o GitHub respondeu HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return res.status(502).json({ error: `O GitHub respondeu HTTP ${r.status}.` });
    }
  } catch (err) {
    console.error("Blog: sem resposta do GitHub:", err.message);
    return res.status(502).json({ error: "Sem resposta do GitHub." });
  }
  return res.status(200).json({ ok: true });
}
