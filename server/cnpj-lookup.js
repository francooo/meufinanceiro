/* Nome oficial da loja pelo CNPJ (BrasilAPI, dados públicos da Receita).
 *
 * Só o CNPJ da LOJA sai do sistema; nada da pessoa. O resultado fica no cache
 * global cnpj_directory por 90 dias (inclusive "não encontrado", para não
 * consultar de novo à toa).
 *
 * Isto é enriquecimento, não gravação: se a consulta falhar, a nota continua
 * sendo lida e gravada com o nome lido da foto. A falha é registrada no log e
 * quem chama recebe { error } para avisar na tela — não é engolida.
 *
 *   CNPJ_LOOKUP_URL  opcional; padrão https://brasilapi.com.br/api/cnpj/v1/
 *                    "off" desliga a consulta (sem rede). */
import { getCnpjCache, saveCnpjCache } from "./db.js";
import { validCnpj } from "./receipt-core.js";

const TTL_MS = 90 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 4000;
const base = () => process.env.CNPJ_LOOKUP_URL || "https://brasilapi.com.br/api/cnpj/v1/";

const clean = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : null);

/* → { fantasia, razao, bairro, municipio, uf } | { notFound: true } |
     { error } | null (CNPJ inválido ou consulta desligada). */
export async function lookupCnpj(cnpjRaw) {
  const cnpj = validCnpj(cnpjRaw);
  if (!cnpj || base() === "off") return null;
  const cached = await getCnpjCache(cnpj);
  if (cached && Date.now() - new Date(cached.fetchedAt).getTime() < TTL_MS) {
    return cached.found ? cached : { notFound: true };
  }
  let res;
  try {
    res = await fetch(`${base().replace(/\/?$/, "/")}${cnpj}`, {
      headers: { Accept: "application/json", "User-Agent": "meu-financeiro" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.warn("cnpj lookup failed:", err.name === "TimeoutError" ? "timeout" : err.message);
    return { error: "Não foi possível consultar o nome oficial da loja agora." };
  }
  if (res.status === 404 || res.status === 400) {
    await saveCnpjCache({ cnpj, found: false });
    return { notFound: true };
  }
  if (!res.ok) {
    console.warn("cnpj lookup failed: HTTP", res.status);
    return { error: "Não foi possível consultar o nome oficial da loja agora." };
  }
  const d = await res.json().catch(() => null);
  if (!d) {
    console.warn("cnpj lookup failed: resposta sem JSON");
    return { error: "Não foi possível consultar o nome oficial da loja agora." };
  }
  const row = {
    cnpj,
    fantasia: clean(d.nome_fantasia),
    razao: clean(d.razao_social),
    bairro: clean(d.bairro),
    municipio: clean(d.municipio),
    uf: clean(d.uf),
    found: true,
  };
  await saveCnpjCache(row);
  return row;
}
