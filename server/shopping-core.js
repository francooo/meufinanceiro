/* Regras puras do módulo de compras (listas, Modo Mercado, leitura de texto
 * livre pela IA). Sem banco e sem rede: é o que os testes exercitam direto.
 *
 * O total de uma compra é regra de negócio — decide o valor do gasto lançado
 * no "Finalizar compra" — então vive aqui, no servidor. O app tem uma cópia só
 * para EXIBIR o total enquanto a pessoa anda no mercado (core/shopping.js). */

export const LIST_KINDS = ["mercado", "farmacia"];
export const UNITS = ["un", "kg", "g", "l", "ml", "pct"];

/* Lista padrão de cada tipo: id fixo por conta. É nela que os apps antigos
   (que só conhecem "mercado" e "farmacia") leem e gravam. */
export const defaultListId = (kind) => `default-${kind}`;
export const DEFAULT_LIST_NAME = { mercado: "Mercado", farmacia: "Farmácia" };

/* Categoria do gasto lançado ao finalizar, quando o app não manda outra. As
   categorias padrão não têm "Alimentação"; estas são as mais próximas. */
/* Nome usado só quando o cadastro da conta não resolve (ver CHECKOUT_CATEGORY_IDS). */
export const CHECKOUT_CATEGORY = { mercado: "Alimentação", farmacia: "Saúde" };

const UNIT_ALIASES = {
  un: "un", und: "un", unid: "un", unidade: "un", unidades: "un", u: "un",
  kg: "kg", kgs: "kg", quilo: "kg", quilos: "kg", kilo: "kg", kilos: "kg",
  g: "g", gr: "g", grs: "g", grama: "g", gramas: "g",
  l: "l", lt: "l", lts: "l", litro: "l", litros: "l",
  ml: "ml", mls: "ml",
  pct: "pct", pc: "pct", pcte: "pct", pacote: "pct", pacotes: "pct", cx: "pct", caixa: "pct", caixas: "pct",
};

export const normalizeUnit = (u) => {
  const k = String(u ?? "").trim().toLowerCase().replace(/\.$/, "");
  return UNIT_ALIASES[k] || null;
};

/* "1.234,56" e "1,5" (formato brasileiro) e "5.5" (formato JSON). O ponto só é
   separador de milhar quando há vírgula na mesma string. */
export const toNumber = (v) => {
  const t = typeof v === "string" ? v.trim() : null;
  const n = t == null ? v : t === "" ? NaN : Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const positive = (v) => {
  const n = toNumber(v);
  return n != null && n > 0 ? Math.round(n * 1000) / 1000 : null;
};
const money = (v) => {
  const n = toNumber(v);
  return n != null && n >= 0 ? Math.round(n * 100) / 100 : null;
};

/* Texto livre antigo do campo "quantidade" ("5 kg", "2", "1,5 l") → número e
   unidade. O que não tiver esse formato simples devolve null e fica como texto. */
export function parseQuantityText(text) {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*([a-zçã.]*)\s*$/i.exec(String(text ?? ""));
  if (!m) return null;
  const qty = positive(m[1].replace(",", "."));
  if (qty == null) return null;
  if (!m[2]) return { qty, unit: "un" };
  const unit = normalizeUnit(m[2]);
  return unit ? { qty, unit } : null;
}

/* Preço de UMA unidade do item: a etiqueta vista no mercado, senão o valor
   estimado que a pessoa anotou na lista. */
export const unitPriceOf = (it) => {
  const shelf = toNumber(it?.shelfPrice);
  if (shelf != null && shelf >= 0) return shelf;
  const est = toNumber(it?.value);
  return est != null && est >= 0 ? est : 0;
};

/* Quantidade que multiplica o preço. Só "un" e "pct" multiplicam: em kg, g, l
   e ml a etiqueta do mercado já vem pelo peso pesado (o caixa cobra o total). */
export const multiplierOf = (it) => {
  const q = toNumber(it?.qty);
  if (q == null || q <= 0) return 1;
  return !it?.unit || it.unit === "un" || it.unit === "pct" ? q : 1;
};

export const itemTotal = (it) => Math.round(unitPriceOf(it) * multiplierOf(it) * 100) / 100;

export const sumItems = (items) => Math.round((items || []).reduce((s, it) => s + itemTotal(it), 0) * 100) / 100;

/* ---------- leitura de texto livre ("2kg de arroz e leite") ---------- */

export const PARSE_TOOL = {
  type: "function",
  function: {
    name: "propose_list_items",
    description:
      "Transforma o pedido em itens de lista de compras. Um item por produto. Não invente produtos que não foram citados.",
    parameters: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string", description: "Nome do produto, curto, em português, sem quantidade. Ex.: Arroz" },
              qty: { type: "number", description: "Quantidade. Omitir se não foi dita." },
              unit: { type: "string", enum: UNITS, description: "un, kg, g, l, ml ou pct (pacote/caixa)." },
              brand: { type: "string", description: "Marca, só se foi citada." },
              sizeValue: { type: "number", description: "Tamanho da embalagem, só se foi citado. Ex.: 5 (de 5 kg)." },
              sizeUnit: { type: "string", enum: UNITS },
            },
            required: ["title"],
          },
        },
      },
      required: ["items"],
    },
  },
};

export const PARSE_SYSTEM =
  "Você converte pedidos de compra em português do Brasil em itens de uma lista. " +
  "Separe cada produto citado (\"arroz e leite\" são dois itens). " +
  "\"2kg de arroz\": title Arroz, qty 2, unit kg. \"12 latas de cerveja\": title Cerveja (lata), qty 12, unit un. " +
  "\"arroz Tio João 5kg\": title Arroz, brand Tio João, sizeValue 5, sizeUnit kg. " +
  "Sempre responda chamando a ferramenta propose_list_items.";

export const MAX_PARSED_ITEMS = 40;

const str = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/* Só passa o que a ferramenta declara, com o tipo certo. */
export function sanitizeParsedItems(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const it of list) {
    const title = str(it?.title, 120);
    if (!title) continue;
    const qty = positive(it.qty);
    const sizeValue = positive(it.sizeValue);
    out.push({
      title,
      qty,
      unit: qty != null ? normalizeUnit(it.unit) || "un" : null,
      brand: str(it.brand, 60),
      sizeValue,
      sizeUnit: sizeValue != null ? normalizeUnit(it.sizeUnit) : null,
    });
    if (out.length >= MAX_PARSED_ITEMS) break;
  }
  return out;
}

/* Resposta do modelo → itens. Aceita a chamada de ferramenta (o normal) ou,
   se o modelo responder em JSON no texto, esse JSON. */
export function parsedItemsFromMessage(message) {
  const call = (message?.tool_calls || []).find((c) => c?.function?.name === "propose_list_items");
  let args = null;
  try {
    if (call) args = JSON.parse(call.function.arguments || "{}");
    else if (typeof message?.content === "string" && message.content.trim().startsWith("{")) args = JSON.parse(message.content);
  } catch {
    /* JSON quebrado do modelo: sem itens, e a rota responde 422 ("não entendi").
       Não é escrita, então nada se perde. */
    args = null;
  }
  return sanitizeParsedItems(args?.items);
}

/* ---------- validação dos campos de item vindos do app ---------- */

export const sanitizeItemFields = (b) => {
  const out = {};
  if ("title" in b) out.title = str(b.title, 200);
  if ("value" in b) out.value = b.value == null ? 0 : money(b.value);
  if ("note" in b) out.note = typeof b.note === "string" ? b.note.slice(0, 500) : "";
  if ("qty" in b) out.qty = b.qty == null ? null : positive(b.qty);
  if ("unit" in b) out.unit = b.unit == null ? null : normalizeUnit(b.unit);
  if ("brand" in b) out.brand = b.brand == null ? null : str(b.brand, 60);
  if ("sizeValue" in b) out.sizeValue = b.sizeValue == null ? null : positive(b.sizeValue);
  if ("sizeUnit" in b) out.sizeUnit = b.sizeUnit == null ? null : normalizeUnit(b.sizeUnit);
  if ("shelfPrice" in b) out.shelfPrice = b.shelfPrice == null ? null : money(b.shelfPrice);
  return out;
};

/* Problema que impede gravar, ou null. `creating` exige o nome. */
export function itemProblem(b, creating) {
  if (creating && !str(b.title, 200)) return "Nome obrigatório.";
  if ("title" in b && !creating && !str(b.title, 200)) return "Nome obrigatório.";
  if (b.value != null && money(b.value) == null) return "Valor inválido.";
  if (b.shelfPrice != null && money(b.shelfPrice) == null) return "Preço inválido.";
  if (b.qty != null && positive(b.qty) == null) return "Quantidade inválida.";
  if (b.sizeValue != null && positive(b.sizeValue) == null) return "Tamanho inválido.";
  if (b.unit != null && !normalizeUnit(b.unit)) return "Unidade inválida.";
  if (b.sizeUnit != null && !normalizeUnit(b.sizeUnit)) return "Unidade inválida.";
  return null;
}
