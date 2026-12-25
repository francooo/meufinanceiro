/* Calculadora de seleção. Portada de meu-caixa.jsx, incluindo as duas decisões
   que a web documenta:

   1. A seleção NUNCA entra nos objetos de dado. Toda escrita aqui substitui a
      coleção inteira, então uma flag `selected` no item faria um PUT do mês
      por toque de caixinha.
   2. A soma sai das coleções completas, nunca das listas já filtradas — senão
      o total mudaria a cada letra digitada numa busca.

   No app a calculadora acompanha a navegação: dá para marcar itens em vários
   meses e abas. Por isso cada marcação guarda um RETRATO do item
   ({ kind, id, month, value }): o mês aberto usa o valor vivo da coleção, e um
   item de outro mês (que não está carregado) usa o valor visto ao marcar. */

export const SELECTION_SOURCES = {
  expense: { direction: -1, one: "gasto", many: "gastos", monthly: true },
  income: { direction: 1, one: "ganho", many: "ganhos", monthly: true },
  closing: { direction: -1, one: "fechamento", many: "fechamentos", monthly: true },
  card: { direction: -1, one: "cartão", many: "cartões", monthly: true },
  wish: { direction: -1, one: "desejo", many: "desejos" },
  mercado: { direction: -1, one: "item de mercado", many: "itens de mercado" },
  farmacia: { direction: -1, one: "item de farmácia", many: "itens de farmácia" },
  /* Itens das listas dos tipos cadastrados (Pet shop, Construção...). */
  lista: { direction: -1, one: "item de lista", many: "itens de lista" },
  serasa: { direction: -1, one: "dívida", many: "dívidas" },
};

/* Itens presos ao mês levam o mês na chave; os globais não. Uma parcela de
   Parcelados usa a chave do seu gasto, então marcar a mesma linha em Gastos e
   em Parcelados é marcar o mesmo item. */
export const selKey = (kind, id, month = null) =>
  SELECTION_SOURCES[kind]?.monthly && month ? `${kind}:${id}@${month}` : `${kind}:${id}`;

export function toggleKey(map, kind, id, month = null, value = 0) {
  const next = new Map(map); // clonar e obrigatorio: mutar nao re-renderiza
  const monthly = !!SELECTION_SOURCES[kind]?.monthly;
  const k = selKey(kind, id, month);
  if (next.has(k)) next.delete(k);
  else next.set(k, { kind, id, month: monthly ? month : null, value: Number(value) || 0 });
  return next;
}

/* `buckets` e [[kind, lista], ...] com as colecoes do mes aberto e as globais.
   Item do mes aberto ou global: valor vivo; se nao for encontrado (excluido),
   sai da conta sozinho, sem efeito vigiando as colecoes. Item de outro mes:
   valor do retrato. */
export function selectionStats(selected, buckets, month = null) {
  let count = 0;
  let inflow = 0;
  let outflow = 0;
  const counts = new Map();
  const months = new Set();

  if (selected.size > 0) {
    const live = new Map();
    for (const [kind, list] of buckets) {
      for (const it of list || []) live.set(selKey(kind, it.id, month), it);
    }
    for (const [k, snap] of selected) {
      const src = SELECTION_SOURCES[snap.kind];
      if (!src) continue;
      const here = !src.monthly || snap.month === month;
      let v;
      if (here) {
        const it = live.get(k);
        if (!it) continue;
        v = Number(it.value) || 0;
      } else {
        v = Number(snap.value) || 0;
      }
      if (src.monthly && snap.month) months.add(snap.month);
      counts.set(snap.kind, (counts.get(snap.kind) || 0) + 1);
      count += 1;
      if (src.direction > 0) inflow += v;
      else outflow += v;
    }
  }

  /* Ordem fixa das origens, para o rotulo nao pular conforme a ordem do toque. */
  const byKind = Object.keys(SELECTION_SOURCES)
    .filter((kind) => counts.has(kind))
    .map((kind) => ({ kind, n: counts.get(kind) }));

  return {
    count,
    inflow,
    outflow,
    net: inflow - outflow,
    mixed: inflow > 0 && outflow > 0,
    byKind,
    months: months.size,
  };
}

/* Com uma origem so, a quebra ja e a contagem ("2 gastos"); com varias, o total
   vem na frente para sobreviver ao corte de texto numa tela estreita. Itens de
   mais de um mes acrescentam "· N meses". */
export function selectionLabel(stats) {
  const parts = stats.byKind.map(
    ({ kind, n }) => `${n} ${n === 1 ? SELECTION_SOURCES[kind].one : SELECTION_SOURCES[kind].many}`
  );
  let label = parts.join(" · ");
  if (parts.length > 1) label = `${stats.count} itens · ${label}`;
  if (stats.months > 1) label += ` · ${stats.months} meses`;
  return label;
}
