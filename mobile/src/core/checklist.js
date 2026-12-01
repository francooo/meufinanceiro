/* Desejos, Mercado e Farmácia são a mesma forma: itens com título, valor e um
   `doneAt` que diz se já saiu da lista. Pendentes primeiro, feitos depois, e o
   total conta só os pendentes — é o que ainda vai custar dinheiro. */

const byOrderThenTitle = (a, b) => {
  if (a.order != null && b.order != null) return a.order - b.order;
  if (a.order != null) return -1;
  if (b.order != null) return 1;
  return (a.title || "").localeCompare(b.title || "");
};

export function splitChecklist(items) {
  const pending = items.filter((i) => !i.doneAt).sort(byOrderThenTitle);
  const done = items.filter((i) => i.doneAt).sort(byOrderThenTitle);
  return {
    pending,
    done,
    ordered: [...pending, ...done],
    totalPending: pending.reduce((s, i) => s + (Number(i.value) || 0), 0),
  };
}

/* ---------- Desejos por mês ----------
   A aba Desejos segue o mês aberto: os pendentes aparecem sempre; um desejo
   realizado aparece só no mês em que foi realizado (o mês do doneAt) — no mês
   seguinte ele sai da lista, porque já foi realizado. O histórico completo fica
   em `history`, por mês, do mais recente para o mais antigo.
   Espelho em src/web/lib/wishes.js: mudou aqui, muda lá. */
export function wishesForMonth(items, month) {
  const { pending, done } = splitChecklist(items);
  const byMonth = new Map();
  for (const w of done) {
    const m = String(w.doneAt).slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(w);
  }
  return {
    pending,
    done: byMonth.get(month) || [],
    history: [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([m, list]) => ({ month: m, items: list })),
    totalPending: pending.reduce((s, i) => s + (Number(i.value) || 0), 0),
  };
}

/* A data de "realizado" quando a pessoa marca com um mês aberto: hoje, no mês
   corrente; o último dia, num mês passado; o primeiro, num mês futuro — sempre
   dentro do mês aberto, para o item continuar visível onde foi marcado. */
export function doneDateForMonth(month, today) {
  const t = today || (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const current = t.slice(0, 7);
  if (!month || month === current) return t;
  if (month > current) return `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
}
